import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  EXCHANGE_SCHEMA_VERSION,
  exportActorCardJson,
  parseActorCardJson,
  exportCompendiumPackJson,
  parseCompendiumPackJson,
  detectExchangeEnvelopeKind,
} from '../src/content/exchange-format.js';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';
import { infiniteHorrorRuleset } from '../src/rulesets/infinite-horror/index.js';
import { parsePf1eDnnActorSheets } from '../src/rulesets/pf1e/importers/xlsx.js';
import {
  decodeHtmlBuffer,
  parseChmSpellHtml,
  parseChmFeatHtml,
  parseChmMonsterHtml,
  buildChmCompendiumPacks,
} from '../scripts/import-pf1e-chm.mjs';
import { releaseMapFor } from '../scripts/release-map.mjs';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

function makeMockSheet(name, entries) {
  return { name, cells: new Map(Object.entries(entries)), images: [] };
}

test('Phase D Module 1: actor-card JSON export, parse, and cross-ruleset guard', () => {
  const actor = pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-human-fighter-1');
  const envelope = exportActorCardJson(actor, 'pf1e');

  assert.equal(envelope.schemaVersion, EXCHANGE_SCHEMA_VERSION);
  assert.equal(envelope.kind, 'actor-card');
  assert.equal(envelope.rulesetId, 'pf1e');
  assert.equal(envelope.actor.name, actor.name);
  assert.equal(envelope.actor.type, 'pc');
  assert.equal(envelope.actor.system.attributes.str, 16);
  assert.equal(detectExchangeEnvelopeKind(JSON.stringify(envelope)), 'actor-card');

  const parsedOk = parseActorCardJson(JSON.stringify(envelope), 'pf1e');
  assert.equal(parsedOk.ok, true);
  assert.equal(parsedOk.rulesetId, 'pf1e');
  assert.equal(parsedOk.actor.name, actor.name);
  assert.equal(parsedOk.actor.system.attributes.str, 16);

  // Cross-ruleset guard
  const mismatch = parseActorCardJson(envelope, 'infinite-horror');
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.code, 'ruleset_mismatch');
  assert.match(mismatch.error, /infinite-horror/);
  assert.match(mismatch.error, /pf1e/);

  // Wrong schemaVersion guard
  const badVer = parseActorCardJson({ ...envelope, schemaVersion: 99 }, 'pf1e');
  assert.equal(badVer.ok, false);
  assert.equal(badVer.code, 'unsupported_schema_version');
});

test('Phase D Module 1: compendium-pack JSON export, parse, mixed bucketing, and starter packs validation', async () => {
  const mixedPack = exportCompendiumPackJson({
    rulesetId: 'pf1e',
    category: 'mixed',
    packId: 'test-mixed',
    name: '测试混合合集',
    version: '1.0.0',
    items: [
      { id: 'pc-1', name: '测试战士', type: 'pc', system: { attributes: { str: 16 } } },
      { id: 'mon-1', name: '地精', type: 'monster', system: { attributes: { dex: 14 } } },
      { id: 'sp-1', name: '火球术', category: 'spell', cost: { type: 'spellSlot', spellLevel: 3 } },
      { id: 'itm-1', name: '治疗药水', usable: true, quantity: 2, weight: 0.1 },
      { id: 'ft-1', name: '精通先攻', featureType: 'feat', modifiers: [{ target: 'combat.initiative', value: 4 }] },
    ],
  });

  const parsed = parseCompendiumPackJson(JSON.stringify(mixedPack), 'pf1e');
  assert.equal(parsed.ok, true);
  assert.equal(parsed.category, 'mixed');
  assert.equal(parsed.buckets.actors.length, 1);
  assert.equal(parsed.buckets.monsters.length, 1);
  assert.equal(parsed.buckets.spells.length, 1);
  assert.equal(parsed.buckets.items.length, 1);
  assert.equal(parsed.buckets.features.length, 1);

  const wrongRuleset = parseCompendiumPackJson(mixedPack, 'coc7e');
  assert.equal(wrongRuleset.ok, false);
  assert.equal(wrongRuleset.code, 'ruleset_mismatch');

  // Verify generated standard packs under packs/pf1e and packs/infinite-horror
  for (const [rulesetId, files] of [
    ['pf1e', ['actors.json', 'monsters.json', 'actions.json', 'spells.json', 'items.json', 'features.json', 'classes.json', 'archetypes.json',
      'classes-extended.json', 'classes-prestige.json', 'classes-mythic.json', 'archetypes-extended.json',
      'features-extra.json', 'actions-extra.json', 'items-extra.json',
      'monsters-extended.json',
      ...['acg','apg','arg','crb','oa','sup','tg','uc','ui','um'].map(book=>'spells-extended-'+book+'.json')]],
    ['infinite-horror', ['actors.json', 'monsters.json', 'actions.json', 'items.json', 'features.json']],
  ]) {
    const manifestRaw = await readFile(path.join(repoRoot, 'packs', rulesetId, 'manifest.json'), 'utf8');
    const manifest = JSON.parse(manifestRaw);
    assert.equal(manifest.rulesetId, rulesetId);
    assert.deepEqual(manifest.packs.map(p=>p.file).sort(),[...files].sort());
    for (const file of files) {
      const raw = await readFile(path.join(repoRoot, 'packs', rulesetId, file), 'utf8');
      const res = parseCompendiumPackJson(raw, rulesetId);
      assert.equal(res.ok, true, `${rulesetId}/${file} should be valid compendium-pack`);
      assert.ok(res.items.length > 0, `${rulesetId}/${file} should contain items`);
      assert.equal(manifest.packs.find(p=>p.file===file).count,res.items.length);
      assert.ok(Buffer.byteLength(raw)<=8*1024*1024);
    }
  }
});

