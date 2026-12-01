// Display coordinates only. All interaction continues to use the original Feature.
export const CITY_DISTRICT_VIEWS = Object.freeze(Object.fromEntries([
  ['yamen', '州衙', 2765, 2595, 560], ['barracks', '军营', 2515, 1815, 590],
  ['craft', '修造坊', 2350, 2530, 510], ['granary', '仓廪', 3725, 1780, 460],
  ['exchange', '市易务', 3652, 2020, 405], ['residences', '居民坊', 3690, 2510, 575],
  ['shrine', '城隍神祠', 3080, 2060, 345], ['pass', '金城关', 2970, 765, 520],
].map(([key, label, x, y, span]) => [key, Object.freeze({label, x, y, span})])));

const landmarks = {
  'yamen-gate': 'Gate', 'yamen-main-hall': 'MagistrateHall', 'yamen-rear-hall': 'Hall',
  'yamen-office-west': 'Gallery', 'yamen-office-east': 'Gallery',
  'market-office': 'Exchange', 'market-storehouse': 'Granary',
};

export function buildingKit(feature) {
  if (Object.hasOwn(landmarks, feature.id)) return landmarks[feature.id];
  switch (feature.subtype) {
    case 'barracks': return 'Barracks';
    case 'granary': return 'Granary';
    case 'stable': return 'Stable';
    case 'workshop': return 'Workshop';
    case 'temple': return 'ShrineCourt';
    case 'market': return 'Market';
    case 'residence': {
      // The original map numbers residences from one; every fourth lot starting at 01 is a courtyard.
      const variant = (Number(feature.id.split('-').at(-1)) - 1) % 4;
      return ['CourtyardHouse', 'House', 'LaneHouse', 'House'][variant] || 'House';
    }
    default: return 'House';
  }
}

export function buildingHeight(kind, frameDepth) {
  const cap = Math.min(frameDepth, 100);
  switch (kind) {
    case 'MagistrateHall': return 54 + .31 * cap;
    case 'ShrineCourt': return 49 + .27 * cap;
    case 'Hall': case 'Exchange': return 40 + .28 * cap;
    case 'Granary': return 36 + .32 * cap;
    case 'Stable': return 21 + .26 * cap;
    case 'Workshop': return 29 + .35 * cap;
    case 'Gallery': case 'Barracks': return 25 + .24 * cap;
    default: return 28 + Math.min(frameDepth, 90) * .32;
  }
}
