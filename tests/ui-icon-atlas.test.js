import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBindings, buildLegacyKeys, findUiIcon, indexUiIcons, parseAtlas } from '../scripts/index-ui-icons.mjs';
import { standardSkills } from '../src/rulesets/pf1e/careers.js';
import { legacyPfSkills } from './fixtures/legacy-pf1e-skills.js';
import { INFINITE_HORROR_SKILL_PRESETS } from '../src/rulesets/infinite-horror/ui-config.js';

const pf = { rulesetId:'pf1e', category:'skills', id:'heal', name:'医疗' };
const ih = { rulesetId:'infinite-horror', category:'skills', id:'medicine', name:'医学' };
const frame = { width:1024, height:1024 };
function fixture() {
  const cells = {};
  for (let r=1; r<=4; r++) for (let c=1; c<=4; c++) cells[`${r}-${c}`] = null;
  cells['2-1'] = { iconId:'herbs', label:'草药绷带', uses:[pf, {...ih,alternate:true}] };
  cells['3-4'] = { iconId:'kit', label:'急救箱', uses:[ih, {...pf,alternate:true}] };
  return { schemaVersion:1, grid:{rows:4,columns:4}, cells };
}
const read = doc => parseAtlas('skills-01', doc, frame);

test('首张图集按行列排列，技能名和两套规则的声明一致', async () => {
  const index = await indexUiIcons();
  const art = index.icons.filter(i=>i.batch==='skills-01');
  assert.equal(art.length,16);
  assert.equal(art[0].cell,'1-1');
  assert.equal(art.at(-1).cell,'4-4');
  const current = { pf1e:standardSkills,
    'infinite-horror':Object.fromEntries(INFINITE_HORROR_SKILL_PRESETS.map(t=>[t.id,t.name])) };
  for (const icon of art) {
    const {rulesetId, id, name} = icon;
    assert.equal(current[rulesetId][id],name);
    assert.equal(index.resources[`${rulesetId}/skills/${id}`].iconId,icon.iconId);
  }
  assert.equal(index.resources['pf1e/skills/heal'].iconId,art[4].iconId);
  assert.ok(index.resources['infinite-horror/skills/medicine'].alternatives.includes(art[4].iconId));
  assert.notEqual(index.resources['infinite-horror/skills/stealth'].iconId,
    index.resources['pf1e/skills/stealth'].iconId);
});

test('完整技能表的每项都能找到唯一默认图，旧快捷项不额外生成资源', async () => {
  const index = await indexUiIcons();
  const sets = {
    pf1e:standardSkills,
    'infinite-horror':Object.fromEntries(INFINITE_HORROR_SKILL_PRESETS.map(t=>[t.id,t.name])),
  };
  for (const [rulesetId,all] of Object.entries(sets)) {
    const prefix = `${rulesetId}/skills/`;
    const used = new Set();
    for (const [id,name] of Object.entries(all)) {
      const entry = index.resources[prefix+id];
      assert.equal(entry?.name,name);
      const icon = findUiIcon(index,{rulesetId,category:'skills',id});
      assert.ok(icon?.keys.includes(prefix+id),prefix+id);
      assert.ok(!used.has(icon.iconId),`同一规则的不同技能应能区分 ${prefix+id}`);
      used.add(icon.iconId);
      for (const alt of entry.alternatives) {
        assert.notEqual(alt,icon.iconId);
        assert.ok(index.icons.find(t=>t.iconId===alt)?.keys.includes(prefix+id));
      }
    }
    assert.equal(Object.keys(index.resources).filter(key=>key.startsWith(prefix)).length,used.size);
  }
  for (const {id,name} of legacyPfSkills) {
    const canonical = id.replace(/_([a-z])/g,(_,c)=>c.toUpperCase());
    const row = index.resources['pf1e/skills/'+canonical];
    assert.ok(row.name === name || row.aliases?.includes(name),name);
    assert.equal(findUiIcon(index,{...pf,id})?.iconId,row.iconId);
  }
  assert.equal(findUiIcon(index,{...ih,id:'sense_motive'}),null);
  assert.equal(findUiIcon(index,{...pf,category:'spells',id:'sense_motive'}),null);
});

