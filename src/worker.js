// free-home-line CF prototype — Worker entry.
// CF edge is the front node: client --VLESS+WS+TLS--> this Worker
//   /ws-direct   -> dial target directly (CF datacenter IP, speed group)
//   /ws-<line>   -> TLS + HTTP CONNECT to the line's URnetwork upstream (residential)
//   /sub         -> Mihomo subscription (token required)
//   /panel       -> status panel (token required);  /  -> decoy page
// Config (secrets/vars, never hardcode real values):
//   ADMIN_TOKEN  panel + subscription token (fail-closed when unset)
//   UUID         uuid for the direct/speed node
//   LINES_JSON   {"lines":{"us":{"name":"US-住宅-01","uuid":"...","ur_host":"...","ur_port":443}}}
//   PREFERRED    optional comma-separated 优选域名 list
//   LINES_KV     optional KV binding; key "lines" (same JSON) overrides LINES_JSON
//                so upstream rotation needs no redeploy; cron probe status lands in "status".
import { parseVlessHeader, parseConnectHead, parseLines, buildMihomoYaml } from './core.js';

async function loadLines(env) {
  try {
    if (env && env.LINES_KV && typeof env.LINES_KV.get === 'function') {
      try {
        const fromKv = await env.LINES_KV.get('lines');
        if (fromKv) return parseLines(fromKv);
      } catch { /* fall through to env */ }
    }
    return parseLines((env && env.LINES_JSON) || '');
  } catch { return {}; }
}

function tokenOk(url, env) {
  return Boolean(env.ADMIN_TOKEN) && url.searchParams.get('token') === env.ADMIN_TOKEN;
}

const DECOY = '<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>It works</title></head><body><h1>It works</h1><p>This site is under construction.</p></body></html>';

function panelHtml(url, lines, status) {
  const sub = `${url.origin}/sub?token=${encodeURIComponent(url.searchParams.get('token') || '')}`;
  const rows = Object.values(lines).map((l) => {
    const s = status && status[l.id];
    const state = !s ? '未探测' : s.ok ? `✅ 通 ${s.ms}ms` : `❌ 不通 (${s.error || s.status || '?'})`;
    return `<tr><td>${l.name}</td><td>/ws-${l.id}</td><td>${state}</td></tr>`;
  }).join('') || '<tr><td colspan="3">还没配置线路：在 Worker 变量里填 LINES_JSON</td></tr>';
  return `<!doctype html><html lang="zh"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>家宽面板</title>
<style>body{font-family:system-ui,sans-serif;max-width:640px;margin:2rem auto;padding:0 1rem}
table{width:100%;border-collapse:collapse}td,th{border-bottom:1px solid #ddd;padding:.5rem;text-align:left}
input{width:100%;padding:.6rem;box-sizing:border-box}button{padding:.6rem 1rem;margin:.5rem .5rem 0 0}</style></head>
<body><h2>🏠 家宽面板</h2>
<p>订阅链接（默认遮挡，点眼睛显示）：</p>
<input id="sub" type="password" readonly value="${sub}">
<button onclick="const i=document.getElementById('sub');i.type=i.type==='password'?'text':'password'">👁 显示/隐藏</button>
<button onclick="navigator.clipboard.writeText(document.getElementById('sub').value)">复制订阅</button>
<button onclick="location.href='clash://install-config?url='+encodeURIComponent(document.getElementById('sub').value)">一键导入 Clash / FlClash</button>
<h3>线路状态（Cron 每 30 分钟探测）</h3>
<table><tr><th>线路</th><th>路径</th><th>状态</th></tr>${rows}</table>
<p style="color:#888">账号域名自动走家宽组，日常流量走速度组。订阅链接含令牌，不要外发。</p>
</body></html>`;
}

