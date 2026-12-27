import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultActor } from '../src/actor/model.js';
import { prepareRuleset } from '../src/ruleset/contract.js';
import { createActiveCardForm } from '../src/ui/active-card-form.js';
import { libraryDirectory, folders, bookNames } from '../src/ui/compendium/directory.js';
import { folderView } from '../src/ui/compendium/view.js';
import { cardView, modal, renderCardFace } from '../src/ui/cards/detail.js';
import { CATEGORY_TABS, compendiumTabs, nativeEntries } from '../src/ui/compendium-categories.js';
import tide, { tidePack } from '../examples/tide/tide-ruleset.js';
import { tideUi, tideAssets } from '../examples/tide/tide-ui.js';

function fixture(version = tide.version, char = 'a', ui = tideUi) {
  const packageFingerprint = char.repeat(64);
  const assetBase = `/api/packages/rulesets/tide/${version}/content/${packageFingerprint}/files/`;
  const ruleset = prepareRuleset({ ...tide, version, ui,
    metadata: { packageFingerprint, assetBase, resources: tideAssets.metadata.resources } });
  return { ruleset, actor: createDefaultActor({ ruleset, id: 'pilot' }), assetBase };
}

test('the library follows the selected layout and its aliases without inheriting PF1e categories', () => {
  const { ruleset } = fixture();
  assert.equal(compendiumTabs(), CATEGORY_TABS);
  assert.equal(compendiumTabs(ruleset).some(tab => tab.id === 'spells'), false);
  assert.equal(nativeEntries(ruleset, 'all').length, 6);
  assert.deepEqual(nativeEntries(ruleset, 'skills', '气息').map(row => row.id), ['dive', 'echo']);
  assert.deepEqual(nativeEntries(ruleset, 'passives').map(row => row.id), ['current']);
  assert.deepEqual(nativeEntries({}, 'all'), []);
  const rows = libraryDirectory(ruleset, [], {});
  assert.ok([...bookNames(rows, ruleset).values()].includes(ruleset.title));
  for (const mode of ['grid','list']) {
    const html = folderView(folders(rows, ruleset), mode);
    assert.match(html, /data-cb-folder="skills"/);
    assert.match(html, /潮技/);
    assert.match(html, /data-cb-folder="passives"/);
    assert.doesNotMatch(html, /法术|专长与特质|快捷预设/);
  }
});

test('native, pack and learned views share a declared identity, without charging resources or changing a save', () => {
  const { ruleset, actor, assetBase } = fixture();
  const library = ruleset.actor.cardLibrary;
  const native = { ruleset, actor, collection: 'skills', id: 'surge' };
  const entry = { ruleset, actor, pack: tidePack, card: tidePack.cards[0] };
  const before = structuredClone(actor);
  assert.equal(cardView(native).type, '潮技');
  assert.equal(cardView({ ...native, actor: null }).resource, undefined);
  assert.equal(cardView({ ...native, collection: 'passives', id: 'current' }).description, tidePack.cards.at(-1).description);
  const other = cardView({ ...entry, pack: { ...tidePack, packId: 'not-linked' } });
  assert.ok(!other.icon && !other.resource);
  for (const view of [cardView(native), cardView(entry)]) {
    assert.equal(view.description, entry.card.description);
    assert.equal(view.resource, '潮能 × 2 · 剩余 6');
    assert.ok(renderCardFace(view, ruleset).includes(assetBase + 'assets/wave.svg'));
  }
  assert.deepEqual(actor, before);
  const preview = library.preview(actor, tidePack);
  assert.ok(library.apply(actor, preview.operation).changed);
  const instanceId = preview.rows[0].id;
  const overrides = { name: '逐浪', description: '个性化 <b>注释</b>' };
  assert.ok(library.apply(actor, library.change(actor, instanceId, 'customize', overrides).operation).changed);
  const saved = structuredClone(actor);
  const held = cardView({ ruleset, actor, instanceId });
  assert.deepEqual(cardView(native), held);
  assert.equal(held.name, overrides.name);
  assert.equal(held.resource, '潮能 × 2 · 剩余 6');
  assert.match(renderCardFace(held, ruleset), /&lt;b&gt;注释&lt;\/b&gt;/);
  assert.equal(cardView(entry).name, entry.card.name);
  assert.deepEqual(actor, saved);
});

test('same ruleset id with a different package switches resource labels and asset paths', () => {
  const a = fixture();
  const ui = structuredClone(tideUi);
  ui.layout.resources[0].label = '海流';
  ui.layout.aliases.resource = '所需';
  const b = fixture('1.0.1', 'b', ui);
  for (const current of [a, b, a]) {
    const { ruleset, actor, assetBase } = current;
    const html = renderCardFace(cardView({ ruleset, actor, collection: 'skills', id: 'surge' }), ruleset);
    assert.ok(html.includes(assetBase + 'assets/wave.svg'));
    assert.ok(!html.includes((current === a ? b : a).assetBase));
    if (current === b) assert.match(html, /所需<\/dt><dd>海流 × 2/);
    else assert.doesNotMatch(html, /所需|海流/);
  }
});

test('custom active card templates and selectors use the allowed targets, checks and pools', () => {
  const { actor, ruleset } = fixture();
  const root = new EventTarget();
  const service = {
    types: { ability: '能力' }, defaults: {}, scalingLabels: {},
    resources: () => [{ id: 'water', name: '旧名' }, { id: 'other', name: '未声明' }],
  };
  const form = createActiveCardForm(root, service, actor, { ruleset, definition: true });
  form.selectLayer(true);
  assert.equal(form.get().targeting.mode, 'self');
  assert.equal(form.get().check.kind, 'none');
  assert.match(root.innerHTML, /value="water">潮能/);
  assert.doesNotMatch(root.innerHTML, /未声明|旧名|@bind|value="(?:single|attack|save|strike|blast)"/);
  const ui = structuredClone(tideUi);
  ui.hud.targetModes = [];
  const restricted = fixture(tide.version, 'a', ui);
  const blocked = createActiveCardForm(new EventTarget(), service, actor, { ruleset: restricted.ruleset });
  blocked.selectLayer(true);
  assert.throws(() => blocked.get(), /未声明可制作/);
});

test('destroying one world disposes only its own card dialogs and listeners', () => {
  function context() {
    const handlers = new Map();
    const api = { on(event, fn) {
      handlers.set(fn,event);
      return () => handlers.delete(fn);
    } };
    return { api, handlers, destroy() { handlers.forEach((event,fn) => { if (event === 'app:destroy') fn(); }); } };
  }
  const doc = { body: { append() {} }, createElement() {
    return Object.assign(new EventTarget(), {
      querySelector: () => ({}), setAttribute() {}, showModal() { this.open = true; },
      close() { this.open = false; this.dispatchEvent(new Event('close')); },
      remove() { this.removed = true; },
    });
  } };
  const a = context(), b = context();
  const old = modal(doc, '旧世界', '', '', a.api);
  const live = modal(doc, '新世界', '', '', b.api);
  a.destroy();
  assert.ok(old.removed && !old.open);
  assert.ok(live.open && !live.removed);
  assert.equal(a.handlers.size, 0);
  live.close();
  assert.equal(b.handlers.size, 0);
});
