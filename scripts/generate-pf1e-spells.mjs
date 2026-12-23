// Regenerate from the local extraction. Only explicitly selected source books and
// structured mechanical fields enter the distribution. No book prose or images.
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanBook } from './pf1e-source.mjs';
import { compilePf1eSpell } from '../src/rulesets/pf1e/spells.js';
import { inferSemanticIconKey } from '../src/ui/icon-catalog.js';
const root = fileURLToPath(new URL('../packs/pf1e/',import.meta.url));
const read = async name=>JSON.parse(await readFile(path.join(root,name),'utf8'));
const write = (name,data)=>writeFile(path.join(root,name),JSON.stringify(data,null,2)+'\n');
const starter=await read('spells.json');
const manifest=await read('manifest.json');
const originals=new Map(starter.items.map(item=>[item.id,item]));
if (!process.argv[2]) throw Error('请指定本地提取目录');
const scan=await scanBook(process.argv[2],starter.items);
if (scan.pages.length!==2140) throw Error('缺少原书页面');
const approved = /^Spell (CRB|APG|UM|UC|OA|UI|ACG|ARG|TG)\.html$/;
const exceptions = new Set(['interplanetary-teleport','hellfire-ray','snowball','ironskin','burst-of-adrenaline','burst-of-insight','shield-companion','fey-form-i','fey-form-ii','fey-form-iii','fey-form-iv']);
const groups=new Map();
const entries=new Map();
const names=new Set();
for (const item of scan.spells) {
  const {id,name,englishName,sourceFile,sourceAnchor,spellLevels,school} = item;
  const book = sourceFile.match(approved)?.[1] || (exceptions.has(id.replace(/^pf1e-spell-/,''))?'SUP':null);
  if (!book || !englishName || !school || /[·【】]|https?:|[<>]/.test(name+englishName+school) || !/^[\w.-]*$/.test(sourceAnchor)) continue;
  if (names.has(id)) throw Error('重复 '+id);
  names.add(id);
  const old=originals.get(id);
  const level=old?.cost?.spellLevel ?? old?.spellLevel ?? item.spellLevel;
  const element = school.match(/(?:\[|、|,|或)\s*(火焰?|寒冷|冷|强酸|酸|电击?|音波|力场|光明|黑暗|心灵|精神|死亡|水|土|空气|风)(?=[,、或\] ])/u)?.[1] || '';
  const record = {id,name,englishName,category:'spell',source:book,sourceFile,sourceAnchor,spellLevels,spellLevel:level,school,element};
  if (item.listSources) record.listSources=item.listSources;
  if (item.minClassLevels) record.minClassLevels=item.minClassLevels;
  if (item.levelNotes) record.levelNotes=item.levelNotes;
  if (item.pfsNote) record.pfsNote='协会规则另有限制或待审核，普通团请由 GM 核对。';
  for (const field of ['castingTime','duration','targetText','areaText','effectText','rangeText','saveText','spellResistance']) {
    const value=item[field]?.split(/[。；;]/)[0].trim();
    if (value && value.length<=42 && !/[<>{}·]|译者|原文|https?|PFS/.test(value)) record[field]=value;
  }
  const components=['语言','姿势','材料','器材','法器','神术器材'].filter(c=>item.components?.includes(c));
  if (components.length) record.components=components.join('、');
  if (old) {
    const updated=compilePf1eSpell({...old,...record,name:old.name,aliases:[name]});
    entries.set(id,updated);
  } else {
    record.description=[school,record.castingTime,record.rangeText,record.areaText || record.targetText,
      record.duration,record.saveText && '豁免 '+record.saveText,record.spellResistance && '抗力 '+record.spellResistance].filter(Boolean).join(' · ');
    const extended=compilePf1eSpell(record);
    extended.icon=inferSemanticIconKey(extended);
    if (!groups.has(book)) groups.set(book,[]);
    groups.get(book).push(extended);
  }
}
if (entries.size!==35) throw Error('原有法术未匹配 '+[...originals.keys()].filter(id=>!entries.has(id)));
starter.items=starter.items.map(s=>entries.get(s.id));
await write('spells.json',starter);
manifest.packs=manifest.packs.filter(p=>!p.file.startsWith('spells-extended-'));
for (const [book,items] of [...groups.entries()].sort(([a],[b])=>a.localeCompare(b))) {
  const slug='spells-extended-'+book.toLowerCase();
  const packId='pf1e-'+slug, file=slug+'.json',name='PF1e 法术 · '+book;
  const pack={...starter,packId,name,version:'2.32.0',items};
  if (Buffer.byteLength(JSON.stringify(pack,null,2))>=8*1024*1024) throw Error('分包超限 '+book);
  manifest.packs.push({file,packId,name,category:'spells',count:items.length});
  await write(file,pack);
}
await write('manifest.json',manifest);
console.log('公开规则',names.size,'本地增强',scan.spells.length-names.size,'列表冲突',scan.spellLists.conflicts.length);