test('Phase D Module 2: PF1e DNN Excel importer parses 5 core sheets and integrates into pf1eRuleset.importers', () => {
  assert.equal(typeof pf1eRuleset.importers?.xlsx?.importFile, 'function');
  assert.equal(typeof pf1eRuleset.importers?.xlsx?.parse, 'function');
  assert.equal(typeof infiniteHorrorRuleset.importers?.xlsx?.importFile, 'function');

  const character = makeMockSheet('人物', {
    A1: '角色名', B1: '艾莉娅',
    A2: '玩家名', B2: '测试玩家',
    A3: '种族', B3: '精灵',
    A4: '阵营', B4: '混乱善良',
    A5: '性别', B5: '女',
    A6: '年龄', B6: '125',
    A7: '信仰', B7: '黛丝娜',
    A8: '外貌描述', B8: '银发碧眼，身披星纹斗篷',
    A9: '背景故事', B9: '来自凯奥宁的游历法师',
  });

  const mainStats = makeMockSheet('主状态', {
    A1: '职业', B1: '变体', C1: '等级', D1: '生命骰',
    A2: '法师', B2: '塑能系', C2: 5, D2: 'd6',
    A3: '战士', B3: '', C3: 1, D3: 'd10',
    A5: '力量', B5: 10,
    A6: '敏捷', B6: 16,
    A7: '体质', B7: 14,
    A8: '智力', B8: 18,
    A9: '感知', B9: 12,
    A10: '魅力', B10: 10,
    D5: '强韧基础', E5: 3,
    D6: '反射基础', E6: 1,
    D7: '意志基础', E7: 4,
    D8: 'HP最大值', E8: 38,
    D9: '临时生命', E9: 5,
    D10: '瘀伤', E10: 2,
    G5: '速度', H5: '30尺',
    G6: 'DR', H6: '5/寒铁',
    G7: '护甲加值', H7: 4,
    G8: 'BAB', H8: 3,
  });

  const features = makeMockSheet('特性', {
    A1: '语言', B1: '通用语、精灵语、龙语',
    A3: '背景特性', B3: '效果',
    A4: '反应敏锐', B4: '先攻检定 +2',
    A6: '职业特性', B6: 'LV', C6: '效果',
    A7: '奥术联结', B7: 1, C7: '每日额外施放1个已知法术',
    A9: '专长', B9: '效果',
    A10: '精通先攻', B10: '先攻检定获得 +4 加值',
  });

  const items = makeMockSheet('物品', {
    A1: '武器', B1: '分类', C1: '近战/远程', D1: '伤害', E1: '伤害类型', F1: '射程', G1: '重击', H1: '重量', I1: '特性',
    A2: '长剑', B2: '军用', C2: '近战', D2: '1d8', E2: '挥砍', F2: '', G2: '19-20/×2', H2: 4, I2: '精制品',
    A3: '长弓', B3: '军用', C3: '远程', D3: '1d8', E3: '穿刺', F3: '100尺', G3: '×3', H3: 3, I3: '',
    A6: '物品', B6: '数量', C6: '重量', D6: '备注',
    A7: '治疗轻伤药水', B7: 3, C7: 0.1, D7: '恢复 1d8+1 HP',
    A8: '法术书', B8: 1, C8: 3, D8: '记录已知奥术',
  });

  const spells = makeMockSheet('法术', {
    A1: '施法者等级', B1: 5,
    A2: '0环', B2: 4,
    A3: '1环', B3: 4,
    A4: '2环', B4: 3,
    A5: '3环', B5: 2,
    A7: '法术名', B7: '环阶', C7: '学派', D7: '描述',
    A8: '法师护甲', B8: 1, C8: '咒法系', D8: '+4 护甲 AC',
    A9: '火球术', B9: 3, C9: '塑能系', D9: '20尺半径 5d6 火焰伤害',
  });

  const imported = parsePf1eDnnActorSheets({ character, mainStats, features, items, spells, fileName: '艾莉娅.xlsx' });
  const actor = pf1eRuleset.actor.createFromImport(imported);

  assert.equal(actor.name, '艾莉娅');
  assert.equal(actor.system.identity.race, '精灵');
  assert.equal(actor.system.identity.level, 6);
  assert.equal(actor.system.classes.length, 2);
  assert.equal(actor.system.attributes.int, 18);
  assert.equal(actor.system.attributes.dex, 16);
  assert.equal(actor.system.saves.baseFort, 3);
  assert.equal(actor.system.saves.baseWill, 4);
  assert.equal(actor.system.health.max, 38);
  assert.equal(actor.system.runtime.health.temp, 5);
  assert.equal(actor.system.runtime.health.nonlethal, 2);
  assert.equal(actor.system.combat.bab, 3);
  assert.equal(actor.system.combat.speedFeet, 30);

  // Features (language + trait + class feature + feat)
  assert.ok(actor.system.features.some(f => f.name.includes('通用语') && f.category === 'background'));
  assert.ok(actor.system.features.some(f => f.name === '奥术联结' && f.category === 'classFeature'));
  assert.ok(actor.system.features.some(f => f.name === '精通先攻' && f.category === 'feat'));

  // Weapons converted to actions + inventory items
  const sword = actor.system.actions.find(a => a.name === '长剑');
  assert.ok(sword, '长剑应自动转为攻击动作');
  assert.equal(sword.check.critThreatMin, 19);
  assert.equal(sword.check.critMultiplier, 2);
  const bow = actor.system.actions.find(a => a.name === '长弓');
  assert.ok(bow, '长弓应自动转为远程动作');
  assert.equal(bow.check.bonusFormula, '@combat.rangedAttack');
  assert.ok(actor.system.inventory.some(i => i.name === '治疗轻伤药水' && i.quantity === 3 && i.usable === true));

  // 0-9 level spell slots & spell actions
  assert.equal(actor.system.spellcasting.casterLevel, 5);
  assert.equal(actor.system.spellcasting.spellSlots['0'].max, 4);
  assert.equal(actor.system.spellcasting.spellSlots['3'].max, 2);
  assert.equal(actor.system.spellcasting.spellSlots['9'].max, 0);
  const fireball = actor.system.actions.find(a => a.name === '火球术');
  assert.ok(fireball, '火球术应导入为法术动作');
  assert.equal(fireball.cost.type, 'spellSlot');
  assert.equal(fireball.cost.spellLevel, 3);
});

