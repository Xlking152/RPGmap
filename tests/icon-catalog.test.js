import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { normalizeActionDefinition } from '../src/actions/model.js';
import {
  BUILTIN_ICONS,
  buildActivePackIndex,
  expandSemanticCandidates,
  inferSemanticIconKey,
  resolveIconSpec,
} from '../src/ui/icon-catalog.js';
import { renderIconBadge } from '../src/ui/icon-badge.js';
import {
  MAX_ICON_FILE_BYTES,
  createIconPackStore,
  resolveDefaultIconPacksDir,
} from '../deployment/local-server/icon-pack-store.mjs';

function makeMockRes() {
  return {
    status: null,
    headers: {},
    body: null,
    writeHead(status, headers = {}) {
      this.status = status;
      this.headers = headers;
    },
    end(payload) {
      this.body = payload ?? null;
    },
  };
}

function sendJson(res, status, body) {
  res.status = status;
  res.body = body;
}

test('builtin icon catalog contains 96-120 named RPG Lucide icons and custom weapon silhouettes', () => {
  const count = Object.keys(BUILTIN_ICONS).length;
  assert.ok(count >= 96 && count <= 120, `expected 96..120 builtin icons, got ${count}`);
});

test('normalizeActionDefinition preserves sanitized icon and whitelisted iconTone', () => {
  const normalized = normalizeActionDefinition({
    id: 'act-fireball',
    name: '火球术',
    category: 'spell',
    icon: 'sem:spell.fire.ball\u0007',
    iconTone: 'FIRE',
  });
  assert.equal(normalized.icon, 'sem:spell.fire.ball');
  assert.equal(normalized.iconTone, 'fire');

  const invalidTone = normalizeActionDefinition({
    id: 'act-invalid',
    name: '测试',
    icon: 'a'.repeat(200),
    iconTone: 'neon-pink',
  });
  assert.equal(invalidTone.icon.length, 160);
  assert.equal('iconTone' in invalidTone, false);

  const legacy = normalizeActionDefinition({ id: 'act-legacy', name: '旧动作' });
  assert.equal('icon' in legacy, false);
  assert.equal('iconTone' in legacy, false);
});

test('resolveIconSpec honors 3-tier priority, wildcard fallback sem:a.b.c -> sem:a.b.* -> sem:a.*, and legacy names', () => {
  const activeIndex = buildActivePackIndex([
    {
      packId: 'fantasy-pack',
      name: 'Fantasy Icons',
      version: '1.0.0',
      assetBaseUrl: '/api/icon-packs/fantasy-pack/',
      semanticMap: {
        'sem:spell.fire.ball': 'spells/fireball.webp',
        'sem:spell.fire.*': 'spells/fire-generic.webp',
        'sem:spell.*': 'spells/generic.webp',
      },
    },
  ], ['fantasy-pack']);

  // Tier 1a: explicit pack:* overrides active pack semantic map
  const explicitPack = resolveIconSpec({ icon: 'pack:custom/my.png', iconTone: 'frost' }, activeIndex);
  assert.equal(explicitPack.source, 'pack');
  assert.equal(explicitPack.url, '/api/icon-packs/custom/my.png');
  assert.equal(explicitPack.tone, 'frost');

  // Tier 1b: explicit builtin:* overrides active pack semantic map
  const explicitBuiltin = resolveIconSpec({ icon: 'builtin:skull', name: '火球术', category: 'spell' }, activeIndex);
  assert.equal(explicitBuiltin.source, 'builtin');
  assert.equal(explicitBuiltin.builtinId, 'skull');

  // Legacy unprefixed Lucide name
  const legacyName = resolveIconSpec({ icon: 'circle-dot' }, activeIndex);
  assert.equal(legacyName.source, 'builtin');
  assert.equal(legacyName.protocol, 'legacy-builtin');
  assert.equal(legacyName.builtinId, 'circle-dot');

  // Tier 2 exact match
  const exact = resolveIconSpec({ icon: 'sem:spell.fire.ball' }, activeIndex);
  assert.equal(exact.source, 'pack');
  assert.equal(exact.matchedKey, 'sem:spell.fire.ball');
  assert.equal(exact.url, '/api/icon-packs/fantasy-pack/spells/fireball.webp');

  // Tier 2 level-2 wildcard fallback (sem:spell.fire.meteor -> sem:spell.fire.*)
  const wild2 = resolveIconSpec({ icon: 'sem:spell.fire.meteor' }, activeIndex);
  assert.equal(wild2.source, 'pack');
  assert.equal(wild2.matchedKey, 'sem:spell.fire.*');
  assert.equal(wild2.url, '/api/icon-packs/fantasy-pack/spells/fire-generic.webp');

  // Tier 2 level-1 wildcard fallback (sem:spell.frost.ray -> sem:spell.*)
  const wild1 = resolveIconSpec({ icon: 'sem:spell.frost.ray' }, activeIndex);
  assert.equal(wild1.source, 'pack');
  assert.equal(wild1.matchedKey, 'sem:spell.*');
  assert.equal(wild1.url, '/api/icon-packs/fantasy-pack/spells/generic.webp');

  // Tier 3 builtin fallback when no active pack matches
  const fallback = resolveIconSpec({ icon: 'sem:combat.melee.axe' }, activeIndex);
  assert.equal(fallback.source, 'builtin');
  assert.equal(fallback.builtinId, 'axe');
  assert.equal(fallback.tone, 'martial');

  assert.deepEqual(expandSemanticCandidates('sem:spell.fire.ball'), [
    'sem:spell.fire.ball',
    'sem:spell.fire.*',
    'sem:spell.*',
    'sem:*',
  ]);
  assert.equal(inferSemanticIconKey({ name: '火球术', category: 'spell' }), 'sem:spell.fire.ball');
  assert.equal(inferSemanticIconKey({ name: '高斯步枪', category: 'item' }), 'sem:scifi.weapon.energy');
});

