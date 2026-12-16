// free-home-line CF prototype — pure logic (no Cloudflare APIs, unit-tested in Node).
// Architecture: client -> CF edge (VLESS+WS, the front) -> Worker
//   speed group:   Worker dials target directly (CF datacenter IP)
//   account group: Worker TLS+CONNECT dials URnetwork upstream (residential exit)
// Inspired by Jonnyhlkw/free-home-line (MIT); this is an independent implementation.

// Account / risk-sensitive domains pinned to the residential group.
// Default-on in the generated subscription; users can switch the group manually.
export const ACCOUNT_DOMAINS = [
  'claude.ai', 'anthropic.com', 'openai.com', 'chatgpt.com',
  'google.com', 'googleapis.com', 'gstatic.com', 'youtube.com',
  'github.com', 'githubusercontent.com',
  'x.com', 'twitter.com',
  'paypal.com', 'stripe.com',
  'microsoftonline.com', 'live.com', 'apple.com', 'icloud.com',
];

export function uuidBytesToString(bytes) {
  const h = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// Parse a VLESS request header from the first WebSocket message.
// Returns { version, uuid, command, host, port, payloadOffset } or { error }.
export function parseVlessHeader(buf) {
  if (!buf || buf.length < 24) return { error: 'too-short' };
  const version = buf[0];
  const uuid = uuidBytesToString(buf.subarray(1, 17));
  const addonLen = buf[17];
  let off = 18 + addonLen;
  if (buf.length < off + 4) return { error: 'truncated' };
  const command = buf[off]; off += 1;
  const port = (buf[off] << 8) | buf[off + 1]; off += 2;
  const addrType = buf[off]; off += 1;
  let host = '';
  if (addrType === 1) { // IPv4
    if (buf.length < off + 4) return { error: 'truncated-ipv4' };
    host = [...buf.subarray(off, off + 4)].join('.'); off += 4;
  } else if (addrType === 2) { // domain
    const len = buf[off]; off += 1;
    if (buf.length < off + len) return { error: 'truncated-domain' };
    host = new TextDecoder().decode(buf.subarray(off, off + len)); off += len;
  } else if (addrType === 3) { // IPv6
    if (buf.length < off + 16) return { error: 'truncated-ipv6' };
    const parts = [];
    for (let i = 0; i < 16; i += 2) parts.push(((buf[off + i] << 8) | buf[off + i + 1]).toString(16));
    host = parts.join(':'); off += 16;
  } else {
    return { error: 'bad-addr-type' };
  }
  if (!host || !port) return { error: 'bad-target' };
  return { version, uuid, command, host, port, payloadOffset: off };
}

// Parse an HTTP CONNECT response head. Input: accumulated text so far.
// Returns { done:false } while incomplete, else { done:true, ok, status, headLength }.
export function parseConnectHead(text) {
  const idx = text.indexOf('\r\n\r\n');
  if (idx === -1) {
    if (text.length > 8192) return { done: true, ok: false, status: 0, headLength: text.length };
    return { done: false };
  }
  const m = /^HTTP\/1\.[01] (\d{3})/.exec(text);
  const status = m ? Number(m[1]) : 0;
  return { done: true, ok: status === 200, status, headLength: idx + 4 };
}

// Lines config: { lines: { us: { name, uuid, ur_host, ur_port } } }
// Accepts the object or its JSON string. Invalid entries are dropped, never thrown.
export function parseLines(raw) {
  let obj = raw;
  if (typeof raw === 'string') {
    try { obj = JSON.parse(raw); } catch { return {}; }
  }
  const lines = (obj && typeof obj === 'object' && obj.lines) || {};
  const out = {};
  for (const [id, l] of Object.entries(lines)) {
    if (!l || typeof l !== 'object') continue;
    if (!/^[a-z0-9_-]{1,32}$/i.test(id)) continue;
    if (!l.uuid || !l.ur_host) continue;
    out[id] = {
      id,
      name: String(l.name || `${id.toUpperCase()}-住宅`),
      uuid: String(l.uuid).toLowerCase(),
      ur_host: String(l.ur_host),
      ur_port: Number(l.ur_port) || 443,
    };
  }
  return out;
}

function yamlStr(s) {
  return `'${String(s).replace(/'/g, "''")}'`;
}

// Build the Mihomo / FlClash / Clash Verge subscription.
// IMPORTANT: ur_host (token-bearing upstream hostname) must never appear here;
// clients only see the Worker's own host + per-line WS path.
export function buildMihomoYaml({ host, uuid, lines, preferred = [] }) {
  const fronts = [...new Set([host, ...preferred].filter(Boolean))].slice(0, 3);
  const proxies = [];
  const speedNames = [];
  const homeNames = [];

  const node = (name, nodeUuid, path, front) => [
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
    `        Host: ${yamlStr(host)}`,
  ].join('\n');

  fronts.forEach((front, i) => {
    const name = `CF直出-机房${fronts.length > 1 ? `-${i + 1}` : ''}`;
    speedNames.push(name);
    proxies.push(node(name, uuid, '/ws-direct', front));
  });

  for (const line of Object.values(lines)) {
    fronts.forEach((front, i) => {
      const name = `${line.name}${fronts.length > 1 ? `-${i + 1}` : ''}`;
      homeNames.push(name);
      proxies.push(node(name, line.uuid, `/ws-${line.id}`, front));
    });
  }

  const list = (names) => names.map((n) => `      - ${yamlStr(n)}`).join('\n');
  const accountRules = ACCOUNT_DOMAINS.map((d) => `  - DOMAIN-SUFFIX,${d},🔐账号优选`).join('\n');

  return [
    '# free-home-line CF prototype subscription',
    'mixed-port: 7890',
    'allow-lan: false',
    'mode: rule',
    'log-level: info',
    'ipv6: false',
    'proxies:',
    ...proxies,
    'proxy-groups:',
    '  - name: 🚀速度优先',
    '    type: url-test',
    "    url: 'https://www.gstatic.com/generate_204'",
    '    interval: 300',
    '    lazy: true',
    '    tolerance: 50',
    '    timeout: 6000',
    '    proxies:',
    list([...speedNames, ...homeNames]),
    '  - name: 🔐账号优选',
    '    type: fallback',
    "    url: 'https://www.gstatic.com/generate_204'",
    '    interval: 60',
    '    lazy: true',
    '    timeout: 6000',
    '    proxies:',
    list(homeNames.length ? homeNames : speedNames),
    '  - name: 🏠全部家宽',
    '    type: select',
    '    proxies:',
    list(homeNames.length ? homeNames : speedNames),
    'rules:',
    `  - DOMAIN,${host},DIRECT`,
    accountRules,
    '  - GEOIP,CN,DIRECT,no-resolve',
    '  - MATCH,🚀速度优先',
    '',
  ].join('\n');
}
