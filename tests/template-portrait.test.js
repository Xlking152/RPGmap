import test from 'node:test';
import assert from 'node:assert/strict';
import { describeActor, normalizeActorDocument, performActorOperation } from '../src/actor/model.js';
import { createActorFromCompendium } from '../src/entities/model.js';
import { entityAvatarHtml } from '../src/entities/sheet-renderer.js';
import { createTokenViewModel } from '../src/render/token-view-model.js';
import { planEncounter } from '../src/encounters/placement.js';
import { pf1eRuleset as pf } from '../src/rulesets/pf1e/index.js';
import { infiniteHorrorRuleset as ih } from '../src/rulesets/infinite-horror/index.js';
import bestiary from '../packs/pf1e/monsters-extended.json' with { type: 'json' };
import starter from '../packs/pf1e/monsters.json' with { type: 'json' };
import survivors from '../packs/infinite-horror/actors.json' with { type: 'json' };
import creatures from '../packs/infinite-horror/monsters.json' with { type: 'json' };

const bear = bestiary.items.find(item => item.id === 'pf1e-companion-灰熊');
const survivor = survivors.items.find(item => item.id === 'ih-sample-pc');
const licker = creatures.items.find(item => item.id === 'ih-sample-licker');
const samples = [[pf, bestiary, bear], [ih, survivors, survivor], [ih, creatures, licker]];

function withPortrait(base, key, digit = 'a') {
  const packageFingerprint = digit.repeat(64);
  const assetBase = `/api/packages/rulesets/${base.id}/${base.version}/content/${packageFingerprint}/files/`;
  const resources = { [key]: 'assets/icons/portrait.webp' };
  return { ...base, metadata: { ...base.metadata, assetBase, packageFingerprint, resources } };
}

function mapPortrait(actor, ruleset, texture) {
  const token = { id: 'test', actorId: actor.id, placement: 'map', x: 1, y: 1, texture };
  return createTokenViewModel({ actor, ruleset, token }).avatarDataUrl;
}

test('unillustrated built-ins persist only a catalogue key and resolve the active package on sheet and map', () => {
  for (const [base, { category }, item] of samples) {
    const key = `icon.${category}.${item.id}`;
    const first = withPortrait(base, key);
    const actor = createActorFromCompendium(item, { ruleset: first, source: 'builtin', category });
    assert.equal(actor.prototypeToken.portraitIcon, key);
    assert.equal(actor.img, null);
    assert.equal(actor.prototypeToken.texture.src, null);
    const saved = JSON.stringify(actor);
    assert.doesNotMatch(saved, /\/api\/packages\/rulesets\//);
    for (const ruleset of [first, withPortrait(base, key, 'b')]) {
      const restored = normalizeActorDocument(JSON.parse(saved), { ruleset });
      const url = ruleset.metadata.assetBase + 'assets/icons/portrait.webp';
      assert.equal(describeActor(restored, { ruleset }).avatarDataUrl, url);
      assert.ok(entityAvatarHtml(restored, ruleset).includes(`src="${url}"`));
      assert.equal(mapPortrait(restored, ruleset), url);
      assert.equal(restored.prototypeToken.portraitIcon, key);
      assert.equal(restored.img, null);
    }
  }
});

test('normalizing old saves, importing user copies and retaining existing artwork never assign a new icon', () => {
  const ruleset = withPortrait(pf, 'icon.monsters.' + bear.id);
  const options = { ruleset, category: 'monsters', source: 'builtin' };
  for (const actor of [
    normalizeActorDocument(bear, { ruleset }),
    createActorFromCompendium(bear, { ...options, source: 'user' }),
    createActorFromCompendium(bear, { ruleset }),
  ]) {
    assert.equal(actor.prototypeToken.portraitIcon, undefined);
    assert.doesNotMatch(entityAvatarHtml(actor, ruleset), /<img/);
    assert.equal(mapPortrait(actor, ruleset), null);
  }
  const goblin = starter.items.find(item => item.id === 'pf1e-preset-goblin-warrior');
  const pictured = createActorFromCompendium(goblin, options);
  assert.ok(goblin.img);
  assert.equal(pictured.prototypeToken.portraitIcon, undefined);
  assert.equal(mapPortrait(pictured, ruleset), goblin.img);
  const texture = { src: 'asset:' + 'c'.repeat(64) };
  const textured = createActorFromCompendium({ ...bear, prototypeToken: { texture } }, options);
  assert.equal(textured.prototypeToken.portraitIcon, undefined);
  assert.equal(mapPortrait(textured, ruleset), texture.src);
});

test('explicit assets, active form portraits and individual token textures take precedence over the package icon', () => {
  const asset = 'asset:' + 'd'.repeat(64);
  const face = 'asset:' + 'e'.repeat(64);
  const texture = { src: 'asset:' + 'f'.repeat(64) };
  for (const [base, { category }, item] of samples) {
    const ruleset = withPortrait(base, `icon.${category}.${item.id}`);
    const actor = createActorFromCompendium(item, { ruleset, source: 'builtin', category });
    assert.equal(performActorOperation(actor, { type: 'avatar.set', avatarDataUrl: asset }, { ruleset }).changed, true);
    assert.ok(entityAvatarHtml(actor, ruleset).includes(`data-content-ref="${asset}"`));
    assert.equal(mapPortrait(actor, ruleset), asset);
    if (base === ih) {
      actor.system.forms.find(form => form.id === actor.system.currentFormId).avatarDataUrl = face;
      assert.ok(entityAvatarHtml(actor, ruleset).includes(`data-content-ref="${face}"`));
      assert.equal(mapPortrait(actor, ruleset), face);
    }
    assert.equal(mapPortrait(actor, ruleset, texture), texture.src);
  }
});

test('restricted views and unavailable or mismatched packages do not reveal a template portrait', () => {
  const ruleset = withPortrait(ih, 'icon.actors.' + survivor.id);
  const actor = createActorFromCompendium(survivor, { ruleset, source: 'builtin', category: 'actors' });
  const mismatch = { ...ruleset, metadata: { ...ruleset.metadata, packageFingerprint: 'b'.repeat(64) } };
  for (const [subject, active] of [
    [{ ...actor, audienceRestricted: true }, ruleset],
    [actor, withPortrait(ih, 'icon.monsters.' + licker.id)],
    [actor, mismatch],
  ]) {
    assert.doesNotMatch(entityAvatarHtml(subject, active), /<img/);
    assert.equal(mapPortrait(subject, active), null);
  }
});

test('mixed encounters preserve the source of each group even when user and built-in template IDs match', () => {
  const ruleset = withPortrait(pf, 'icon.monsters.' + bear.id);
  const { operations, tokens } = planEncounter({
    ruleset, role: 'gm', sceneId: 'hall', x: 20, y: 20,
    world: { activeSceneId: 'hall', scenes: [{ id: 'hall', tokens: [] }] },
    map: { width: 40, height: 40, metersPerUnit: 1, features: [] },
    groups: [{ item: bear, source: 'builtin', count: 2 }, { item: bear, source: 'user', count: 1 }],
  });
  const actors = operations.filter(op => op.type === 'actor.upsert').map(op => op.payload.actor);
  assert.equal(actors.length, 2);
  const portraits = tokens.map(token => {
    const actor = actors.find(item => item.id === token.actorId);
    return createTokenViewModel({ actor, ruleset, token }).avatarDataUrl;
  });
  const url = ruleset.metadata.assetBase + 'assets/icons/portrait.webp';
  assert.deepEqual(portraits, [url, url, null]);
});
