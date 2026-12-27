import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { servePublicFile, serveRulesetAsset, sendCatalogue } from '../deployment/local-server/http-runtime.mjs';
import { selectStaticEncoding, sendInstalledMap } from '../deployment/local-server/static-encoding.mjs';

test('gzip is negotiated against explicit encoding preferences and exclusions', () => {
  for (const [header, expected] of [[undefined, 'identity'], ['', 'identity'], ['br', 'identity'],
    ['br, GZip', 'gzip'], ['br, *;q=0.7', 'gzip'], ['*;q=1, gzip;q=0', 'identity'],
    ['gzip;q=0.3, identity;q=0.5', 'identity'], ['gzip;q=0.4, identity;q=0', 'gzip'],
    ['identity;q=0, *;q=0', null], ['gzip;q=0, identity;q=0', null]]) {
    assert.equal(selectStaticEncoding(header), expected, String(header));
  }
});

test('static variants have accurate lengths, preserve cold GET/HEAD bytes and never compress private JSON', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'rpgmap-encoded-assets-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const source = Buffer.from('.panel{display:grid}'.repeat(600));
  const asset = path.join(dir, 'panel-12345678.css');
  await writeFile(asset, source);
  await writeFile(path.join(dir, 'index.html'), '<main id="app"></main>');
  await writeFile(path.join(dir, 'state.json'), JSON.stringify({ value: 'room'.repeat(200) }));
  const catalogue = Buffer.from(JSON.stringify({ messages: ['查看说明'], styles: ['.unit { color: red; }'.repeat(60)] }));
  const names = ['zh-CN-abc012345678.json', 'rules-catalogues-ab_C-019.json', 'dice-shaders-AE8Wh3QJ.json', 'state-12345678.json', 'zh-CN-abc01234.json'];
  for (const name of names) await writeFile(path.join(dir, name), catalogue);
  const server = createServer((req, res) => {
    const name = new URL(req.url, 'http://localhost').pathname.slice(1);
    const file = name === 'index.html' || names.includes(name) ? path.join(dir, name) : name === 'state' ? path.join(dir, 'state.json') : asset;
    void servePublicFile(req, res, file,
      { compress: req.url !== '/plain' && !req.url.endsWith('?package') }).catch(() => { res.writeHead(500); res.end(); });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  function read(url = '/', accept = 'gzip', method = 'GET') {
    return new Promise((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: server.address().port, path: url,
        method, headers: { 'Accept-Encoding': accept } }, res => {
        const parts = [];
        res.on('data', data => parts.push(data));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }));
        res.on('error', reject);
      });
      req.on('error', reject); req.end();
    });
  }
  const [zipped, second, head, identity] = await Promise.all([read(), read(), read('/', 'gzip', 'HEAD'), read('/', 'identity')]);
  for (const method of ['GET', 'HEAD']) {
    const entry = await read('/index.html', 'gzip', method);
    assert.equal(entry.status, 200);
    assert.equal(entry.headers['cache-control'], 'no-store');
  }
  assert.equal(zipped.headers['cache-control'], 'public, max-age=3600');
  assert.equal(zipped.status, 200);
  assert.deepEqual(zipped.body, second.body);
  assert.deepEqual(gunzipSync(zipped.body), source);
  assert.equal(zipped.headers.vary, 'Accept-Encoding');
  assert.equal(zipped.headers['content-encoding'], 'gzip');
  assert.equal(Number(zipped.headers['content-length']), zipped.body.length);
  assert.ok(zipped.body.length < source.length);
  assert.equal(head.headers['content-length'], zipped.headers['content-length']);
  assert.equal(head.body.length, 0);
  assert.equal(identity.headers['content-encoding'], undefined);
  assert.equal(identity.headers.vary, 'Accept-Encoding');
  assert.deepEqual(identity.body, source);
  assert.equal((await read('/', '*;q=0')).status, 406);
  assert.equal((await read('/plain')).headers.vary, undefined);
  assert.equal((await read('/state')).headers['content-encoding'], undefined);
  for (const name of names.slice(0, 3)) {
    const url = '/' + name;
    const response = await read(url);
    assert.match(response.headers['content-type'], /^application\/json/);
    assert.equal(response.headers.vary, 'Accept-Encoding');
    assert.equal(response.headers['content-encoding'], 'gzip');
    assert.deepEqual(gunzipSync(response.body), catalogue);
    assert.equal((await read(url, 'gzip', 'HEAD')).headers['content-length'], String(response.body.length));
    assert.deepEqual((await read(url, 'identity')).body, catalogue);
    assert.equal((await read(url, '*;q=0')).status, 406);
    assert.equal((await read(url + '?package')).headers.vary, undefined);
  }
  for (const name of names.slice(3)) assert.equal((await read('/' + name)).headers.vary, undefined);
  const changed = Buffer.from('p{color:blue}'.repeat(510));
  await writeFile(asset, changed);
  assert.deepEqual(gunzipSync((await read()).body), changed);
});

test('pinned rules and private catalogues negotiate exact bytes and guard data after compression', async () => {
  const data = {text:'本地测试'.repeat(999)};
  const bytes = Buffer.from(JSON.stringify(data));
  const send = async (encoding,method,asset,guard) => {
    const req = {headers:{'accept-encoding':encoding},method};
    const res = {writeHead(status,headers){Object.assign(this,{status,headers});},end(body){this.body = body;}};
    if (asset) await serveRulesetAsset(req,res,'entry.mjs',bytes,true);
    else await sendCatalogue(req,res,200,data,guard);
    return res;
  };
  for (const asset of [true,false]) {
    const zipped = await send('gzip','GET',asset);
    assert.equal(zipped.status,200);
    assert.equal(zipped.headers.Vary,'Accept-Encoding');
    assert.match(zipped.headers['Cache-Control'],asset ? /immutable/ : /private, no-store/);
    assert.equal(zipped.headers['Content-Encoding'],'gzip');
    assert.ok(zipped.body.length < bytes.length);
    assert.deepEqual(gunzipSync(zipped.body),bytes);
    const head = await send('gzip','HEAD',asset);
    assert.equal(head.headers['Content-Length'],zipped.body.length);
    assert.equal(head.body,undefined);
    assert.deepEqual((await send('gzip;q=0','GET',asset)).body,bytes);
    assert.equal((await send('*;q=0','GET',asset)).status,406);
  }
  await assert.rejects(send('gzip','GET',false,()=>{throw Error('room changed');}),/room changed/);
});

test('public descriptor negotiation retains exact map values and does not reuse bytes across same-ID versions', async () => {
  const read = async (map, encoding, method = 'GET') => {
    const res = { writeHead(status, headers) { Object.assign(this,{status, headers}); }, end(body) { this.body = body; } };
    await sendInstalledMap({ method, headers: { 'accept-encoding': encoding } }, res, map);
    return res;
  };
  const m1 = Object.freeze({ id: 'city', version: '1', name: '兰州', features: [{ a: 1 }] });
  const m2 = Object.freeze({ ...m1, version: '2', features: [] });
  for (const map of [m1,m2,m1]) {
    const [identity, zipped, head] = await Promise.all([read(map,'identity'), read(map,'gzip'), read(map,'gzip','HEAD')]);
    assert.deepEqual(JSON.parse(identity.body), map);
    assert.deepEqual(gunzipSync(zipped.body), identity.body);
    assert.equal(zipped.headers['Cache-Control'], 'no-store');
    assert.equal(zipped.headers['Content-Length'], head.headers['Content-Length']);
    assert.equal(head.body, undefined);
  }
  assert.equal((await read(m1,'*;q=0')).status, 406);
});
