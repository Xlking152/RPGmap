// Add declarative card packs to a trusted, not-yet-installed release.
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { buildRulesetArchive, inspectRulesetArchive } from '../deployment/local-server/ruleset-store.mjs';
import { readLibraryInput } from '../src/rule-cards/format.js';
import { stringifyCardFile } from '../src/rule-cards/data.js';

export function attachRuleCards(bytes,packs) {
  const { manifest, files } = inspectRulesetArchive(bytes);
  const entry = files.get('entry.mjs');
  const cardPacks = [...(manifest.cardPacks || [])];
  files.delete('entry.mjs');
  files.delete('manifest.json');
  let sequence = 0;
  for (const input of packs) {
    let name;
    do { name = 'assets/rule-cards/pack-' + (++sequence) + '.json'; } while (files.has(name));
    const pack = readLibraryInput(input);
    files.set(name,Buffer.from(stringifyCardFile(pack)));
    cardPacks.push(name);
  }
  return buildRulesetArchive({ruleset:manifest,entry,files,metadata:{...manifest,cardPacks}});
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [source,out,...files] = process.argv.slice(2);
  if (!source || !out || !files.length || !out.endsWith('.rpgrules')) {
    throw new Error('node scripts/attach-rule-cards.mjs 原包.rpgrules 新包.rpgrules 卡包.json [更多卡包.json]');
  }
  const data = attachRuleCards(await readFile(source),await Promise.all(files.map(file=>readFile(file,'utf8'))));
  const checked = inspectRulesetArchive(data);
  await writeFile(out,data,{flag:'wx'});
  console.log(checked.manifest.id,checked.manifest.version,checked.cardPacks.map(p => [p.packId,p.revision,p.cards.length]));
}
