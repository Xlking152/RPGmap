import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { readIndex, bookLines, scanSpells, scanBook } from '../scripts/pf1e-source.mjs';
import { changeBook } from '../scripts/pf1e-local.mjs';
import { auditBook } from '../scripts/pf1e-audit.mjs';
import { createCompendiumStore } from '../deployment/local-server/compendium-store.mjs';
const html = '<script>学派</script><p><a name="spell-test"></a><s>测试</s> (Te<span>st</span>)</p>'+
  '<table><tr><td>学派</td><td>塑能系 [火]</td></tr></table><p>环位&nbsp;法师/术士 3，吟游诗人 2</p>'+
  '<p>距离 中距</p><p>豁免 反射；法术抗力 否</p><p>不会自动处理 99d6 伤害。</p>';
test('class lists keep unchained ranks separate, stop at PFS notes, and support abbreviated spell blocks',async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'pf1e-lists-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  await writeFile(path.join(dir,'page_248.html'),'<p>1环法术</p><p>测试(Test)</p><p>PFS不可用法术如下:</p><p>另一项(Another Test)</p>');
  await writeFile(path.join(dir,'toc.hhc'),'<ul><param name="Name" value="召唤师"><ul><param name="Name" value="法术列表"><param name="Local" value="page_248.html"></ul></ul>');
  await writeFile(path.join(dir,'spells.html'),html+'<p>另一项(Another Test)</p><p>环位 召唤师 2</p>');
  const {spells}=await scanBook(dir);
  assert.equal(spells[0].spellLevels.解放召唤师,1);
  assert.equal(spells[1].spellLevels.召唤师,2);
  assert.equal(spells[1].spellLevels.解放召唤师,undefined);
  assert.ok(spells[1].pfsNote);
  const scan=await scanBook(dir);
  const audit=auditBook(scan,{spells,items:[{id:'gear-example',name:'补给'}]});
  assert.equal(audit.summary.byStatus['spell-list'],1);
  assert.equal(audit.summary.byStatus.parsed,1);
  assert.equal(audit.summary.collisions,0);
  assert.equal(audit.summary.application,1);
  assert.equal(audit.summary.missingSource,0);
  assert.equal(auditBook(scan,{spells,other:[spells[0]]}).summary.collisions,1);
});
test('PF1e preserves TOC sections, anchors, separate class rings and PFS hints without generating actions', () => {
  const links=readIndex('<ul><param name="Name" value="书"><ul><param name="Name" value="测试"><param name="Local" value="s%20p.html#spell-test"></ul></ul>');
  assert.deepEqual(links,[{title:'测试',trail:['书'],file:'s p.html',anchor:'spell-test'}]);
  const [item]=scanSpells(bookLines(html),'s p.html','书');
  assert.deepEqual(item.spellLevels,{法师:3,术士:3,吟游诗人:2});
  assert.equal(item.sourceAnchor,'spell-test');
  assert.equal(item.name,'测试');
  assert.equal(item.spellResistance,'否');
  assert.ok(item.pfsNote);
  assert.equal(item.automation,'manual');
  assert.equal(item.effects,undefined);
});
test('PF1e import revisions remain private, searchable and reversible',async t=>{
  const userDir=await mkdtemp(path.join(os.tmpdir(),'pf1e-source-'));
  t.after(()=>rm(userDir,{force:true,recursive:true}));
  await writeFile(path.join(userDir,'sample.html'),html);
  const {spells}=await scanBook(userDir,[{name:'测试',id:'old-name'}]);
  assert.equal(spells[0].id,'old-name');
  const revision=randomUUID();
  const root=path.join(userDir,'.reference',revision);
  const output=path.join(root,'pf1e');
  await mkdir(output,{recursive:true});
  const pack=JSON.parse(await readFile(new URL('../packs/pf1e/spells.json',import.meta.url),'utf8'));
  pack.items=spells;
  pack.packId='local-preview';
  await writeFile(path.join(output,'preview.json'),JSON.stringify(pack));
  await writeFile(path.join(output,'manifest.json'),JSON.stringify({packs:[{file:'preview.json',packId:pack.packId,count:1}]}));
  await writeFile(path.join(root,'preview.json'),JSON.stringify({revision,base:null}));
  const service=createCompendiumStore({userDir,builtinDir:null,authenticate:req=>req.authorized});
  async function count(authorized){
    let records;
    await service.handle({url:'/api/compendiums/search?rulesetId=pf1e&q=test&spellLevel=3',authorized},{},(_res,status,data)=>{
      assert.equal(status,200); records=data.total;
    });
    return records;
  }
  await assert.rejects(changeBook({userDir,op:'apply',revision:'../fake'}));
  assert.equal(await count(true),0);
  await changeBook({userDir,op:'apply',revision});
  assert.equal(await count(true),1);
  assert.equal(await count(false),0);
  await changeBook({userDir,op:'rollback'});
  assert.equal(await count(true),0);
  await assert.rejects(changeBook({userDir,op:'rollback'}));
  await changeBook({userDir,op:'apply',revision});
  const another=async()=>{
    const id=randomUUID(), folder=path.join(userDir,'.reference',id);
    await mkdir(path.join(folder,'pf1e'),{recursive:true});
    await writeFile(path.join(folder,'preview.json'),JSON.stringify({revision:id,base:revision}));
    for (const name of ['preview.json','manifest.json']) {
      await writeFile(path.join(folder,'pf1e',name),await readFile(path.join(output,name)));
    }
    return id;
  };
  const canceled=await another();
  await changeBook({userDir,op:'cancel',revision:canceled});
  await assert.rejects(changeBook({userDir,op:'apply',revision:canceled}));
  const newer=await another();
  const stale=await another();
  assert.deepEqual(await changeBook({userDir,op:'apply',revision:newer}),{current:newer,previous:revision});
  await assert.rejects(changeBook({userDir,op:'apply',revision:stale}),/重新预览/);
  assert.equal(await count(false),0);
  assert.deepEqual(await changeBook({userDir,op:'rollback'}),{current:revision});
  assert.equal(await count(true),1);
  await assert.rejects(changeBook({userDir,op:'rollback'}));
});

