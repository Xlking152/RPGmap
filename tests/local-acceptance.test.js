import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { selectStage, assertCandidate } from '../scripts/local-acceptance.mjs';

const root = path.resolve('workspace');
const checkout = { version:'4.5.1', commit:'a'.repeat(40) };
const old = 'b'.repeat(40);
const manifest = { version:checkout.version, source:{...checkout,sourceDirty:false} };

test('local acceptance selects only the development stage unless explicitly requested', () => {
  const local = selectStage(root,[],false);
  assert.equal(local.stage,path.join(root,'artifact/dev/desktop-stage'));
  assert.equal(local.channel,'development');
  const release = selectStage(root,['--release'],false);
  assert.equal(release.stage,path.join(root,'artifact/desktop-stage'));
  assert.deepEqual(selectStage(root,[],true),release);
  const stage = selectStage(root,['--stage=explicit','--installed=program'],false);
  assert.equal(stage.stage,path.resolve('explicit'));
  assert.equal(stage.installed,'program');
  assert.equal(stage.channel,undefined);
  assert.throws(()=>selectStage(root,['--stage='],false));
  assert.throws(()=>selectStage(root,['--stalge=typo'],false));
});

test('matching filenames cannot substitute a different channel, SHA, version or dirty build', () => {
  const dev = {...manifest,source:{...manifest.source,channel:'development'}};
  assertCandidate(dev,checkout,{channel:'development'});
  assertCandidate(manifest,checkout,{channel:'release'});
  assert.throws(()=>assertCandidate(dev,checkout,{channel:'release'}));
  assert.throws(()=>assertCandidate(manifest,checkout,{channel:'development'}));
  for (const changed of [{commit:old},{sourceDirty:true},{version:'4.0.0'}]) {
    assert.throws(()=>assertCandidate({...manifest,source:{...manifest.source,...changed}},checkout));
  }
  assert.throws(()=>assertCandidate(manifest,{...checkout,version:'4.5.5'}));
});

test('historical input is valid only with an exact, explicit fixture commit', () => {
  const fixture = {version:'4.0.0',source:{version:'4.0.0',commit:old,sourceDirty:false}};
  assert.throws(()=>assertCandidate(fixture,checkout));
  assert.throws(()=>assertCandidate(fixture,checkout,{fixtureCommit:old.slice(0,8)}));
  assert.throws(()=>assertCandidate(fixture,checkout,{fixtureCommit:checkout.commit}));
  assertCandidate(fixture,checkout,{channel:'release',fixtureCommit:old});
});
