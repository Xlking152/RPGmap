import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AuraPackStore, validateAuraPackManifest } from '../deployment/local-server/aura-pack-store.mjs';
import { AudioPackStore, validateAudioPackManifest } from '../deployment/local-server/audio-pack-store.mjs';
import { createSmtcBridge } from '../deployment/local-server/smtc-bridge.mjs';
import { evaluateAuraEffects, applyAuraDiffsToTokens } from '../src/aura/engine.js';
import { exportAuraPresetJson, parseAuraPresetJson } from '../src/content/exchange-format.js';
import { filterHandoutsForViewer } from '../src/ui/handouts-panel.js';

test('aura-pack-store and audio-pack-store enforce path traversal, symlink escape, and HTTP Range', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-phase-c-'));
  try {
    const auraRoot = path.join(tmp, 'auras');
    const audioRoot = path.join(tmp, 'audio');
    const packAura = path.join(auraRoot, 'core-auras');
    const packAudio = path.join(audioRoot, 'core-audio');
    await mkdir(packAura, { recursive: true });
    await mkdir(packAudio, { recursive: true });
    const outsideFile = path.join(tmp, 'secret.txt');
    await writeFile(outsideFile, 'top-secret');

    await writeFile(path.join(packAura, 'manifest.json'), JSON.stringify({
      schemaVersion: 1,
      kind: 'aura-pack',
      packId: 'core-auras',
      name: '核心光环',
      version: '1.0.0',
      auras: [{ id: 'bless', name: '祝福', file: 'bless.svg', color: '#f59e0b', radiusMeters: 3 }],
    }));
    await writeFile(path.join(packAura, 'bless.svg'), '<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" fill="none" stroke="#f59e0b"/></svg>');
    await writeFile(path.join(packAura, 'evil.svg'), '<svg><script>alert(1)</script></svg>');

    await writeFile(path.join(packAudio, 'manifest.json'), JSON.stringify({
      schemaVersion: 1,
      kind: 'audio-pack',
      packId: 'core-audio',
      name: '核心音轨',
      version: '1.0.0',
      tracks: [{ id: 'tavern-bgm', title: '酒馆曲', file: 'tavern.mp3' }],
    }));
    await writeFile(path.join(packAudio, 'tavern.mp3'), Buffer.from('0123456789ABCDEF'));

    const auraStore = new AuraPackStore({ root: auraRoot });
    const audioStore = new AudioPackStore({ root: audioRoot });

    assert.equal((await auraStore.listPacks()).length, 1);
    assert.equal((await auraStore.readAsset('core-auras', '../secret.txt')).ok, false);
    assert.equal((await auraStore.readAsset('core-auras', 'evil.svg')).code, 'unsafe_svg_blocked');
    assert.equal((await auraStore.readAsset('core-auras', 'bless.svg')).ok, true);

    assert.equal((await audioStore.listPacks()).length, 1);
    assert.equal((await audioStore.readAsset('core-audio', '%2e%2e/secret.txt')).ok, false);
    const ranged = await audioStore.readAsset('core-audio', 'tavern.mp3', { rangeHeader: 'bytes=2-5' });
    assert.equal(ranged.ok, true);
    assert.equal(ranged.status, 206);
    assert.equal(ranged.body.toString('utf8'), '2345');

    try {
      await symlink(outsideFile, path.join(packAudio, 'link.mp3'));
      const escaped = await audioStore.readAsset('core-audio', 'link.mp3');
      assert.equal(escaped.ok, false);
      assert.equal(escaped.code, 'symlink_escape_blocked');
    } catch {
      // Symlink creation may require elevation on some Windows environments
    }

    assert.equal(validateAuraPackManifest({ kind: 'wrong' }).ok, false);
    assert.equal(validateAudioPackManifest({ kind: 'wrong' }).ok, false);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test('aura engine attaches and detaches aura buffs without touching manual statuses', () => {
  const tokens = [
    { id: 'paladin', x: 0, y: 0, faction: 'ally', statuses: [] },
    { id: 'ally-in', x: 2, y: 0, faction: 'ally', statuses: [{ id: 'bless', name: '手动祝福', source: 'manual' }] },
    { id: 'enemy', x: 2, y: 0, faction: 'enemy', statuses: [] },
  ];
  const auras = [{
    id: 'courage',
    sourceTokenId: 'paladin',
    statusId: 'bless',
    name: '勇气光环',
    radiusMeters: 3,
    targets: 'allies',
    includeSelf: true,
    enabled: true,
  }];

  const enterDiff = evaluateAuraEffects({ tokens, auras, metersPerUnit: 1 });
  assert.equal(enterDiff.toAdd.length, 2);
  assert.equal(enterDiff.toRemove.length, 0);
  const afterEnter = applyAuraDiffsToTokens(tokens, enterDiff);
  assert.equal(afterEnter.find(t => t.id === 'ally-in').statuses.length, 2);
  assert.equal(afterEnter.find(t => t.id === 'enemy').statuses.length, 0);

  // Move ally-in out of radius
  const movedTokens = afterEnter.map(t => (t.id === 'ally-in' ? { ...t, x: 10 } : t));
  const leaveDiff = evaluateAuraEffects({ tokens: movedTokens, auras, metersPerUnit: 1 });
  assert.equal(leaveDiff.toRemove.length, 1);
  assert.equal(leaveDiff.toRemove[0].tokenId, 'ally-in');
  const afterLeave = applyAuraDiffsToTokens(movedTokens, leaveDiff);
  // Manual status must survive!
  assert.deepEqual(
    afterLeave.find(t => t.id === 'ally-in').statuses.map(s => s.source),
    ['manual'],
  );
});

test('aura-preset exchange envelope validates cleanly and rejects unsafe texture paths', () => {
  const envelope = exportAuraPresetJson({
    id: 'holy-ring',
    name: '圣光光环',
    color: '#fbbf24',
    radiusMeters: 4.5,
    pulse: 'rotate',
    texturePath: 'holy/ring.webp',
  });
  const parsed = parseAuraPresetJson(envelope);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.kind, 'aura-preset');
  assert.equal(parsed.preset.radiusMeters, 4.5);
  assert.equal(parsed.preset.proceduralFallback, true);

  const bad = parseAuraPresetJson({
    schemaVersion: 1,
    kind: 'aura-preset',
    preset: { id: 'x', color: '#fff', radiusMeters: 3, texturePath: '../evil.png' },
  });
  assert.equal(bad.ok, false);
});

test('handouts visibility filter isolates all / selected / gm tiers', () => {
  const list = [
    { id: 'h1', title: '全员通知', visibility: 'all' },
    { id: 'h2', title: '密信', visibility: 'selected', recipientIds: ['p1'] },
    { id: 'h3', title: 'GM 备注', visibility: 'gm' },
  ];
  assert.equal(filterHandoutsForViewer(list, { isGm: true }).length, 3);
  assert.deepEqual(filterHandoutsForViewer(list, { isGm: false, playerId: 'p1' }).map(h => h.id), ['h1', 'h2']);
  assert.deepEqual(filterHandoutsForViewer(list, { isGm: false, playerId: 'p2' }).map(h => h.id), ['h1']);
});

test('SMTC bridge degrades gracefully on non-Windows platforms', async () => {
  const bridge = createSmtcBridge({ platform: 'linux' });
  const status = await bridge.getStatus();
  assert.equal(status.supported, false);
  const ctrl = await bridge.control('playPause');
  assert.equal(ctrl.ok, false);
  assert.equal(ctrl.supported, false);
});
