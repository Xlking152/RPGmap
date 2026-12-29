import test from 'node:test';
import assert from 'node:assert/strict';
import fs, { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { indexArchiveFiles, mapFileHash, readMapArchiveFiles, writeMapArchiveFiles } from '../src/packages/map-archive.js';
import { RulesetPackageStore, buildRulesetArchive, inspectRulesetArchive } from '../deployment/local-server/ruleset-store.mjs';

const resource = 'assets/guide.json';
function fixture(id, version) {
  const ruleset = { id, version, title: id + ' ' + version };
  const sourceCommit = 'test';
  const resources = { guide:resource };
  const bytes = buildRulesetArchive({ ruleset, entry:'export default ' + JSON.stringify({ ...ruleset, apiVersion:1 }),
    metadata:{ resources, sourceCommit, ui:'assets/ui.json' },
    files:{ [resource]:JSON.stringify({ id, version }), 'assets/ui.json':'{"compact":true}',
      'assets/other.json':JSON.stringify({ notes:'x'.repeat(32768) }) } });
  const { fingerprint } = inspectRulesetArchive(bytes);
  return { bytes, receipt:{ ...ruleset, fingerprint, resources, filename:id + '-' + version + '.rpgrules',
    sourceCommit, size:bytes.length, sha256:mapFileHash(bytes) } };
}

async function temporary(t) {
  const dir = await mkdtemp(join(tmpdir(), 'rpgmap-demand-'));
  t.after(() => rm(dir, { recursive:true, force:true, maxRetries:5 }));
  return dir;
}

// Observe actual package reads. Filesystem metadata checks do not open content.
function observe(t, dir) {
  const reads = [];
  const readFileOriginal = readFile;
  const spy = t.mock.method(fs, 'readFile', (file,...args) => {
    if (String(file).startsWith(dir)) reads.push(String(file));
    return readFileOriginal(file,...args);
  });
  syncBuiltinESMExports();
  t.after(() => { spy.mock.restore(); syncBuiltinESMExports(); });
  return reads;
}

test('installed versions start from receipts and directories, then validate only the requested version once for concurrent readers', async t => {
  const root = await temporary(t);
  const [a,b] = ['1','2'].map(v => fixture('bay', v));
  const open = () => new RulesetPackageStore({ root }).initialize();
  const installed = await open();
  for (const pack of [a,b]) await installed.install(pack.bytes);
  const reads = observe(t, root);
  const store = await open();
  assert.equal(store.list().length, 2);
  assert.deepEqual(reads.map(file=>basename(file)).sort(), ['.versions.json','manifest.json','manifest.json']);
  reads.length = 0;
  const [one,two,meta] = await Promise.all([store.get(a.receipt),store.get(a.receipt),store.verifiedMetadata(a.receipt)]);
  assert.equal(one,two);
  assert.equal(one.version,'1');
  assert.equal(meta.uiConfig.compact,true);
  assert.equal(reads.filter(file=>basename(file)==='package.rpgrules').length,1);
  assert.ok(reads.every(file=>file.startsWith(join(root,'bay','1'))));
  reads.length = 0;
  assert.equal(JSON.parse(await store.readAsset(a.receipt,resource)).version,'1');
  assert.deepEqual(reads.map(file=>basename(file)),['guide.json']);
  await assert.rejects(store.get({ ...b.receipt, fingerprint:a.receipt.fingerprint }), {code:'ruleset_package_version_conflict'});
  assert.equal(reads.length,1);
  const file = store.file(b.receipt, resource);
  assert.deepEqual((await store.install(b.bytes)).uiConfig,{compact:true});
  const changed = Buffer.from(await readFile(file));
  changed[0] ^= 1;
  await writeFile(file,changed);
  assert.throws(() => store.file(b.receipt,resource),{code:'ruleset_archive_corrupt'});
  await assert.rejects(store.remove(b.receipt),{code:'ruleset_archive_corrupt'});
  assert.deepEqual(await readFile(file),changed);
  assert.equal((await store.get(a.receipt)).version,'1');
  assert.equal((await store.install(b.bytes)).repaired,true);
  assert.equal((await store.get(b.receipt)).version,'2');
});

test('old version receipts and changed installations receive a full scan without running inactive code', async t => {
  const root = await temporary(t);
  const sample = fixture('receipt','1');
  const open = () => new RulesetPackageStore({root}).initialize();
  await (await open()).install(sample.bytes);
  const file = join(root,'.versions.json');
  const history = JSON.parse(await readFile(file));
  delete history.versions[0].stamp;
  await writeFile(file,JSON.stringify(history));
  const reads = observe(t,root);
  const restored = await open();
  assert.equal(restored.list().length,1);
  assert.ok(reads.some(f=>basename(f)==='package.rpgrules'));
  assert.equal(JSON.parse(await readFile(file)).schemaVersion,1);
  reads.length=0;
  await open();
  assert.ok(!reads.some(f=>basename(f)==='package.rpgrules'));
  const archive = join(root,'receipt','1','package.rpgrules');
  const broken = Buffer.from(sample.bytes);
  broken[33] ^= 1;
  await writeFile(archive,broken);
  const damaged = await open();
  assert.equal(damaged.unavailable()[0].code,'ruleset_archive_corrupt');
  assert.equal(damaged.list().length,0);
  assert.equal((await damaged.install(sample.bytes)).repaired,true);
});

test('a selected card catalogue rejects stale bindings, isolated prerequisites and changed sources without reading unchanged content', async t => {
  const root = await temporary(t);
  const store = await new RulesetPackageStore({ root }).initialize();
  const base = fixture('navigation','1');
  const parent = await store.install(base.bytes);
  const rule = { id:'passage', version:'1', title:'航道', apiVersion:1 };
  const path = 'assets/lore/chapter/guide.json';
  const content = JSON.stringify({ kind:'rule-card-extension', version:1, ruleset:rule.id, rulesetVersion:rule.version,
    packId:'pilot', revision:'1', title:'引航', skills:[{id:'port',name:'港口',description:'West'}] });
  const bytes = buildRulesetArchive({ ruleset:rule,
    entry:`export default {...${JSON.stringify(rule)},actor:{createDefault(){return {system:{}}},cardLibrary:{parse:pack=>pack}}}`,
    files:{[path]:content}, metadata:{dependencies:[{id:parent.id,version:parent.version,fingerprint:parent.fingerprint}],cardPacks:[path]} });
  const child = await store.install(bytes);
  const active = await store.get(child);
  const stale = {...active,metadata:{...active.metadata,packageFingerprint:'0'.repeat(64)}};
  const reads = observe(t,root);
  const conflict = {code:'ruleset_package_version_conflict'};
  await assert.rejects(store.get(stale),conflict);
  await assert.rejects(store.cardPacks(stale),conflict);
  await assert.rejects(store.remove(stale),conflict);
  assert.equal((await store.cardPacks(active))[0].cards[0].description,'West');
  assert.deepEqual(reads,[]);

  const corrupt = {code:'ruleset_archive_corrupt'};
  await writeFile(store.file(parent,resource),'{}');
  await assert.rejects(store.readAsset(parent,resource),corrupt);
  await assert.rejects(store.cardPacks(active),{code:'ruleset_dependency_missing'});
  assert.equal((await store.install(base.bytes)).repaired,true);
  assert.equal((await store.cardPacks(active)).length,1);
  await writeFile(store.file(active,path),content.replace('West','East'));
  assert.throws(()=>store.file(active,path),corrupt);
  await assert.rejects(store.cardPacks(active),corrupt);
  await assert.rejects(store.cardPacks(active),corrupt);
  assert.equal((await store.install(bytes)).repaired,true);
  assert.equal((await store.cardPacks(active))[0].cards[0].description,'West');
  assert.equal((await store.remove(child)).removed,true);
});

test('bundled archives verify the selected exact receipt, serve independent buffers and reject replacement', async t => {
  const root = await temporary(t), bundledDir = join(root,'seeds');
  await mkdir(bundledDir);
  const a = fixture('north','1'), b = fixture('south','1');
  for (const pack of [a,b]) await writeFile(join(bundledDir,pack.receipt.filename),pack.bytes);
  // The bundled seed predates this session. On Windows two same-size writes
  // in one clock tick can otherwise keep the exact same file identity.
  await fs.utimes(join(bundledDir,a.receipt.filename),1e9,1e9);
  const reads = observe(t,bundledDir);
  const open = () => new RulesetPackageStore({ root:join(root,'user'), bundledDir,
    distribution:[a.receipt,b.receipt] }).initialize();
  const store = await open();
  assert.equal(store.list().length,2);
  assert.deepEqual(reads,[]);
  const [rule,metadata] = await Promise.all([store.get(a.receipt),store.verifiedMetadata(a.receipt)]);
  assert.equal(rule.id,'north');
  assert.equal(metadata.fingerprint,a.receipt.fingerprint);
  const data = await store.readAsset(a.receipt,resource);
  data.fill(0);
  assert.equal(JSON.parse(await store.readAsset(a.receipt,resource)).id,'north');
  assert.deepEqual(reads.map(file=>basename(file)),[a.receipt.filename]);
  const file = join(bundledDir,a.receipt.filename), broken = Buffer.from(a.bytes);
  broken[33] ^= 1;
  await writeFile(file,broken);
  await assert.rejects(store.readAsset(a.receipt,resource),{code:'ruleset_distribution_invalid'});
  const restarted = await open();
  assert.equal((await restarted.get(b.receipt)).id,'south');
  await assert.rejects(restarted.get(a.receipt),{code:'ruleset_distribution_invalid'});
  await writeFile(file,a.bytes);
  assert.equal((await (await open()).get(a.receipt)).id,'north');
});

test('the ZIP directory checks every header and defers payload reads, while the normal reader still checks the entire archive',()=>{
  const good = 'assets/good.png', bad = 'assets/bad.png';
  const archive = writeMapArchiveFiles({[good]:'readable',[bad]:'damaged'},{compress:false});
  const corrupt = Buffer.from(archive);
  corrupt[corrupt.indexOf('damaged')] ^= 1;
  const index = indexArchiveFiles(corrupt);
  assert.equal(index.get(good).read().toString(),'readable');
  assert.throws(()=>index.get(bad).read(),{code:'map_archive_corrupt'});
  assert.throws(()=>readMapArchiveFiles(corrupt),{code:'map_archive_corrupt'});
  const invalid = Buffer.from(archive);
  invalid[0] ^= 1;
  assert.throws(()=>indexArchiveFiles(invalid),/ZIP/);
});
