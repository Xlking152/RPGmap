// Derive a separate practice map. Never edit or repack the published inn in place.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildStandardMapFromSource } from '../../scripts/build-standard-map.mjs';
import { validateMapSource } from '../../scripts/validate-map-source.mjs';
import { buildMapArchive } from '../../src/packages/map-archive.js';

export async function innSource() {
  const base = new URL('../../maps/frontier-tavern-inn/map-source.json', import.meta.url);
  const map = JSON.parse(await readFile(base, 'utf8'));
  map.id = 'frontier-inn-ruin-surfaces';
  map.name = '边境旅店 · 分区废墟';
  map.version = '1.0.0';
  map.surfaceLayerVersion = 2;
  map.L3 = { liquidBodies: map.L2.waterBodies };
  delete map.L2.waterBodies;
  map.L1 = { assetId: 'l1-meadow', blendMeters: 0.32, patches: [] };
  map.L2.patches.find(p => p.id === 'tavern-courtyard-dirt').ruinAssetId = 'l1-mound';
  const hall = map.L2.patches.find(p => p.id === 'tavern-floor');
  map.L1.patches.push({
    id: 'hall', assetId: 'l1-inn-hall', fit: 'cover',
    x: hall.x, y: hall.y, width: hall.width, height: hall.height,
  });
  for (const { id, x, y, width, height } of map.L2.decorations) {
    if (!id.startsWith('decor-yard-tree-') && !id.startsWith('decor-yard-rock-')) continue;
    const outline = [[.11,.22],[.4,.05],[.81,.17],[.96,.57],[.78,.88],[.35,.96],[.02,.62]];
    map.L1.patches.push({
      id, assetId: id.startsWith('decor-yard-tree-') ? 'l1-forest' : 'l1-scree',
      polygon: outline.map(([u,v]) => [+(x+width*u).toFixed(3), +(y+height*v).toFixed(3)]),
    });
  }

  // Carry the original inn's compatibility settings into the new six-layer source.
  map.L5 = map.L4.filter(f => f.category === 'prop' || f.assetId === 'cf-l4-tavern-bar-counter');
  map.L4 = map.L4.filter(f => !map.L5.includes(f));
  map.portals.find(p => p.id === 'portal-tavern-stairs-up').stair = true;
  return map;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = path.resolve(process.argv[2] || 'artifact/ruin-surfaces');
  const src = path.join(dir, 'inn');
  const source = await innSource();
  await mkdir(src, { recursive: true });
  await writeFile(path.join(src, 'map-source.json'), JSON.stringify(source, null, 2) + '\n');
  const built = await buildStandardMapFromSource(src, { bakeL1: true });
  const report = validateMapSource(built);
  if (!report.ok) throw new Error(JSON.stringify(report.errors));
  const archive = buildMapArchive({ ...built, metadata: { author: 'RPGmap' } });
  const target = path.join(dir, source.name + '-' + source.version + '.rpgmap');
  await writeFile(target, archive);
  console.log(target, archive.length, 'bytes');
}