test('Phase D Module 3: CHM HTML parser extracts spells, feats, and monsters into standard compendium-pack JSON', () => {
  const spellHtml = `<html><head><meta charset="utf-8"><title>火球术</title></head><body>
    <h1>火球术</h1>
    <p>学派：塑能系（火）</p>
    <p>环位：法师/术士 3</p>
    <p>施法时间：1 标准动作</p>
    <p>距离：远距（400尺）</p>
    <p>范围：20尺半径爆发</p>
    <p>豁免：反射减半</p>
    <p>法术抗力：可</p>
    <p>向目标点发射一颗炽热火球，造成 6d6 点火焰伤害。</p>
  </body></html>`;

  const featHtml = `<html><head><meta charset="utf-8"><title>精通先攻（战斗）</title></head><body>
    <h1>精通先攻（战斗）</h1>
    <p>先决条件：无</p>
    <p>专长效果：你的先攻检定获得 +4 加值。</p>
  </body></html>`;

  const monsterHtml = `<html><head><meta charset="utf-8"><title>地精 CR 1/3</title></head><body>
    <h1>地精 CR 1/3</h1>
    <p>小型类人生物</p>
    <p>先攻 +6；感官：黑暗视觉 60尺，察觉 -1</p>
    <p>AC 16，接触 13，措手不及 14</p>
    <p>HP 6 (1d10+1)</p>
    <p>强韧 +3，反射 +2，意志 -1</p>
    <p>速度 30尺</p>
    <p>近战：短剑 +2 (1d4/19-20)</p>
    <p>力量 11，敏捷 15，体质 12，智力 10，感知 9，魅力 6</p>
  </body></html>`;

  const spell = parseChmSpellHtml(spellHtml, { filePath: 'spells/fireball.htm' });
  assert.equal(spell.name, '火球术');
  assert.equal(spell.spellLevel, 3);
  assert.equal(spell.cost.type, 'spellSlot');
  assert.equal(spell.cost.spellLevel, 3);
  assert.equal(spell.check.kind, 'save');
  assert.equal(spell.check.saveAbility, 'ref');
  assert.equal(spell.check.saveOutcome, 'half');
  assert.equal(spell.targeting.mode, 'circle');
  assert.equal(spell.effects.damage[0].formula, '6d6');

  const feat = parseChmFeatHtml(featHtml, { filePath: 'feats/improved-init.htm' });
  assert.equal(feat.name, '精通先攻');
  assert.equal(feat.category, 'feat');
  assert.equal(feat.featType, '战斗');
  assert.equal(feat.modifiers.length, 1);
  assert.equal(feat.modifiers[0].target, 'combat.initiative');
  assert.equal(feat.modifiers[0].value, 4);

  const monster = parseChmMonsterHtml(monsterHtml, { filePath: 'monsters/goblin.htm' });
  assert.equal(monster.name, '地精');
  assert.equal(monster.type, 'monster');
  assert.equal(monster.system.identity.cr, '1/3');
  assert.equal(monster.system.identity.size, 'small');
  assert.equal(monster.system.health.max, 6);
  assert.equal(monster.system.attributes.dex, 15);
  assert.equal(monster.system.senses.darkvisionFeet, 60);
  assert.equal(monster.system.actions.length, 1);

  // Verify UTF-8 decode helper
  assert.equal(decodeHtmlBuffer(Buffer.from(spellHtml, 'utf8')).includes('火球术'), true);

  // Verify buildChmCompendiumPacks produces valid compendium-pack envelopes
  const { spellsPack, featsPack, traitsPack, actionsPack, itemsPack, monstersPack, manifest } = buildChmCompendiumPacks({
    spells: [spell],
    feats: [feat],
    monsters: [monster],
    sourcePath: 'Pathfinder.v2.32.0.SC.LCID0804.chm',
  });
  assert.equal(parseCompendiumPackJson(spellsPack, 'pf1e').ok, true);
  assert.equal(parseCompendiumPackJson(featsPack, 'pf1e').ok, true);
  assert.equal(parseCompendiumPackJson(traitsPack, 'pf1e').ok, true);
  assert.equal(parseCompendiumPackJson(actionsPack, 'pf1e').ok, true);
  assert.equal(parseCompendiumPackJson(itemsPack, 'pf1e').ok, true);
  assert.equal(parseCompendiumPackJson(monstersPack, 'pf1e').ok, true);
  assert.equal(manifest.counts.spells, 1);
  assert.equal(manifest.counts.feats, 1);
  assert.equal(manifest.counts.monsters, 1);
});

