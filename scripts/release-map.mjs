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
  if (String(appVersion).replace(/-rc\.\d+$/, '') === '3.8.0') return LANZHOU_REGION;
  const version = maps.get(String(appVersion).replace(/-rc\.\d+$/, ''));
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
  const parts = /^(\d+)\.(\d+)\./.exec(baseVersion);
  const major = parts ? Number(parts[1]) : 0;
  const minor = parts ? Number(parts[2]) : 0;
  if (major > 3 || (major === 3 && minor >= 7)) {
    return [primary, ...STANDARD_BUNDLED_MAPS.map(item => ({
      id: item.id,
      version: item.version,
      fingerprint: item.fingerprint,
      filename: item.filename,
      localized: item.localized,
    }))];
  }
  return [primary];
}

if (import.meta.main) {
  console.log(JSON.stringify(releaseMapFor(process.argv[2])));
}
