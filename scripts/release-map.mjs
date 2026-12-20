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
]);
export function releaseMapFor(appVersion) {
  const version = maps.get(String(appVersion).replace(/-rc\.\d+$/, ''));
  if (!version) throw new Error('未登记此应用版本的正式地图');
  const { fingerprint, published } = resolveLanzhouExportPreset(version);
  if (!published) throw new Error('正式交付不得使用未发布的地图候选。');
  return { version, fingerprint, filename: `Lanzhou-${version}.rpgmap`, localized: `北宋兰州城-${version}.rpgmap` };
}

if (import.meta.main) {
  console.log(JSON.stringify(releaseMapFor(process.argv[2])));
}