// Dial the URnetwork upstream: TLS to ur_host, then HTTP CONNECT to target.
// Resolves { socket, leftover } where leftover is bytes already read past the
// CONNECT response head (must be forwarded to the client first).
async function dialUpstream(line, host, port, fetcher) {
  // Dashboard copy-paste deploys break on the cloudflare:sockets import
  // (Error 1101) — cmliu/edgetunnel lineage uses request.fetcher.connect
  // for exactly this reason. Prefer fetcher, fall back to sockets (Cron).
  const connect = fetcher && fetcher.connect
    ? fetcher.connect.bind(fetcher)
    : (await import('cloudflare:sockets')).connect;
  const socket = connect(
    { hostname: line.ur_host, port: line.ur_port },
    { secureTransport: 'on', allowHalfOpen: false },
  );
  const writer = socket.writable.getWriter();
  const target = host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`;
  await writer.write(new TextEncoder().encode(
    `CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\nProxy-Connection: keep-alive\r\n\r\n`,
  ));
  writer.releaseLock();

  const reader = socket.readable.getReader();
  let buf = new Uint8Array(0);
  const decoder = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) throw new Error('upstream closed before CONNECT response');
    const next = new Uint8Array(buf.length + value.length);
    next.set(buf); next.set(value, buf.length);
    buf = next;
    const head = parseConnectHead(decoder.decode(buf));
    if (head.done) {
      if (!head.ok) throw new Error(`CONNECT rejected: ${head.status}`);
      const leftover = buf.subarray(head.headLength);
      return { socket, reader, leftover };
    }
  }
}

async function handleWs(request, env, line) {
  if (request.headers.get('Upgrade') !== 'websocket') {
    return new Response('expected websocket', { status: 426 });
  }
  const pair = new WebSocketPair();
  const [client, server] = Object.values(pair);
  server.accept();

  let remote = null;       // { socket, reader } once dialed
  let writer = null;
  const queue = [];        // client payloads arriving before dial completes
  let closed = false;
  const closeAll = () => {
    if (closed) return; closed = true;
    try { server.close(); } catch { /* noop */ }
    try { remote?.socket.close(); } catch { /* noop */ }
  };

  const pumpRemoteToClient = async (version, leftover) => {
    let first = true;
    const send = (chunk) => {
      if (closed || !chunk?.length) return;
      if (first) {
        const out = new Uint8Array(2 + chunk.length);
        out[0] = version; out[1] = 0; out.set(chunk, 2);
        server.send(out); first = false;
      } else server.send(chunk);
    };
    if (leftover?.length) send(leftover);
    try {
      for (;;) {
        const { done, value } = await remote.reader.read();
        if (done) break;
        send(value);
      }
    } catch { /* fall through */ }
    closeAll();
  };

  let headerSeen = false;
  const onMessage = async (data) => {
    const buf = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(await new Response(data).arrayBuffer());
    if (!headerSeen) {
      headerSeen = true;
      const head = parseVlessHeader(buf);
      const expected = line ? line.uuid : String(env.UUID || '').toLowerCase();
      if (head.error || head.command !== 1 || !expected || head.uuid !== expected) { closeAll(); return; }
      try {
        if (line) {
          remote = await dialUpstream(line, head.host, head.port, request.fetcher);
        } else {
          const connect = request.fetcher && request.fetcher.connect
            ? request.fetcher.connect.bind(request.fetcher)
            : (await import('cloudflare:sockets')).connect;
          const socket = connect({ hostname: head.host, port: head.port });
          remote = { socket, reader: socket.readable.getReader(), leftover: null };
        }
      } catch { closeAll(); return; }
      writer = remote.socket.writable.getWriter();
      const payload = buf.subarray(head.payloadOffset);
      if (payload.length) queue.unshift(payload);
      for (const chunk of queue.splice(0)) { try { await writer.write(chunk); } catch { closeAll(); return; } }
      pumpRemoteToClient(head.version, remote.leftover);
      return;
    }
    if (writer) { try { await writer.write(buf); } catch { closeAll(); } }
    else queue.push(buf);
  };

  // 0-RTT early data (sec-websocket-protocol) carries the VLESS header for some clients.
  const early = request.headers.get('sec-websocket-protocol');
  if (early) {
    try {
      const b64 = early.replace(/-/g, '+').replace(/_/g, '/');
      const bin = atob(b64);
      const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      if (bytes.length) onMessage(bytes.buffer);
    } catch { /* ignore malformed early data */ }
  }

  server.addEventListener('message', (ev) => { onMessage(ev.data); });
  server.addEventListener('close', closeAll);
  server.addEventListener('error', closeAll);
  return new Response(null, { status: 101, webSocket: client });
}

export default {
  async fetch(request, env) {
    try {
    const url = new URL(request.url);
    const lines = await loadLines(env);

    if (url.pathname === '/ws-direct') return handleWs(request, env, null);
    const m = /^\/ws-([a-z0-9_-]{1,32})$/i.exec(url.pathname);
    if (m && lines[m[1]]) return handleWs(request, env, lines[m[1]]);

    if (url.pathname === '/sub') {
      if (!env.ADMIN_TOKEN) return new Response('先在 Worker 变量里设置 ADMIN_TOKEN', { status: 403 });
      if (!tokenOk(url, env)) return new Response('令牌不对', { status: 403 });
      const preferred = String(env.PREFERRED || '').split(',').map((s) => s.trim()).filter(Boolean);
      const yaml = buildMihomoYaml({ host: url.hostname, uuid: String(env.UUID || ''), lines, preferred });
      return new Response(yaml, {
        headers: {
          'content-type': 'text/yaml; charset=utf-8',
          'profile-update-interval': '24',
          'content-disposition': 'attachment; filename="home-line.yaml"',
        },
      });
    }

    if (url.pathname === '/panel') {
      if (!env.ADMIN_TOKEN) return new Response('先在 Worker 变量里设置 ADMIN_TOKEN，再用 /panel?token=你的令牌 打开', { status: 403 });
      if (!tokenOk(url, env)) return new Response('令牌不对', { status: 403 });
      let status = null;
      if (env.LINES_KV) { try { status = JSON.parse(await env.LINES_KV.get('status') || 'null'); } catch { /* noop */ } }
      return new Response(panelHtml(url, lines, status), { headers: { 'content-type': 'text/html; charset=utf-8' } });
    }

    return new Response(DECOY, { headers: { 'content-type': 'text/html; charset=utf-8' } });
    } catch (e) {
      // Surface the real error instead of an opaque Error 1101 (deploy debugging).
      return new Response('FreeURHome error: ' + String(e && e.stack || e), { status: 500, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
  },

  // Patrol: probe each residential line through its upstream, record status in KV.
  // Simplified vs the original patrol: no re-screening here (that needs the
  // reputation-gate machinery Workers can't run); dead lines are flagged in the
  // panel and the subscription's fallback group skips them client-side.
  async scheduled(_event, env, ctx) {
    const lines = await loadLines(env);
    const status = {};
    for (const line of Object.values(lines)) {
      const t0 = Date.now();
      try {
        const { socket } = await dialUpstream(line, 'www.gstatic.com', 443);
        status[line.id] = { ok: true, ms: Date.now() - t0, at: new Date().toISOString() };
        try { socket.close(); } catch { /* noop */ }
      } catch (e) {
        status[line.id] = { ok: false, error: String(e?.message || e).slice(0, 120), at: new Date().toISOString() };
      }
    }
    if (env.LINES_KV) ctx.waitUntil(env.LINES_KV.put('status', JSON.stringify(status)));
    console.log('patrol', JSON.stringify(status));
  },
};
