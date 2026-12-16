var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/core.js
var ACCOUNT_DOMAINS = [
  "claude.ai",
  "anthropic.com",
  "openai.com",
  "chatgpt.com",
  "google.com",
  "googleapis.com",
  "gstatic.com",
  "youtube.com",
  "github.com",
  "githubusercontent.com",
  "x.com",
  "twitter.com",
  "paypal.com",
  "stripe.com",
  "microsoftonline.com",
  "live.com",
  "apple.com",
  "icloud.com"
];
function uuidBytesToString(bytes) {
  const h = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
__name(uuidBytesToString, "uuidBytesToString");
function parseVlessHeader(buf) {
  if (!buf || buf.length < 24) return { error: "too-short" };
  const version = buf[0];
  const uuid = uuidBytesToString(buf.subarray(1, 17));
  const addonLen = buf[17];
  let off = 18 + addonLen;
  if (buf.length < off + 4) return { error: "truncated" };
  const command = buf[off];
  off += 1;
  const port = buf[off] << 8 | buf[off + 1];
  off += 2;
  const addrType = buf[off];
  off += 1;
  let host = "";
  if (addrType === 1) {
    if (buf.length < off + 4) return { error: "truncated-ipv4" };
    host = [...buf.subarray(off, off + 4)].join(".");
    off += 4;
  } else if (addrType === 2) {
    const len = buf[off];
    off += 1;
    if (buf.length < off + len) return { error: "truncated-domain" };
    host = new TextDecoder().decode(buf.subarray(off, off + len));
    off += len;
  } else if (addrType === 3) {
    if (buf.length < off + 16) return { error: "truncated-ipv6" };
    const parts = [];
    for (let i = 0; i < 16; i += 2) parts.push((buf[off + i] << 8 | buf[off + i + 1]).toString(16));
    host = parts.join(":");
    off += 16;
  } else {
    return { error: "bad-addr-type" };
  }
  if (!host || !port) return { error: "bad-target" };
  return { version, uuid, command, host, port, payloadOffset: off };
}
__name(parseVlessHeader, "parseVlessHeader");
function parseConnectHead(text) {
  const idx = text.indexOf("\r\n\r\n");
  if (idx === -1) {
    if (text.length > 8192) return { done: true, ok: false, status: 0, headLength: text.length };
    return { done: false };
  }
  const m = /^HTTP\/1\.[01] (\d{3})/.exec(text);
  const status = m ? Number(m[1]) : 0;
  return { done: true, ok: status === 200, status, headLength: idx + 4 };
}
__name(parseConnectHead, "parseConnectHead");
function parseLines(raw) {
  let obj = raw;
  if (typeof raw === "string") {
    try {
      obj = JSON.parse(raw);
    } catch {
      return {};
    }
  }
  const lines = obj && typeof obj === "object" && obj.lines || {};
  const out = {};
  for (const [id, l] of Object.entries(lines)) {
    if (!l || typeof l !== "object") continue;
    if (!/^[a-z0-9_-]{1,32}$/i.test(id)) continue;
    if (!l.uuid || !l.ur_host) continue;
    out[id] = {
      id,
      name: String(l.name || `${id.toUpperCase()}-\u4F4F\u5B85`),
      uuid: String(l.uuid).toLowerCase(),
      ur_host: String(l.ur_host),
      ur_port: Number(l.ur_port) || 443
    };
  }
  return out;
}
__name(parseLines, "parseLines");
function yamlStr(s) {
  return `'${String(s).replace(/'/g, "''")}'`;
}
__name(yamlStr, "yamlStr");
function buildMihomoYaml({ host, uuid, lines, preferred = [] }) {
  const fronts = [...new Set([host, ...preferred].filter(Boolean))].slice(0, 3);
  const proxies = [];
  const speedNames = [];
  const homeNames = [];
  const node = /* @__PURE__ */ __name((name, nodeUuid, path, front) => [
    `  - name: ${yamlStr(name)}`,
    `    type: vless`,
    `    server: ${yamlStr(front)}`,
    `    port: 443`,
    `    uuid: ${yamlStr(nodeUuid)}`,
    `    udp: false`,
    `    tls: true`,
    `    network: ws`,
    `    servername: ${yamlStr(host)}`,
    `    ws-opts:`,
    `      path: ${yamlStr(path)}`,
    `      headers:`,
    `        Host: ${yamlStr(host)}`
  ].join("\n"), "node");
  fronts.forEach((front, i) => {
    const name = `CF\u76F4\u51FA-\u673A\u623F${fronts.length > 1 ? `-${i + 1}` : ""}`;
    speedNames.push(name);
    proxies.push(node(name, uuid, "/ws-direct", front));
  });
  for (const line of Object.values(lines)) {
    fronts.forEach((front, i) => {
      const name = `${line.name}${fronts.length > 1 ? `-${i + 1}` : ""}`;
      homeNames.push(name);
      proxies.push(node(name, line.uuid, `/ws-${line.id}`, front));
    });
  }
  const list = /* @__PURE__ */ __name((names) => names.map((n) => `      - ${yamlStr(n)}`).join("\n"), "list");
  const accountRules = ACCOUNT_DOMAINS.map((d) => `  - DOMAIN-SUFFIX,${d},\u{1F510}\u8D26\u53F7\u4F18\u9009`).join("\n");
  return [
    "# free-home-line CF prototype subscription",
    "mixed-port: 7890",
    "allow-lan: false",
    "mode: rule",
    "log-level: info",
    "ipv6: false",
    "proxies:",
    ...proxies,
    "proxy-groups:",
    "  - name: \u{1F680}\u901F\u5EA6\u4F18\u5148",
    "    type: url-test",
    "    url: 'https://www.gstatic.com/generate_204'",
    "    interval: 300",
    "    lazy: true",
    "    tolerance: 50",
    "    timeout: 6000",
    "    proxies:",
    list([...speedNames, ...homeNames]),
    "  - name: \u{1F510}\u8D26\u53F7\u4F18\u9009",
    "    type: fallback",
    "    url: 'https://www.gstatic.com/generate_204'",
    "    interval: 60",
    "    lazy: true",
    "    timeout: 6000",
    "    proxies:",
    list(homeNames.length ? homeNames : speedNames),
    "  - name: \u{1F3E0}\u5168\u90E8\u5BB6\u5BBD",
    "    type: select",
    "    proxies:",
    list(homeNames.length ? homeNames : speedNames),
    "rules:",
    `  - DOMAIN,${host},DIRECT`,
    accountRules,
    "  - GEOIP,CN,DIRECT,no-resolve",
    "  - MATCH,\u{1F680}\u901F\u5EA6\u4F18\u5148",
    ""
  ].join("\n");
}
__name(buildMihomoYaml, "buildMihomoYaml");

// src/worker.js
async function loadLines(env) {
  try {
    if (env && env.LINES_KV && typeof env.LINES_KV.get === "function") {
      try {
        const fromKv = await env.LINES_KV.get("lines");
        if (fromKv) return parseLines(fromKv);
      } catch {
      }
    }
    return parseLines(env && env.LINES_JSON || "");
  } catch {
    return {};
  }
}
__name(loadLines, "loadLines");
function tokenOk(url, env) {
  return Boolean(env.ADMIN_TOKEN) && url.searchParams.get("token") === env.ADMIN_TOKEN;
}
__name(tokenOk, "tokenOk");
var DECOY = '<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>It works</title></head><body><h1>It works</h1><p>This site is under construction.</p></body></html>';
function panelHtml(url, lines, status) {
  const sub = `${url.origin}/sub?token=${encodeURIComponent(url.searchParams.get("token") || "")}`;
  const rows = Object.values(lines).map((l) => {
    const s = status && status[l.id];
    const state = !s ? "\u672A\u63A2\u6D4B" : s.ok ? `\u2705 \u901A ${s.ms}ms` : `\u274C \u4E0D\u901A (${s.error || s.status || "?"})`;
    return `<tr><td>${l.name}</td><td>/ws-${l.id}</td><td>${state}</td></tr>`;
  }).join("") || '<tr><td colspan="3">\u8FD8\u6CA1\u914D\u7F6E\u7EBF\u8DEF\uFF1A\u5728 Worker \u53D8\u91CF\u91CC\u586B LINES_JSON</td></tr>';
  return `<!doctype html><html lang="zh"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>\u5BB6\u5BBD\u9762\u677F</title>
<style>body{font-family:system-ui,sans-serif;max-width:640px;margin:2rem auto;padding:0 1rem}
table{width:100%;border-collapse:collapse}td,th{border-bottom:1px solid #ddd;padding:.5rem;text-align:left}
input{width:100%;padding:.6rem;box-sizing:border-box}button{padding:.6rem 1rem;margin:.5rem .5rem 0 0}</style></head>
<body><h2>\u{1F3E0} \u5BB6\u5BBD\u9762\u677F</h2>
<p>\u8BA2\u9605\u94FE\u63A5\uFF08\u9ED8\u8BA4\u906E\u6321\uFF0C\u70B9\u773C\u775B\u663E\u793A\uFF09\uFF1A</p>
<input id="sub" type="password" readonly value="${sub}">
<button onclick="const i=document.getElementById('sub');i.type=i.type==='password'?'text':'password'">\u{1F441} \u663E\u793A/\u9690\u85CF</button>
<button onclick="navigator.clipboard.writeText(document.getElementById('sub').value)">\u590D\u5236\u8BA2\u9605</button>
<button onclick="location.href='clash://install-config?url='+encodeURIComponent(document.getElementById('sub').value)">\u4E00\u952E\u5BFC\u5165 Clash / FlClash</button>
<h3>\u7EBF\u8DEF\u72B6\u6001\uFF08Cron \u6BCF 30 \u5206\u949F\u63A2\u6D4B\uFF09</h3>
<table><tr><th>\u7EBF\u8DEF</th><th>\u8DEF\u5F84</th><th>\u72B6\u6001</th></tr>${rows}</table>
<p style="color:#888">\u8D26\u53F7\u57DF\u540D\u81EA\u52A8\u8D70\u5BB6\u5BBD\u7EC4\uFF0C\u65E5\u5E38\u6D41\u91CF\u8D70\u901F\u5EA6\u7EC4\u3002\u8BA2\u9605\u94FE\u63A5\u542B\u4EE4\u724C\uFF0C\u4E0D\u8981\u5916\u53D1\u3002</p>
</body></html>`;
}
__name(panelHtml, "panelHtml");
async function dialUpstream(line, host, port, fetcher) {
  const connect = fetcher && fetcher.connect ? fetcher.connect.bind(fetcher) : (await import("cloudflare:sockets")).connect;
  const socket = connect(
    { hostname: line.ur_host, port: line.ur_port },
    { secureTransport: "on", allowHalfOpen: false }
  );
  const writer = socket.writable.getWriter();
  const target = host.includes(":") ? `[${host}]:${port}` : `${host}:${port}`;
  await writer.write(new TextEncoder().encode(
    `CONNECT ${target} HTTP/1.1\r
Host: ${target}\r
Proxy-Connection: keep-alive\r
\r
`
  ));
  writer.releaseLock();
  const reader = socket.readable.getReader();
  let buf = new Uint8Array(0);
  const decoder = new TextDecoder();
  for (; ; ) {
    const { done, value } = await reader.read();
    if (done) throw new Error("upstream closed before CONNECT response");
    const next = new Uint8Array(buf.length + value.length);
    next.set(buf);
    next.set(value, buf.length);
    buf = next;
    const head = parseConnectHead(decoder.decode(buf));
    if (head.done) {
      if (!head.ok) throw new Error(`CONNECT rejected: ${head.status}`);
      const leftover = buf.subarray(head.headLength);
      return { socket, reader, leftover };
    }
  }
}
__name(dialUpstream, "dialUpstream");
async function handleWs(request, env, line) {
  if (request.headers.get("Upgrade") !== "websocket") {
    return new Response("expected websocket", { status: 426 });
  }
  const pair = new WebSocketPair();
  const [client, server] = Object.values(pair);
  server.accept();
  let remote = null;
  let writer = null;
  const queue = [];
  let closed = false;
  const closeAll = /* @__PURE__ */ __name(() => {
    if (closed) return;
    closed = true;
    try {
      server.close();
    } catch {
    }
    try {
      remote?.socket.close();
    } catch {
    }
  }, "closeAll");
  const pumpRemoteToClient = /* @__PURE__ */ __name(async (version, leftover) => {
    let first = true;
    const send = /* @__PURE__ */ __name((chunk) => {
      if (closed || !chunk?.length) return;
      if (first) {
        const out = new Uint8Array(2 + chunk.length);
        out[0] = version;
        out[1] = 0;
        out.set(chunk, 2);
        server.send(out);
        first = false;
      } else server.send(chunk);
    }, "send");
    if (leftover?.length) send(leftover);
    try {
      for (; ; ) {
        const { done, value } = await remote.reader.read();
        if (done) break;
        send(value);
      }
    } catch {
    }
    closeAll();
  }, "pumpRemoteToClient");
  let headerSeen = false;
  const onMessage = /* @__PURE__ */ __name(async (data) => {
    const buf = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(await new Response(data).arrayBuffer());
    if (!headerSeen) {
      headerSeen = true;
      const head = parseVlessHeader(buf);
      const expected = line ? line.uuid : String(env.UUID || "").toLowerCase();
      if (head.error || head.command !== 1 || !expected || head.uuid !== expected) {
        closeAll();
        return;
      }
      try {
        if (line) {
          remote = await dialUpstream(line, head.host, head.port, request.fetcher);
        } else {
          const connect = request.fetcher && request.fetcher.connect ? request.fetcher.connect.bind(request.fetcher) : (await import("cloudflare:sockets")).connect;
          const socket = connect({ hostname: head.host, port: head.port });
          remote = { socket, reader: socket.readable.getReader(), leftover: null };
        }
      } catch {
        closeAll();
        return;
      }
      writer = remote.socket.writable.getWriter();
      const payload = buf.subarray(head.payloadOffset);
      if (payload.length) queue.unshift(payload);
      for (const chunk of queue.splice(0)) {
        try {
          await writer.write(chunk);
        } catch {
          closeAll();
          return;
        }
      }
      pumpRemoteToClient(head.version, remote.leftover);
      return;
    }
    if (writer) {
      try {
        await writer.write(buf);
      } catch {
        closeAll();
      }
    } else queue.push(buf);
  }, "onMessage");
  const early = request.headers.get("sec-websocket-protocol");
  if (early) {
    try {
      const b64 = early.replace(/-/g, "+").replace(/_/g, "/");
      const bin = atob(b64);
      const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      if (bytes.length) onMessage(bytes.buffer);
    } catch {
    }
  }
  server.addEventListener("message", (ev) => {
    onMessage(ev.data);
  });
  server.addEventListener("close", closeAll);
  server.addEventListener("error", closeAll);
  return new Response(null, { status: 101, webSocket: client });
}
__name(handleWs, "handleWs");
var worker_default = {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      const lines = await loadLines(env);
      if (url.pathname === "/ws-direct") return handleWs(request, env, null);
      const m = /^\/ws-([a-z0-9_-]{1,32})$/i.exec(url.pathname);
      if (m && lines[m[1]]) return handleWs(request, env, lines[m[1]]);
      if (url.pathname === "/sub") {
        if (!env.ADMIN_TOKEN) return new Response("\u5148\u5728 Worker \u53D8\u91CF\u91CC\u8BBE\u7F6E ADMIN_TOKEN", { status: 403 });
        if (!tokenOk(url, env)) return new Response("\u4EE4\u724C\u4E0D\u5BF9", { status: 403 });
        const preferred = String(env.PREFERRED || "").split(",").map((s) => s.trim()).filter(Boolean);
        const yaml = buildMihomoYaml({ host: url.hostname, uuid: String(env.UUID || ""), lines, preferred });
        return new Response(yaml, {
          headers: {
            "content-type": "text/yaml; charset=utf-8",
            "profile-update-interval": "24",
            "content-disposition": 'attachment; filename="home-line.yaml"'
          }
        });
      }
      if (url.pathname === "/panel") {
        if (!env.ADMIN_TOKEN) return new Response("\u5148\u5728 Worker \u53D8\u91CF\u91CC\u8BBE\u7F6E ADMIN_TOKEN\uFF0C\u518D\u7528 /panel?token=\u4F60\u7684\u4EE4\u724C \u6253\u5F00", { status: 403 });
        if (!tokenOk(url, env)) return new Response("\u4EE4\u724C\u4E0D\u5BF9", { status: 403 });
        let status = null;
        if (env.LINES_KV) {
          try {
            status = JSON.parse(await env.LINES_KV.get("status") || "null");
          } catch {
          }
        }
        return new Response(panelHtml(url, lines, status), { headers: { "content-type": "text/html; charset=utf-8" } });
      }
      return new Response(DECOY, { headers: { "content-type": "text/html; charset=utf-8" } });
    } catch (e) {
      return new Response("FreeURHome error: " + String(e && e.stack || e), { status: 500, headers: { "content-type": "text/plain; charset=utf-8" } });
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
        const { socket } = await dialUpstream(line, "www.gstatic.com", 443);
        status[line.id] = { ok: true, ms: Date.now() - t0, at: (/* @__PURE__ */ new Date()).toISOString() };
        try {
          socket.close();
        } catch {
        }
      } catch (e) {
        status[line.id] = { ok: false, error: String(e?.message || e).slice(0, 120), at: (/* @__PURE__ */ new Date()).toISOString() };
      }
    }
    if (env.LINES_KV) ctx.waitUntil(env.LINES_KV.put("status", JSON.stringify(status)));
    console.log("patrol", JSON.stringify(status));
  }
};
export {
  worker_default as default
};
//# sourceMappingURL=worker.js.map