test('跨规则共用图与备选图各自独立，视觉样稿中的技能只取白翼和眼睛', async () => {
  const index = await indexUiIcons();
  const byId = (rule,id)=>findUiIcon(index,{...rule,id});
  assert.equal(byId(pf,'diplomacy'),byId(ih,'persuasion'));
  assert.equal(byId(pf,'knowledgeGeography'),byId(ih,'survival'));
  assert.notEqual(byId(pf,'survival'),byId(ih,'survival'));
  assert.ok(index.resources['pf1e/skills/acrobatics'].alternatives.includes(byId(ih,'athletics').iconId));
  assert.ok(index.resources['infinite-horror/skills/athletics'].alternatives.includes(byId(pf,'acrobatics').iconId));
  assert.deepEqual(index.icons.filter(o=>o.batch==='visual-01' && o.category==='skills').map(o=>[o.cell,o.id]),
    [['1-3','fly'],['2-3','perception']]);
});

test('旧编号只能在同一规则和类别内解析，冲突时拒绝导入', () => {
  const doc = fixture();
  const uses = doc.cells['2-1'].uses;
  uses[0] = {...pf,legacyIds:['aid']};
  uses[1] = {...ih,alternate:true,legacyIds:['aid']};
  const make = () => {
    const art = read(doc);
    return buildLegacyKeys(art,buildBindings(art));
  };
  assert.deepEqual(make(),{'pf1e/skills/aid':'pf1e/skills/heal',
    'infinite-horror/skills/aid':'infinite-horror/skills/medicine'});
  uses.push({...pf,id:'repair',name:'修理',legacyIds:['aid']});
  assert.throws(make,/旧编号冲突/);
  uses[2].legacyIds = ['heal'];
  assert.throws(make,/旧编号冲突/);
  uses[2].legacyIds = ['other/aid'];
  assert.throws(make,/旧编号无效/);
  uses[2].legacyIds = 'fix';
  assert.throws(make,/旧编号须为数组/);
});

test('新规则、法术和专长可以共用一格，不按译名或数组位置覆盖默认值', () => {
  const doc = fixture();
  for (const category of ['skills','spells','features']) {
    doc.cells['2-1'].uses.push({ rulesetId:'demo',category,id:'care',name:'医术' });
  }
  const art = read(doc);
  assert.equal(art.length,2);
  assert.deepEqual(art.map(t=>t.cell),['2-1','3-4']);
  assert.equal(art[0].path,'shared/herbs.webp');
  assert.deepEqual(art[0].sourceRect,[2,258,252,252]);
  const links = buildBindings(art.reverse());
  assert.equal(Object.keys(links).length,5);
  for (const type of ['skills','spells','features']) assert.equal(links[`demo/${type}/care`].iconId,'herbs');
  assert.equal(links['infinite-horror/skills/medicine'].iconId,'kit');
  assert.deepEqual(links['pf1e/skills/heal'].alternatives,['kit']);
});

test('拒绝重复默认、重复图标、无默认的备选、跨目录路径和歧义映射', () => {
  const art = read(fixture());
  const [a,b] = art;
  assert.throws(()=>buildBindings([a,{...b,uses:[pf]}]),/多个默认/);
  assert.throws(()=>buildBindings([a,{...b,iconId:a.iconId}]),/图标编号/);
  assert.throws(()=>buildBindings([a,{...b,path:a.path.toUpperCase()}]),/路径/);
  assert.throws(()=>buildBindings([a]),/缺少默认/);
  assert.throws(()=>buildBindings([{...a,path:'../elsewhere.webp'}]),/路径/);
  assert.throws(()=>buildBindings([{...a,uses:[pf,pf]}]),/重复关联/);
  assert.throws(()=>buildBindings([{...a,uses:[{...pf,id:'a/b'}]}]),/编号/);
  assert.throws(()=>buildBindings([{...a,uses:[{...pf,alternate:'false'}]}]),/布尔值/);
  assert.throws(()=>buildBindings([a,{...b,uses:[{...ih,name:'另一个技能'}]}]),/名称不一致/);
});

test('坐标必须齐全，允许空槽，不允许跨格裁切', () => {
  const missing = fixture();
  delete missing.cells['4-4'];
  assert.throws(()=>read(missing),/16 个坐标/);
  missing.cells['1-5'] = null;
  assert.throws(()=>read(missing),/4-4/);
  const overflow=fixture();
  overflow.grid.side=300;
  assert.throws(()=>read(overflow),/裁切/);
});
