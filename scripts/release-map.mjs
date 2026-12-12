import { resolveLanzhouExportPreset } from './map-export-presets.mjs';

export const legacyFingerprint = resolveLanzhouExportPreset('1.1.0').fingerprint;
const maps = new Map([
  ['3.0.0', '1.1.0'],
  ['3.1.0', '1.1.2'],
]);
export function releaseMapFor(appVersion) {
  const version = maps.get(String(appVersion).replace(/-rc\.\d+$/, ''));
  if (!version) throw new Error('未登记此应用版本的正式地图');
  const { fingerprint } = resolveLanzhouExportPreset(version);
  return { version, fingerprint, filename: `Lanzhou-${version}.rpgmap`, localized: `北宋兰州城-${version}.rpgmap` };
}
