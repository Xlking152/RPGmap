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

const originalScenarios = Object.freeze([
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

export const ORIGINAL_V4_MAPS = Object.freeze([
  ...originalScenarios,
  Object.freeze({
    id: 'harbor-warehouse', version: '1.0.0', sourceDir: 'maps/harbor-warehouse',
    filename: 'HarborWarehouse-1.0.0.rpgmap', localized: '港口仓库-1.0.0.rpgmap',
    fingerprint: '66afb08def911944ce27c778a27cb58353804bd71c86b9457a24c989ab0a7fc0',
  }),
  Object.freeze({
    id: 'mountain-pass-fort', version: '1.0.0', sourceDir: 'maps/mountain-pass-fort',
    filename: 'MountainPassFort-1.0.0.rpgmap', localized: '山隘哨堡-1.0.0.rpgmap',
    fingerprint: '4ed3765f66c439bc1fa3511e821e6a6dd0f4e9f7e6483efd5f76cf3e8e1b75ad',
  }),
  Object.freeze({
    id: 'underground-temple', version: '1.0.0', sourceDir: 'maps/underground-temple',
    filename: 'UndergroundTemple-1.0.0.rpgmap', localized: '地下神殿-1.0.0.rpgmap',
    fingerprint: '592e9a2f416f6b8b461042111aa16fdee22f90caa10bffee315c8a80b05866ea',
  }),
]);

export const V440_BUNDLED_MAPS = Object.freeze([
  Object.freeze({
    id: 'frontier-tavern-inn', version: '1.1.0', sourceDir: 'maps/frontier-tavern-inn/1.1.0',
    filename: 'FrontierTavernInn-1.1.0.rpgmap', localized: '边境酒馆旅店-1.1.0.rpgmap',
    fingerprint: 'e2db595d9485483906e48464f64e8a869522caffa6ab86ab3c9bd91c61f6e1f4',
  }),
  ...ORIGINAL_V4_MAPS.slice(1),
]);

// P5 artwork. Older campaigns and paired editor projects retain the 4.4.0 parents.
export const STANDARD_BUNDLED_MAPS = Object.freeze([
  Object.freeze({
    id: 'frontier-tavern-inn',
    version: '1.2.0',
    sourceDir: 'maps/frontier-tavern-inn/1.2.0',
    filename: 'FrontierTavernInn-1.2.0.rpgmap',
    localized: '边境酒馆旅店-1.2.0.rpgmap',
    fingerprint: 'feff4702f2b7212f0486c830081d09cd398b40f78667d9014d74823daaccffbc',
  }),
  Object.freeze({
    id: 'forest-ambush-bridge',
    version: '1.1.0',
    sourceDir: 'maps/forest-ambush-bridge/1.1.0',
    filename: 'ForestAmbushBridge-1.1.0.rpgmap',
    localized: '林间溪桥伏击战-1.1.0.rpgmap',
    fingerprint: '967812964941459b6c457549efdf4ed6489628b904d0698aadc1ff65fe6e2ca2',
  }),
  Object.freeze({
    id: 'ancient-ruins-camp',
    version: '1.1.0',
    sourceDir: 'maps/ancient-ruins-camp/1.1.0',
    filename: 'AncientRuinsCamp-1.1.0.rpgmap',
    localized: '荒野古遗迹营地-1.1.0.rpgmap',
    fingerprint: '4fba42c762887684ac5bc4982a8055e0a788e844bdfcc1f97a72cf20a275fe87',
  }),
  Object.freeze({
    id: 'cave-entrance-dungeon',
    version: '1.1.0',
    sourceDir: 'maps/cave-entrance-dungeon/1.1.0',
    filename: 'CaveEntranceDungeon-1.1.0.rpgmap',
    localized: '石砌地牢墓穴-1.1.0.rpgmap',
    fingerprint: '5b17836ec551707aa138cb6f2d13341ea15531338bc5829b9d7ecd4bf6d39e5b',
  }),
  Object.freeze({
    id: 'harbor-warehouse',
    version: '1.1.0',
    sourceDir: 'maps/harbor-warehouse/1.1.0',
    filename: 'HarborWarehouse-1.1.0.rpgmap',
    localized: '港口仓库-1.1.0.rpgmap',
    fingerprint: '30fb8544108ba3a6014b9b13cc08aafe39e8f310396c077b632afd7b96484f3f',
  }),
  Object.freeze({
    id: 'mountain-pass-fort',
    version: '1.1.0',
    sourceDir: 'maps/mountain-pass-fort/1.1.0',
    filename: 'MountainPassFort-1.1.0.rpgmap',
    localized: '山隘哨堡-1.1.0.rpgmap',
    fingerprint: '96548e4bc01b33118e4a7104fe212b3c52bf342457a72c5bd270cc5a07b84248',
  }),
  Object.freeze({
    id: 'underground-temple',
    version: '1.1.0',
    sourceDir: 'maps/underground-temple/1.1.0',
    filename: 'UndergroundTemple-1.1.0.rpgmap',
    localized: '地下神殿-1.1.0.rpgmap',
    fingerprint: '097073b938d12545f784f9bad5852864823219f16a79224c6fe978dd7de8af3d',
  }),
]);

export const LANZHOU_REGION = Object.freeze({
  id: 'lanzhou-region', version: '1.3.0', kind: 'region-bundle',
  filename: 'Lanzhou-1.3.0.rpgmap', localized: '北宋兰州城-1.3.0.rpgmap',
  fingerprint: 'e4008e5648cb2568e71e02bb039c086db87c6eec5e73d2adb687474589bae552',
});

import { STUDIO_MAPS } from './studio-catalogue.mjs';
export { STUDIO_MAPS };

// 4.2.2 updates only the inn. The earlier catalogue must remain reproducible.
function usesV4Maps(version) {
  return ['4.0.0', '4.0.1', '4.4.0', '4.4.1', '4.5.0'].includes(version) || /^4\.[123]\.(0|[1-9]\d*)$/.test(version);
}

export function releaseMapFor(appVersion) {
  const baseVersion = String(appVersion).replace(/-rc\.\d+$/, '');
  if (baseVersion === '4.5.1') return STUDIO_MAPS[0];
  if (['3.8.0', '3.8.1', '3.8.2'].includes(baseVersion) || usesV4Maps(baseVersion)) return LANZHOU_REGION;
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
  if (baseVersion === '4.5.1') return STUDIO_MAPS;
  const scenarios = ['4.4.1', '4.5.0'].includes(baseVersion) ? STANDARD_BUNDLED_MAPS
    : baseVersion === '4.4.0' || baseVersion.startsWith('4.3.')
    || (baseVersion.startsWith('4.2.') && Number(baseVersion.split('.')[2]) >= 2)
    ? V440_BUNDLED_MAPS : ORIGINAL_V4_MAPS;
  const extra = baseVersion === '3.7.0' ? historical370
    : usesV4Maps(baseVersion) && !/^4\.0\.0-rc\.[12]$/.test(appVersion) ? scenarios
      : primary.kind === 'region-bundle' ? originalScenarios : [];
  return [primary, ...extra.map(({ sourceDir, ...item }) => item)];
}

if (import.meta.main) {
  console.log(JSON.stringify(releaseMapFor(process.argv[2])));
}
