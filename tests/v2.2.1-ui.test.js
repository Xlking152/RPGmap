import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createTokenViewModel } from '../src/render/token-view-model.js';
import { infiniteHorrorRuleset } from '../src/rulesets/infinite-horror/index.js';
import { classifyNewImportedActor } from '../src/entities/sheet-renderer.js';

const [runtimeSource, shellSource, markerSource, liveEntitySource, sheetRendererSource, rendererSource, tokenControllerSource, workbench, chatSource] = await Promise.all([
  readFile(new URL('../src/engine/runtime.js', import.meta.url), 'utf8'),
  readFile(new URL('../src/ui/app-shell-v2.js', import.meta.url), 'utf8'),
  readFile(new URL('../src/marker/system.js', import.meta.url), 'utf8'),
  readFile(new URL('../src/entities/ui-live.js', import.meta.url), 'utf8'),
  readFile(new URL('../src/entities/sheet-renderer.js', import.meta.url), 'utf8'),
  readFile(new URL('../src/render/token-layer.js', import.meta.url), 'utf8'),
  readFile(new URL('../src/entities/token-controller.js', import.meta.url), 'utf8'),
  readFile(new URL('../src/ui/workbench.css', import.meta.url), 'utf8'),
  readFile(new URL('../src/chat/controller.js', import.meta.url), 'utf8'),
]);
const entitySource = `${liveEntitySource}\n${sheetRendererSource}`;

test('v2.2.1 removes the Layers surface, keeps grid rendering on, and reserves four equal sidebar tabs', () => {
  assert.doesNotMatch(runtimeSource, /data-panel="layers"/);
  assert.doesNotMatch(shellSource, /activatePanel\('layers'\)|renderLayers|显示动态网格/);
  assert.doesNotMatch(runtimeSource, /preferences\?\.gridVisible === false/);
  assert.match(shellSource, /tabbar\.append\(current, library\)/);
  assert.match(chatSource, /tabbar\.prepend\(chatTab\)/);
  assert.match(markerSource, /tabbar\.append\(tab\)/);
  assert.match(workbench, /\.sidebar \.tabbar\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(workbench, /\.tabbar:has\(> button\[hidden\]\)\s*\{[^}]*grid-template-columns:\s*none;[^}]*grid-auto-flow:\s*column;[^}]*grid-auto-columns:\s*minmax\(0,\s*1fr\)/);
  assert.doesNotMatch(entitySource, /\[data-panel="markers"\]\s*\{\s*display:\s*none/);
});

test('Token instance configuration uses four responsive groups and dual inherited vision ranges', () => {
  assert.match(tokenControllerSource, /\['basic','基础'\],\['vision','视野'\],\['permissions','权限'\],\['advanced','高级'\]/);
  assert.match(tokenControllerSource, /data-token-vision-precise/);
  assert.match(tokenControllerSource, /data-token-vision-vague/);
  assert.match(tokenControllerSource, /preciseRangeOverrideMeters/);
  assert.match(tokenControllerSource, /vagueRangeOverrideMeters/);
  assert.match(entitySource, /token-config-feedback/);
  assert.match(entitySource, /grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
  assert.match(entitySource, /@media\(max-width:760px\)[\s\S]*token-config-grid\{grid-template-columns:1fr\}/);
});

test('Actor and Marker libraries separate PC templates from independent non-PC instances', () => {
  assert.match(entitySource, /buildCampaignDirectoryModel/);
  assert.match(entitySource, /renderDirectoryPanelHtml/);
  assert.doesNotMatch(entitySource, /buildCompendiumModel/);
  assert.match(shellSource, /openCompendiumBrowser\(api\)/);
  assert.match(entitySource, /data-entity-share checked/);
  assert.match(markerSource, /\['monster', 'npc', 'summon', 'other'\]/);
  assert.match(markerSource, /<h2>怪物<\/h2>/);
  assert.match(markerSource, /<h2>NPC<\/h2>/);
  assert.match(markerSource, /<h2>其他模板<\/h2>/);
  assert.match(markerSource, /data-marker-import-actor-type/);
  assert.doesNotMatch(markerSource, /Actor 型指示物|NPC \/ 怪物/);
  assert.match(markerSource, /data-marker-actor-manage/);
  assert.match(markerSource, /-webkit-line-clamp:2/);
  assert.match(markerSource, /\.marker-template-row \.marker-actions \{ flex-wrap:wrap; \}/);
  assert.match(markerSource, /api\.status\.applyBatch/);
  assert.match(markerSource, /data-marker-instance-row/);
  assert.doesNotMatch(markerSource, /data-marker-instance-health|actor\.runtime\.perform/);
  assert.match(markerSource, /actorLink: false/);
});

test('monster and NPC XLSX entry points classify only newly imported Actors', () => {
  const source = { id: 'new-template', name: 'Imported', type: 'pc', partyId: 'party-default' };
  assert.deepEqual(classifyNewImportedActor(source, 'monster'), {
    ...source, type: 'monster', partyId: null,
  });
  assert.deepEqual(classifyNewImportedActor(source, 'npc'), {
    ...source, type: 'npc', partyId: null,
  });
  assert.equal(source.type, 'pc');
  assert.match(entitySource, /if \(actor\) \{/);
  assert.match(entitySource, /classifyNewImportedActor\(createActorFromImport/);
});

test('GM-only and invisible Token presentation keeps canonical selection while showing both badges', () => {
  const actor = {
    id: 'actor-ui', name: '模板', effects: [],
    ...infiniteHorrorRuleset.actor.createDefault({ name: '模板' }),
  };
  const model = createTokenViewModel({
    token: {
      id: 'token-ui', actorId: actor.id, actorLink: true, placement: 'map', x: 1, y: 2,
      name: '模板1', visibility: { mode: 'gm', userIds: [] }, diameterMeters: 1,
    },
    actor, ruleset: infiniteHorrorRuleset, gmViewer: true, invisible: true,
  });
  assert.equal(model.name, '模板1');
  assert.equal(model.gmOnly, true);
  assert.equal(model.invisible, true);
  assert.match(rendererSource, /GM 专属/);
  assert.match(rendererSource, /隐身/);
  assert.match(rendererSource, /model\.gmOnly \|\| model\.invisible/);
  assert.match(rendererSource, /model\.audienceVisibility === 'vague'/);
});