test('component labels preserve the M/DF choice and keep uncertain prices out of fixed costs',async()=>{
  const {spellComponents,inheritSpellFields}=await import('../scripts/pf1e-spell-fields.mjs');
  assert.deepEqual(spellComponents('V, S, M/DF'),{components:'语言、姿势、材料、法器',materialOrDivine:true});
  assert.deepEqual(spellComponents('M (1,000 gp), F (50 gp)'),{components:'材料、器材',materialGp:1000,focusGp:50});
  assert.equal(spellComponents('材料（每级 5 gp）').materialGp,'variable');
  assert.equal(spellComponents('材料（10 sp）').materialGp,1);
  const base={id:'b',englishName:"Bear's Endurance",school:'变化',components:'V, S, M',rangeText:'接触',duration:'1分钟/等级',targetText:'一个生物'};
  const variant={id:'v',englishName:"Bears Endurance Mass",rangeText:'近距',areaText:'圆形',duration:'2分钟'};
  inheritSpellFields([variant,base]);
  assert.equal(variant.components,base.components);
  assert.equal(variant.duration,'2分钟');
  assert.equal(variant.targetText,undefined);
});

const referenceDir=process.env.RPGMAP_PF1E_SOURCE;
test('reference import matches the shipped mechanics index and rejects changed ranks', {skip:!referenceDir},async()=>{
  const {referenceSpellRules}=await import('../deployment/local-server/pf1e-reference-spells.mjs');
  const {CompendiumStore}=await import('../deployment/local-server/compendium-store.mjs');
  const builtIn=await new CompendiumStore({includeLocal:false}).pf1eSpellIndex();
  const ids=new Set(builtIn.map(s=>s.id));
  const first=JSON.parse(await readFile(new URL('../packs/pf1e/spells.json',import.meta.url))).items;
  const {spells}=await scanBook(referenceDir,first);
  const entries=spells.map(item=>({category:'spells',id:item.id,item}));
  const extra=referenceSpellRules([{entries}],ids);
  assert.equal(extra.size,604);
  const example=extra.get('pf1e-spell-invoke-deity');
  assert.equal(example.materialGp,1000);
  assert.equal(example.focusGp,2500);
  assert.doesNotMatch(example.components,/\d/);
  assert.equal(example.description,undefined);
  entries.find(e=>!ids.has(e.id)).item.spellLevel=-1;
  assert.equal(referenceSpellRules([{entries}],ids).size,0);
});

test('dual spell titles keep the part preceding the anchor',()=>{
  const [item]=scanSpells(bookLines('<p>目盲/<a name="spell-blindness-deafness"></a>耳聋术 (Blindness/Deafness)</p>'+
    '<p>学派 死灵系</p><p>环位 法师 2</p>'),'test.html','fixture');
  assert.equal(item.name,'目盲/耳聋术');
  assert.equal(item.id,'pf1e-spell-blindness-deafness');
});
