import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseVlessHeader, parseConnectHead, parseLines, buildMihomoYaml } from '../src/core.js';

function vlessMsg({ uuid = '11111111-2222-3333-4444-555555555555', host = 'example.com', port = 443, payload = 'GET ' } = {}) {
  const uuidBytes = uuid.replace(/-/g, '').match(/../g).map((h) => parseInt(h, 16));
  const hostBytes = [...new TextEncoder().encode(host)];
  return new Uint8Array([
    0, ...uuidBytes, 0, 1, port >> 8, port & 255, 2, hostBytes.length, ...hostBytes,
    ...new TextEncoder().encode(payload),
  ]);
}

test('vless header: domain target', () => {
  const h = parseVlessHeader(vlessMsg());
  assert.equal(h.uuid, '11111111-2222-3333-4444-555555555555');
  assert.equal(h.command, 1);
  assert.equal(h.host, 'example.com');
  assert.equal(h.port, 443);
  assert.equal(new TextDecoder().decode(vlessMsg().subarray(h.payloadOffset)), 'GET ');
});

test('vless header: ipv4 target and garbage rejection', () => {
  const uuidBytes = '11111111222233334444555555555555'.match(/../g).map((x) => parseInt(x, 16));
  const msg = new Uint8Array([0, ...uuidBytes, 0, 1, 0, 80, 1, 1, 2, 3, 4]);
  const h = parseVlessHeader(msg);
  assert.equal(h.host, '1.2.3.4');
  assert.equal(h.port, 80);
  assert.ok(parseVlessHeader(new Uint8Array([1, 2, 3])).error);
  assert.ok(parseVlessHeader(null).error);
});

test('connect head parsing', () => {
  assert.deepEqual(parseConnectHead('HTTP/1.1 200 OK\r\n'), { done: false });
  const ok = parseConnectHead('HTTP/1.1 200 Connection Established\r\n\r\nEXTRA');
  assert.equal(ok.ok, true);
  assert.equal(ok.headLength, 'HTTP/1.1 200 Connection Established\r\n\r\n'.length);
  assert.equal(parseConnectHead('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n').ok, false);
});

test('parseLines drops invalid entries', () => {
  const lines = parseLines(JSON.stringify({
    lines: {
      us: { name: 'US-住宅-01', uuid: 'AAA', ur_host: 'secret-token-host.example', ur_port: 443 },
      bad: { name: 'no upstream' },
      'bad id!': { uuid: 'x', ur_host: 'y' },
    },
  }));
  assert.deepEqual(Object.keys(lines), ['us']);
  assert.equal(lines.us.uuid, 'aaa');
  assert.deepEqual(parseLines('not json'), {});
  assert.deepEqual(parseLines(''), {});
});

test('subscription: groups, account pinning, no upstream leak', () => {
  const lines = parseLines({ lines: { us: { name: 'US-住宅-01', uuid: 'u-us', ur_host: 'secret-token-host.example' } } });
  const yaml = buildMihomoYaml({ host: 'home.example.com', uuid: 'u-direct', lines, preferred: ['cdn.example.net'] });
  assert.match(yaml, /🚀速度优先/);
  assert.match(yaml, /🔐账号优选/);
  assert.match(yaml, /🏠全部家宽/);
  assert.match(yaml, /DOMAIN-SUFFIX,claude\.ai,🔐账号优选/);
  assert.match(yaml, /DOMAIN,home\.example\.com,DIRECT/);
  assert.match(yaml, /path: '\/ws-us'/);
  assert.match(yaml, /path: '\/ws-direct'/);
  assert.match(yaml, /timeout: 6000/);
  assert.ok(!yaml.includes('secret-token-host'), 'upstream token hostname must not leak into subscription');
});
