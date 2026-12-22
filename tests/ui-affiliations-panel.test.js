import test from 'node:test';
import assert from 'node:assert/strict';
import { createAffiliationsPanelController } from '../src/ui/affiliations-panel.js';
import { worldOperationsToDocumentWrites, documentWritesToWorldOperations } from '../src/documents/protocol.js';

// Node's FormData doesn't take an HTMLFormElement. Supply the fields at that
// boundary and drive the actual panel listeners, including owner selection.
function panelSubmitter(t, role) {
  const Fields = globalThis.FormData;
  t.mock.method(globalThis, 'FormData', function (form) { return form.fields; });
  return (kind, values) => {
    const button = Object.assign(new EventTarget(), { dataset: { affOpen: kind } });
    const form = Object.assign(new EventTarget(), { fields: new Fields() });
    for (const [key, value] of Object.entries(values)) form.fields.set(key, value);
    const panel = Object.assign(new EventTarget(), {
      dataset: {}, setAttribute() {},
      querySelectorAll: selector => selector === '[data-aff-open]' ? [button] : [],
      querySelector(selector) {
        return selector === `[data-aff-form="${kind}"]` && this.innerHTML.includes(selector.slice(1, -1)) ? form : null;
      },
    });
    const owner = { id: 'pc', actorId: 'hero', placement: 'map' };
    const scene = { id: 's', tokens: [{ id: 'npc', actorId: 'monster', placement: 'map' }, owner] };
    let submitted;
    const controller = createAffiliationsPanelController({
      map: { getContainer: () => ({ ownerDocument: { createElement: () => panel, body: { append() {} } } }) },
      multiplayer: {
        getConnectionState: () => ({ connected: true, session: { role, userId: role } }),
        canControlToken: id => id === owner.id,
      },
      selection: { getPrimaryTokenId: () => role === 'gm' ? owner.id : 'npc' },
      world: {
        get: () => ({ activeSceneId: scene.id, scenes: [scene] }),
        performOperations: operations => { submitted = operations; },
      },
    });
    controller.setOpen(true);
    button.dispatchEvent(new Event('click'));
    form.dispatchEvent(new Event('submit'));
    controller.setOpen(false);
    assert.equal(submitted?.length, 1);
    // Run the client validator before any serialization can drop undefined.
    const writes = worldOperationsToDocumentWrites(submitted);
    assert.deepEqual(documentWritesToWorldOperations(writes), submitted);
    const [{ type, payload }] = submitted;
    assert.equal(type, 'token.affiliation.spawn');
    assert.equal(payload.sceneId, scene.id);
    assert.equal(payload.ownerTokenId, owner.id);
    assert.match(payload.tokenId, /^tok-aff-/);
    return payload;
  };
}

for (const role of ['player', 'gm']) {
  test(`${role} panel submits default and zero-bright light without vision fields`, t => {
    const submit = panelSubmitter(t, role);
    for (const brightCells of [4, 0]) {
      const data = submit('light', { name: '火焰光球', brightCells, dimCells: 8, color: '#ffcf7a' });
      assert.equal(data.name, '火焰光球');
      assert.equal(data.affiliationType, 'light_construct');
      assert.equal(data.followOnTransition, false);
      assert.deepEqual(data.lightSource, { preset: 'custom', brightCells, dimCells: 8, color: '#ffcf7a', active: true });
      assert.ok(!Object.hasOwn(data, 'baseVision') && !Object.hasOwn(data, 'mode'));
    }
  });

  test(`${role} panel submits summons with optional vision, sharing and following`, t => {
    const submit = panelSubmitter(t, role);
    for (const affiliationType of ['summon', 'companion', 'follower']) {
      for (const mode of ['add', 'replace', 'off']) for (const follow of [true, false]) {
        const data = submit('summon', {
          name: '猫头鹰', affiliationType, darkvisionCells: 12, truesightCells: 0,
          ...(mode !== 'off' ? { shareVision: 'on' } : {}), shareMode: mode === 'add' ? 'add' : 'replace',
          ...(follow ? { followOnTransition: 'on' } : {}),
        });
        assert.equal(data.name, '猫头鹰');
        assert.equal(data.affiliationType, affiliationType);
        assert.equal(data.followOnTransition, follow);
        assert.ok(!Object.hasOwn(data, 'lightSource'));
        if (mode === 'off') assert.ok(!Object.hasOwn(data, 'mode'));
        else assert.equal(data.mode, mode);
        assert.deepEqual(data.baseVision, { darkvisionCells: 12, truesightCells: 0 });
      }
    }
    const empty = submit('summon', { name: '伙伴', affiliationType: 'companion', darkvisionCells: '', truesightCells: '' });
    assert.ok(!Object.hasOwn(empty, 'baseVision'));
    assert.equal(empty.followOnTransition, false);
    const custom = submit('summon', { darkvisionCells: 0, truesightCells: 4, lowLight: 'on' });
    assert.deepEqual(custom.baseVision, { darkvisionCells: 0, truesightCells: 4, lowLight: true });
    assert.throws(() => worldOperationsToDocumentWrites([{
      type: 'token.affiliation.spawn', payload: { ...custom, mode: undefined },
    }]), /bounded safe JSON/);
  });
}
