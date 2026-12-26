// Build a portable rule + handbook. Extra content remains a separate JSON.
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { bundleRuleset } from '../../scripts/bundle-rule-entry.mjs';
import { buildRulesetArchive, inspectRulesetArchive } from '../../deployment/local-server/ruleset-manifest.mjs';
import tide, { tidePack, tideExpansion } from './tide-ruleset.js';
import { tideAssets } from './tide-ui.js';

export const handbook = {
  kind:'rule-card-extension', version:1, ruleset:tide.id, rulesetVersion:tide.version,
  packId:tidePack.packId, title:tidePack.title, revision:tidePack.revision, resources:['wave'],
  categories:[{id:'sea',name:'航海',children:[{
    id:'tide', name:'潮技', skills:tidePack.cards.map(({id,name,description})=>({id,name,description})),
  }]}],
};

export async function buildTideExample() {
  const entry = await bundleRuleset(new URL('./tide-entry.js',import.meta.url));
  if (entry.moduleIds.some(id=>id.replaceAll('\\','/').includes('/src/rulesets/'))) {
    throw Error('示例不可依赖预置规则');
  }
  const file = 'assets/skills.json';
  const bytes = buildRulesetArchive({
    ruleset:tide, entry:entry.code,
    files:{...tideAssets.files,[file]:JSON.stringify(handbook)},
    metadata:{...tideAssets.metadata,cardPacks:[file]},
  });
  return {bytes,entry:entry.code};
}

export async function exportTideExample(destination) {
  const {bytes} = await buildTideExample();
  const {manifest,fingerprint} = inspectRulesetArchive(bytes);
  const supplement = tide.actor.cardLibrary.parse(tideExpansion);
  // Take ownership only of a new output directory. No previous example or
  // user-edited supplement can be replaced by repeating this command.
  const dir = resolve(destination);
  await mkdir(resolve(dir,'..'),{recursive:true});
  await mkdir(dir);
  const ruleFile = join(dir,manifest.id+'-'+manifest.version+'.rpgrules');
  const extraFile = join(dir,'航海见闻.json');
  await writeFile(ruleFile,bytes,{flag:'wx'});
  await writeFile(extraFile,JSON.stringify(supplement,null,2)+'\n',{flag:'wx'});
  return {ruleFile,extraFile,fingerprint};
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.length !== 1 || !args[0].trim() || args[0].startsWith('-')) {
    throw Error('用法：node examples/tide/build.mjs 新输出目录');
  }
  console.log(JSON.stringify(await exportTideExample(args[0]),null,2));
}
