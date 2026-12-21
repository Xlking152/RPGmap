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
    version: '1.0.0',
    sourceDir: 'maps/frontier-tavern-inn',
    filename: 'FrontierTavernInn-1.0.0.rpgmap',
    localized: '边境酒馆旅店-1.0.0.rpgmap',
    fingerprint: '14fe31f98a29fc0fc358725062f0c171f410a184013fa1434eed1e97d1a9d341',
  }),
  Object.freeze({
    id: 'forest-ambush-bridge',
    version: '1.0.0',
    sourceDir: 'maps/forest-ambush-bridge',
    filename: 'ForestAmbushBridge-1.0.0.rpgmap',
    localized: '林间官道与伏击木桥-1.0.0.rpgmap',
    fingerprint: '3989967c53dc39f2c6adbc60fa13ff2c949c51fb36b7946b2bbf8d482540f038',
  }),
  Object.freeze({
    id: 'ancient-ruins-camp',
    version: '1.0.0',
    sourceDir: 'maps/ancient-ruins-camp',
    filename: 'AncientRuinsCamp-1.0.0.rpgmap',
    localized: '荒野古遗址营地-1.0.0.rpgmap',
    fingerprint: 'c1c07516eec2bd541475e0b81664a867e22ba71a47feac370d5463050028f7bb',
  }),
  Object.freeze({
    id: 'cave-entrance-dungeon',
    version: '1.0.0',
    sourceDir: 'maps/cave-entrance-dungeon',
    filename: 'CaveEntranceDungeon-1.0.0.rpgmap',
    localized: '洞穴入口与小型地城-1.0.0.rpgmap',
    fingerprint: '44db8ce9fe19170fa0827865456cb5421dcf31b60d36d839959d0de04689839a',
  }),
]);

export function releaseMapFor(appVersion) {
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