test('Phase D Module 4: app version alignment and release-map registration', async () => {
  const pkg = JSON.parse(await readFile(path.join(repoRoot, 'package.json'), 'utf8'));
  const lock = JSON.parse(await readFile(path.join(repoRoot, 'package-lock.json'), 'utf8'));
  const html = await readFile(path.join(repoRoot, 'index.html'), 'utf8');
  const changelog = await readFile(path.join(repoRoot, 'CHANGELOG.md'), 'utf8');
  const guide = await readFile(path.join(repoRoot, '文档/操作指南.md'), 'utf8');
  const escapedVersion = pkg.version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  assert.match(pkg.version, /^\d+\.\d+\.\d+(?:-rc\.[1-9]\d*)?$/);
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.match(html, new RegExp(`content="${escapedVersion}"`));
  assert.match(html, new RegExp(`RPGmap ${escapedVersion}`));
  assert.equal(changelog.match(/^## v[^\r\n]+/m)?.[0], `## v${pkg.version}`);
  assert.match(guide, new RegExp(`^# RPGmap v${escapedVersion} 使用说明$`, 'm'));
  assert.ok(guide.includes(`RPGmap-Setup-${pkg.version}.exe`));
  assert.match(changelog, /^## v3\.4\.0$/m);
  assert.equal(releaseMapFor('3.4.0').version, '1.1.5');
  assert.equal(releaseMapFor('4.5.0').version, '1.3.0');
  assert.equal(releaseMapFor(pkg.version).id, 'm7-layout-capital');
  assert.equal(releaseMapFor(pkg.version).version, '0.4.0');
});
