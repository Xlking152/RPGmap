import { cityArtFingerprint, cityArtVersion } from '../maps/lanzhou-25d/art-reference.js';

export const legacyFingerprint = '9a8de38844f6b6f5e528d507bf38bd134045d27f24c948f1e82ad1c0ea87c947';
const maps = new Map([
  ['3.0.0', { version: '1.1.0', fingerprint: legacyFingerprint }],
  ['3.1.0', { version: cityArtVersion, fingerprint: cityArtFingerprint }],
]);
export function releaseMapFor(appVersion) {
  const map = maps.get(String(appVersion).replace(/-rc\.\d+$/, ''));
  if (!map) throw new Error('未登记此应用版本的正式地图');
  return { ...map, filename: `Lanzhou-${map.version}.rpgmap`, localized: `北宋兰州城-${map.version}.rpgmap` };
}
