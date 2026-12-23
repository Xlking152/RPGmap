#!/usr/bin/env node
// Validate or stage RPGmap compendiums without writing to a world or loading code from the input.
import { parseArgs } from 'node:util';
import { readFileSync, writeFileSync, mkdirSync, lstatSync, readdirSync, mkdtempSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const help = [
  'node packs.mjs build INPUT.json --repo RPGmap --ruleset ID --out NEW_DIR [--inventory FILE] [--strict] [--max-bytes N]',
  'node packs.mjs audit PACK_OR_MANIFEST.json --repo RPGmap --ruleset ID [--inventory FILE] [--strict]',
  'build input: { rulesetId, packId, name, version, categories: { features: [{id,name,sourceFile}] } }',
  'Append --roundtrip to test import, reload, search and ruleset isolation in a fresh temporary directory.',
  'Use only a trusted checkout for --repo. Supply data files separately.',
].join('\n');
const fail = msg => { throw new Error(msg); };
const check = (ok,msg) => { if (!ok) fail(msg); };
const obj = x => x && typeof x === 'object' && !Array.isArray(x);
const label = x => typeof x === 'string' && x.trim() === x && x.length > 0 && !/[\0-\x1f]/.test(x);
const segment = x => label(x) && /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(x) && !/\.$/.test(x)
  && !/^(?:con|aux|nul|prn|(?:lpt|com)\d)(?:\.|$)/i.test(x);
const readJSON = file => JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const pretty = value => JSON.stringify(value,null,2)+'\n';
const pathKey = s => s.replaceAll('\\','/').normalize('NFC');
const sortedJSON = row => Object.fromEntries(Object.entries(row).sort(([a],[b])=>a.localeCompare(b)));
const increment = (map,key) => map.set(key,(map.get(key) || 0)+1);

async function run() {
  const string = {type:'string'}, bool = {type:'boolean'};
  const { values:o, positionals:args } = parseArgs({allowPositionals:true, options:{
    repo:string, ruleset:string, out:string, inventory:string, strict:bool, roundtrip:bool, 'max-bytes':string, help:bool
  }});
  if (o.help) return console.log(help);
  const [mode,input] = args, rule = o.ruleset;
  check(args.length===2 && ['build','audit'].includes(mode) && segment(rule) && o.repo,help);
  check(mode==='build' ? o.out : !o.out && !o['max-bytes'],help);
  const load = file => import(pathToFileURL(path.resolve(o.repo,file)).href);
  const {parseCompendiumPackJson:parse,exportCompendiumPackJson:wrap,COMPENDIUM_PACK_CATEGORIES:categories,
    EXCHANGE_SCHEMA_VERSION:schemaVersion} = await load('src/content/exchange-format.js');
  const {MAX_COMPENDIUM_PACK_BYTES:serverLimit,CompendiumStore} = await load('deployment/local-server/compendium-store.mjs');
  const {listBuiltInRulesets} = await load('src/ruleset/metadata.js');
  const builtInRuleset=listBuiltInRulesets().some(r=>r.id===rule);
  check(typeof parse==='function' && typeof wrap==='function' && Number.isSafeInteger(serverLimit),
    'RPGmap exchange API unavailable. Check the trusted --repo checkout.');
  const limit = Number(o['max-bytes'] ?? serverLimit);
  check(Number.isSafeInteger(limit) && limit>0 && limit<=serverLimit,'Invalid --max-bytes (server limit '+serverLimit+')');
  const inv = o.inventory ? readJSON(o.inventory) : null;
  if (o.inventory) check(inv?.schema==='rpgmap-source-inventory/v1' && Array.isArray(inv.files),'Wrong inventory format');
  const sources = inv && new Map(inv.files.map(f=>[pathKey(f.path),f.sha256]));
  const data = readJSON(input);
  check(data?.rulesetId===rule,'Input rulesetId does not match --ruleset');
  const seen=new Map(), packIDs=new Set(), classes=new Set(), bases=[], spellKeys=new Set(), progressions=[];
  const stats=new Map(), issues=new Map(), examples=[], files=[], records=[], trial=[];
  const note = (kind,where) => {
    increment(issues,kind);
    if (examples.length<20) examples.push({kind,where});
  };
  function inspect(item,category,where) {
    check(obj(item) && label(item.id) && label(item.name),where+' needs a stable id and name');
    const id = item.id.normalize('NFC');
    check(!seen.has(id),'Duplicate item id '+id+' at '+seen.get(id)+' and '+where);
    seen.set(id,where);
    for(const r of [item,item.actor,item.system,item.actor?.system]) {
      check(!obj(r) || !Object.hasOwn(r,'rulesetId') || r.rulesetId===rule,where+' has a foreign rulesetId');
    }
    const ref=item.sourceFile;
    if (!label(ref)) note('noSourceFile',id);
    else {
      const key=pathKey(ref);
      check(!key.startsWith('/') && !key.includes(':') && !key.split('/').some(x=>!x || x==='..' || x==='.'),id+' needs a relative sourceFile');
      if (sources && !sources.has(key)) note('unknownSource',id);
      if (sources && item.sourceSha256 && sources.get(key)!==item.sourceSha256) note('sourceChanged',id);
    }
    if(category==='classes') {
      classes.add(item.id);
      if (item.spellSlotsByLevel || item.spellListKey) progressions.push(item);
    }
    if(category==='archetypes') bases.push(item);
    if(category==='spells' && item.spellLevels!==undefined) {
      check(obj(item.spellLevels),id+' has invalid spellLevels');
      for (const [key,n] of Object.entries(item.spellLevels)) {
        check(label(key) && Number.isSafeInteger(n) && n>=0,id+' has invalid spell rank for '+key);
        if(n>9) note('outsideRankFilter',id);
        spellKeys.add(key);
      }
    }
    if(category==='spells' && (!obj(item.spellLevels) || !Object.keys(item.spellLevels).length)) note('noClassRanks',id);
    increment(stats,category);
  }
  function verify(bytes,file,entry) {
    check(bytes.length<=limit,file+' exceeds byte limit');
    const raw = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));
    check(raw?.schemaVersion===schemaVersion && segment(raw.packId) && label(raw.name),file+' invalid schema, packId or name');
    const parsed = parse(raw,rule);
    check(parsed.ok,file+' '+(parsed.error||'parser rejected pack'));
    const p=parsed.pack;
    check(p.packId.toLowerCase()!=='manifest',file+' uses the reserved packId manifest');
    check(Buffer.byteLength(pretty(p))<=limit,file+' exceeds byte limit after server serialization');
    check(!packIDs.has(p.packId.toLowerCase()),'Duplicate packId '+p.packId);
    packIDs.add(p.packId.toLowerCase());
    check(p.items.length>0,file+' has no items');
    if (entry) {
      for (const k of ['packId','category','name']) check(entry[k]===p[k],file+' manifest '+k+' mismatch');
      check(entry.count===p.items.length,file+' manifest count mismatch');
      if (entry.sha256) check(entry.sha256===sha(bytes),file+' manifest SHA-256 mismatch');
    }
    let total=0;
    for(const [category,list] of Object.entries(parsed.buckets)) {
      for(const row of list) inspect(row,category,file+' #'+(++total));
    }
    check(total===p.items.length,file+' has entries silently dropped by the parser');
    if (o.roundtrip) trial.push(bytes);
    records.push({file,packId:p.packId,category:p.category,name:p.name,count:total,sha256:sha(bytes)});
  }
  if (mode==='build') {
    check(segment(data.packId) && label(data.name) && label(data.version) && obj(data.categories),'Invalid build header or categories');
    const generatedAt=data.generatedAt ?? new Date().toISOString();
    check(label(generatedAt) && Number.isFinite(Date.parse(generatedAt)),'Invalid generatedAt');
    for(const [category,list] of Object.entries(sortedJSON(data.categories))) {
      check(categories.includes(category) && category!=='mixed' && Array.isArray(list) && list.length,'Invalid or empty category '+category);
      let start=0, index=0;
      while(start<list.length) {
        const part=String(++index).padStart(3,'0'), packId=data.packId+'-'+category+'-'+part;
        check(segment(packId),'Shorten packId prefix: '+packId);
        const p=wrap({rulesetId:rule,category,packId,name:data.name+' · '+category+' '+part,
          items:[],version:data.version,exportedAt:generatedAt});
        // Cost of replacing [] with the indented item lines in server JSON.
        let size=Buffer.byteLength(pretty(p))+4;
        while(start<list.length) {
          const s=JSON.stringify(list[start],null,2);
          const add=Buffer.byteLength(s)+4*s.split('\n').length+(p.items.length?2:0);
          if(size+add>limit) break;
          size+=add;
          p.items.push(list[start++]);
        }
        check(p.items.length,category+' #'+(start+1)+' exceeds the single-pack limit');
        const bytes=Buffer.from(pretty(p)), file=packId+'.json';
        verify(bytes,file);
        files.push([file,bytes]);
      }
    }
    files.push(['manifest.json',pretty({schemaVersion,rulesetId:rule,version:data.version,generatedAt,packs:records})]);
  } else if (Array.isArray(data.packs)) {
    check(data.schemaVersion===schemaVersion,'Unsupported manifest schema');
    const dir=path.dirname(input), names=new Set();
    for(const entry of data.packs) {
      const file=entry.file;
      check(label(file) && /^[a-z0-9][a-z0-9._-]*\.json$/i.test(file) && !names.has(file.toLowerCase()),'Unsafe or duplicate manifest file '+file);
      names.add(file.toLowerCase());
      const src=path.join(dir,file);
      const stat=lstatSync(src);
      check(stat.isFile() && !stat.isSymbolicLink() && stat.size<=limit,'Unsafe or oversized pack '+file);
      verify(readFileSync(src),file,entry);
    }
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.json') || name===path.basename(input) || names.has(name.toLowerCase())) continue;
      if(name!=='source-audit.json') note('unlistedJSON',name);
    }
  } else verify(readFileSync(input),path.basename(input));
  check(records.length,'No packs');
  for (const item of bases) if (!classes.has(item.baseClassId)) note('unresolvedBaseClass',item.id);
  for (const item of progressions) if (![item.name,item.spellListKey].some(k=>spellKeys.has(k))) note('unresolvedSpellList',item.id);
  if (o.roundtrip) {
    const base=realpathSync(tmpdir());
    const userDir=mkdtempSync(path.join(base,'rpgmap-trial-'));
    const open=()=>new CompendiumStore({userDir,builtinDir:null,includeLocal:false});
    try {
      const writer=open();
      const other=rule==='demo-alt'?'demo-check':'demo-alt';
      for (const bytes of trial) {
        const result=await writer.importPack(bytes,{expectedRulesetId:rule});
        check(result.ok,'Server import failed');
      }
      const reader=open();
      const found=new Set();
      for(let offset=0;offset<seen.size;offset+=200) {
        const page=await reader.search({rulesetId:rule,limit:200,offset});
        check(page.total===seen.size,'Server search count changed after reload');
        for(const row of page.items) found.add(row.id.normalize('NFC'));
      }
      check(found.size===seen.size && [...seen.keys()].every(k=>found.has(k)),'Server changed ids');
      check((await reader.search({rulesetId:other})).total===0,'Cross-ruleset search leak');
    } finally {
      const resolved=realpathSync(userDir);
      check(path.dirname(resolved)===base && path.basename(resolved).startsWith('rpgmap-trial-'),'Unexpected trial path');
      rmSync(resolved,{recursive:true,force:true,maxRetries:3});
    }
  }
  console.log(JSON.stringify({mode,rulesetId:rule,builtInRuleset,roundtrip:o.roundtrip?'passed':'skipped',packs:records.length,items:seen.size,counts:Object.fromEntries(stats),
    casterTables:progressions.length,checks:Object.fromEntries(issues),examples},null,2));
  if (o.strict && issues.size) fail('Review findings before writing (--strict)');
  if (mode==='build') {
    // A preexisting directory, including a symlink, is never reused.
    mkdirSync(o.out);
    for (const [name,content] of files) writeFileSync(path.join(o.out,name),content,{flag:'wx'});
    console.error('Wrote '+records.length+' pack(s) and a manifest to '+o.out);
  }
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});