test('renderIconBadge switches cleanly between micro silhouette (<=20px) and 3-layer slot (>=28px) with overlays', () => {
  const activeIndex = buildActivePackIndex([
    {
      packId: 'test-pack',
      assetBaseUrl: '/api/icon-packs/test-pack/',
      semanticMap: { 'sem:spell.fire.ball': 'fireball.webp' },
    },
  ], ['test-pack']);

  const micro = renderIconBadge({ icon: 'sem:spell.fire.ball' }, { size: 16, activePackIndex: activeIndex });
  assert.match(micro, /rpg-slot--micro/);
  assert.match(micro, /data-icon-source="builtin"/);
  assert.doesNotMatch(micro, /<img\b/);

  const full = renderIconBadge({ icon: 'sem:spell.fire.ball' }, {
    size: 40,
    variant: 'aura-active',
    activePackIndex: activeIndex,
    overlays: { topLeft: '3环', topRight: 'Q', bottomRight: '5' },
  });
  assert.doesNotMatch(full, /rpg-slot--micro/);
  assert.match(full, /rpg-slot--aura-active/);
  assert.match(full, /<img class="rpg-slot-img" src="\/api\/icon-packs\/test-pack\/fireball\.webp"[^>]*loading="lazy"/);
  assert.match(full, /onerror=/);
  assert.match(full, /rpg-slot-vignette/);
  assert.match(full, /rpg-slot-frame/);
  assert.match(full, /rpg-slot-corner--tl">3环/);
  assert.match(full, /rpg-slot-corner--tr">Q/);
  assert.match(full, /rpg-slot-corner--br">5/);
});

test('icon-pack-store honors RPGMAP_ICON_PACKS_DIR and blocks traversal, symlink escape, oversize files, and unsafe SVGs', async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-icon-store-'));
  const outsideDir = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-icon-outside-'));
  try {
    assert.equal(resolveDefaultIconPacksDir({ RPGMAP_ICON_PACKS_DIR: tempRoot }), path.resolve(tempRoot));

    const packDir = path.join(tempRoot, 'sample-pack');
    await mkdir(path.join(packDir, 'icons'), { recursive: true });
    await writeFile(path.join(packDir, 'manifest.json'), JSON.stringify({
      schemaVersion: 1,
      kind: 'icon-pack',
      packId: 'sample-pack',
      name: '示例图标包',
      version: '1.0.0',
      semanticMap: {
        'sem:spell.fire.ball': 'icons/fire.svg',
      },
      icons: [{ id: 'fire', file: 'icons/fire.svg', label: '火焰', domain: 'spell', tone: 'fire' }],
    }), 'utf8');

    await writeFile(path.join(packDir, 'icons', 'fire.svg'), '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/></svg>', 'utf8');
    await writeFile(path.join(packDir, 'icons', 'evil-script.svg'), '<svg><script>alert(1)</script></svg>', 'utf8');
    await writeFile(path.join(packDir, 'icons', 'evil-onload.svg'), '<svg onload="alert(1)"></svg>', 'utf8');
    await writeFile(path.join(packDir, 'icons', 'evil-link.svg'), '<svg><image href="https://evil.example/x.png"/></svg>', 'utf8');
    await writeFile(path.join(packDir, 'icons', 'huge.png'), Buffer.alloc(MAX_ICON_FILE_BYTES + 1, 0x41));

    const outsideSecret = path.join(outsideDir, 'secret.png');
    await writeFile(outsideSecret, Buffer.from('not-an-icon'));
    let symlinkCreated = false;
    try {
      await symlink(outsideSecret, path.join(packDir, 'icons', 'escape.png'));
      symlinkCreated = true;
    } catch {
      // Windows non-elevated symlink creation may fail; skip only the symlink creation sub-assertion
    }

    const store = createIconPackStore({
      directory: tempRoot,
      activeConfigFile: path.join(tempRoot, '_active.json'),
      authenticate: () => ({ role: 'gm' }),
      readBody: async req => Buffer.from(JSON.stringify(req._body || {})),
    });
    await store.initialize();

    // Valid SVG served with ETag + 304 support
    const validRes = makeMockRes();
    assert.equal(await store.handle({ method: 'GET', url: '/api/icon-packs/sample-pack/icons/fire.svg', headers: {} }, validRes, sendJson), true);
    assert.equal(validRes.status, 200);
    assert.ok(validRes.headers.ETag);

    const notModRes = makeMockRes();
    await store.handle({ method: 'GET', url: '/api/icon-packs/sample-pack/icons/fire.svg', headers: { 'if-none-match': validRes.headers.ETag } }, notModRes, sendJson);
    assert.equal(notModRes.status, 304);

    // PUT /api/icon-packs/active persists preference
    const putRes = makeMockRes();
    await store.handle({ method: 'PUT', url: '/api/icon-packs/active', _body: { activePackIds: ['sample-pack'] } }, putRes, sendJson);
    assert.equal(putRes.status, 200);
    assert.deepEqual(putRes.body.activePackIds, ['sample-pack']);

    const listRes = makeMockRes();
    await store.handle({ method: 'GET', url: '/api/icon-packs', headers: {} }, listRes, sendJson);
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.packs.length, 1);
    assert.deepEqual(listRes.body.activePackIds, ['sample-pack']);

    // Path traversal attempts blocked
    for (const badPath of ['../secret.png', '%2e%2e/secret.png', 'icons\\fire.svg', 'C:/Windows/win.ini']) {
      const bad = await store.readAsset('sample-pack', badPath);
      assert.equal(bad.ok, false, `expected traversal blocked for ${badPath}`);
      assert.equal(bad.status, 400);
    }

    // Oversized file blocked (> 512 KB)
    const huge = await store.readAsset('sample-pack', 'icons/huge.png');
    assert.equal(huge.ok, false);
    assert.equal(huge.status, 413);
    assert.equal(huge.code, 'asset_too_large');

    // Unsafe SVGs blocked
    for (const evilFile of ['icons/evil-script.svg', 'icons/evil-onload.svg', 'icons/evil-link.svg']) {
      const evil = await store.readAsset('sample-pack', evilFile);
      assert.equal(evil.ok, false, `expected unsafe SVG blocked for ${evilFile}`);
      assert.equal(evil.code, 'unsafe_svg_blocked');
    }

    // Symlink escape blocked
    if (symlinkCreated) {
      const escaped = await store.readAsset('sample-pack', 'icons/escape.png');
      assert.equal(escaped.ok, false);
      assert.equal(escaped.status, 403);
      assert.equal(escaped.code, 'symlink_escape_blocked');
    }
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
    await rm(outsideDir, { recursive: true, force: true });
  }
});
