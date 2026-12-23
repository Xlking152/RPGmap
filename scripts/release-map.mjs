import { resolveLanzhouExportPreset } from './map-export-presets.mjs';

const maps = new Map([
  ['3.1.0', '1.1.5'],
  ['3.2.0', '1.1.5'],
  ['3.3.0', '1.1.5'],
  ['3.4.0', '1.1.5'],
  ['3.5.0', '1.1.5'],
  ['3.5.1', '1.1.5'],
  ['3.5.2', '1.1.5'],
  ['3.6.0', '1.1.5'],
  ['3.6.1', '1.1.5'],
  ['3.7.0', '1.2.0'],
]);
// c4c71f27a9f3c764ac83071e61cc0a06ccda4342 shipped these exact 1.0.0
// maps. Never derive a historical receipt from the current authoring sources.
const historical370 = [
  {
    id: 'frontier-tavern-inn', version: '1.0.0',
    filename: 'FrontierTavernInn-1.0.0.rpgmap', localized: '边境酒馆旅店-1.0.0.rpgmap',
    fingerprint: '14fe31f98a29fc0fc358725062f0c171f410a184013fa1434eed1e97d1a9d341',
  },
  {
    id: 'forest-ambush-bridge', version: '1.0.0',
    filename: 'ForestAmbushBridge-1.0.0.rpgmap', localized: '林间官道与伏击木桥-1.0.0.rpgmap',
    fingerprint: '3989967c53dc39f2c6adbc60fa13ff2c949c51fb36b7946b2bbf8d482540f038',
  },
  {
    id: 'ancient-ruins-camp', version: '1.0.0',
    filename: 'AncientRuinsCamp-1.0.0.rpgmap', localized: '荒野古遗址营地-1.0.0.rpgmap',
    fingerprint: 'c1c07516eec2bd541475e0b81664a867e22ba71a47feac370d5463050028f7bb',
  },
  {
    id: 'cave-entrance-dungeon', version: '1.0.0',
    filename: 'CaveEntranceDungeon-1.0.0.rpgmap', localized: '洞穴入口与小型地城-1.0.0.rpgmap',
    fingerprint: '44db8ce9fe19170fa0827865456cb5421dcf31b60d36d839959d0de04689839a',
  },
];

export const STANDARD_BUNDLED_MAPS = Object.freeze([
  Object.freeze({
    id: 'frontier-tavern-inn',
    version: '1.0.1',
    sourceDir: 'maps/frontier-tavern-inn',
    filename: 'FrontierTavernInn-1.0.1.rpgmap',
    localized: '边境酒馆旅店-1.0.1.rpgmap',
    fingerprint: '4945cbe5de4e73c7565f17e159b0915a612439e2054c69ef42b2930065e30ac9',
  }),
  Object.freeze({
    id: 'forest-ambush-bridge',
    version: '1.0.1',
    sourceDir: 'maps/forest-ambush-bridge',
    filename: 'ForestAmbushBridge-1.0.1.rpgmap',
    localized: '林间溪桥伏击战-1.0.1.rpgmap',
    fingerprint: 'd4695245743784865c8f0bcecd144c8b4e5e5c6d0523fac67176e4356f60c375',
  }),
  Object.freeze({
    id: 'ancient-ruins-camp',
    version: '1.0.1',
    sourceDir: 'maps/ancient-ruins-camp',
    filename: 'AncientRuinsCamp-1.0.1.rpgmap',
    localized: '荒野古遗迹营地-1.0.1.rpgmap',
    fingerprint: '8c00207220e932d49b1469052fddceef3638ea7b59c59b370446d038f9e8ecf7',
  }),
  Object.freeze({
    id: 'cave-entrance-dungeon',
    version: '1.0.1',
    sourceDir: 'maps/cave-entrance-dungeon',
    filename: 'CaveEntranceDungeon-1.0.1.rpgmap',
    localized: '石砌地牢墓穴-1.0.1.rpgmap',
    fingerprint: '456361e719b837c380bfe3747c4aa2e648137e4ae157dd3efa2f1a335798efb2',
  }),
]);

export const LANZHOU_REGION = Object.freeze({
  id: 'lanzhou-region', version: '1.3.0', kind: 'region-bundle',
  filename: 'Lanzhou-1.3.0.rpgmap', localized: '北宋兰州城-1.3.0.rpgmap',
  fingerprint: 'e4008e5648cb2568e71e02bb039c086db87c6eec5e73d2adb687474589bae552',
});

export function releaseMapFor(appVersion) {
  const baseVersion = String(appVersion).replace(/-rc\.\d+$/, '');
  if (['3.8.0', '3.8.1', '3.8.2', '4.0.0'].includes(baseVersion)) return LANZHOU_REGION;
  const version = maps.get(baseVersion);
  if (!version) throw new Error('未登记此应用版本的正式地图');
  const { fingerprint, published } = resolveLanzhouExportPreset(version);
  if (!published) throw new Error('正式交付不得使用未发布的地图候选。');
  return {
    id: 'northern-song-lanzhou-1104',
    version,
    fingerprint,
    filename: `Lanzhou-${version}.rpgmap`,
    localized: `北宋兰州城-${version}.rpgmap`,
  };
}

export function releaseMapsFor(appVersion) {
  const baseVersion = String(appVersion).replace(/-rc\.\d+$/, '');
  const primary = releaseMapFor(appVersion);
  const extra = baseVersion === '3.7.0' ? historical370
    : primary.kind === 'region-bundle' ? STANDARD_BUNDLED_MAPS : [];
  return [primary, ...extra.map(({ sourceDir, ...item }) => item)];
}

if (import.meta.main) {
  console.log(JSON.stringify(releaseMapFor(process.argv[2])));
}
