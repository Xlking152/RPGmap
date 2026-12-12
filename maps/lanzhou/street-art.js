import { cubicPoint, navigationRoads } from './package.js';

// Export-only decoration. None of these positions participate in hit testing or navigation.
const counts = { texture: 6, stall: 6, goods: 8, green: 6, gate: 4, river: 4, walk: 6, cart: 2 };
const atlas = Object.fromEntries(Object.entries(counts).map(([kind, count]) => [kind,
  Array.from({ length: count }, (_, i) => `assets/street/${kind}-${String(i + 1).padStart(2, '0')}.webp`),
]));
export const streetResources = Object.values(atlas).flat();
const gateBend = [[3362, 1491], [3382, 1484], [3424, 1482]];

function sample(curve, start, end, steps) {
  return Array.from({ length: steps + 1 }, (_, i) =>
    cubicPoint(curve, start + (end - start) * i / steps).map(v => Math.round(v * 100) / 100));
}

export function createStreetAmbience() {
  const road = id => navigationRoads.find(entry => entry.id === id).curves[0];
  const market = road('north-south-main-street');
  // Align the turn across the wall with the actual gateway, not the road's diagonal tangent.
  const gate = [...sample(market, .11, 0, 3), ...gateBend,
    ...sample(road('north-approach'), .55, .07, 7)];
  return {
    sprites: [...atlas.walk, ...atlas.cart],
    routes: [
      { points: sample(market, .11, .7, 14), people: 8, carts: 1 },
      { points: gate, people: 5, carts: 1, barrierId: 'gate-north' },
      { points: [[3468, 864], [3489, 980], [3508, 1086], [3532, 1220], [3551, 1332], [3532, 1346]],
        people: 5, carts: 1, barrierId: 'yellow-river-pontoon-bridge' },
    ],
  };
}

function sprite(kind, id, x, y, width, height, angle = 0, opacity = 1, signal = '') {
  const href = atlas[kind]?.[id - 1];
  if (!href) throw new Error(`Unknown street decoration: ${kind} ${id}`);
  const feather = kind === 'texture' ? ' mask="url(#street-feather)" preserveAspectRatio="none"' : '';
  return `<g transform="translate(${x} ${y}) rotate(${angle})" opacity="${opacity}">
    <image href="${href}" x="${-width / 2}" y="${-height / 2}" width="${width}" height="${height}" class="street-${kind}"${feather}${signal ? ` data-${signal}="${id}"` : ''}/>
  </g>`;
}

function cluster(kind, placements) {
  return placements.map(([id, x, y, w, a]) => sprite(kind, id, x, y, w, w, a)).join('');
}

const definitions = `
    <radialGradient id="street-falloff">
      <stop offset="0" stop-color="white"/><stop offset=".36" stop-color="white" stop-opacity=".91"/>
      <stop offset=".72" stop-color="white" stop-opacity=".36"/><stop offset="1" stop-color="white" stop-opacity="0"/>
    </radialGradient>
    <mask id="street-feather" maskContentUnits="objectBoundingBox">
      <rect width="1" height="1" fill="url(#street-falloff)"/>
    </mask>
    <style>
      .street-detail { pointer-events: none; }
      .street-goods, .street-green, .street-stall, .street-river, .street-gate {
        filter: saturate(.9) drop-shadow(1.1px 1.7px 1px rgba(54,42,26,.33));
      }
      .generated-building-feature .building-shadow, .generated-building-feature .building-platform,
      .generated-building-feature .building-vector-underlay, .gate-feature rect, .gate-feature .hip-ridge,
      .gate-feature .roof-ridge, .bridge-vector-underlay { display: none; }
      .generated-building-art, .generated-city-gatehouse {
        filter: saturate(.84) contrast(1.04) drop-shadow(1.5px 2.2px 1px rgba(49,36,25,.48)) drop-shadow(3px 5px 4px rgba(57,46,34,.25));
      }
      .generated-yellow-river-pontoon { filter: drop-shadow(3px 5px 2.5px rgba(23,47,44,.55)); }
      .river-inner-bank { opacity: .46; stroke: #c3c0a0; stroke-width: 20; }
      .river-bank { stroke: #a79b74; stroke-dasharray: none; opacity: .47; stroke-width: 5; }
      .generated-river-texture { opacity: .5; }
    </style>`;

// Washes and crossings are drawn before any paving. An alley can never slice
// a dark curb across a wider street, even at a three-way junction.
function paving() {
  const widths = { major: 12, country: 8, secondary: 7, alley: 3 };
  const roads = navigationRoads.map(({ id, kind, curves }) => ({
    d: id === 'north-approach'
      ? 'M' + [...sample(curves[0], 0, .55, 10), ...gateBend.toReversed(), curves[0][3]].join(' L')
      : `M${curves[0][0]} ${curves.map(c => `C${c.slice(1).join(' ')}`).join(' ')}`,
    width: widths[kind],
  }));
  function pass(extra, stroke, opacity) {
    const paths = roads.map(({ d, width }) => `<path d="${d}" stroke-width="${width + extra}"/>`).join('');
    return `<g stroke="${stroke}" opacity="${opacity}">${paths}</g>`;
  }
  return `<g fill="none" stroke-linecap="round" stroke-linejoin="round">
    <path d="M3172 1693 Q3308 1695 3372 1678 Q3436 1664 3514 1682 M3194 1814 Q3300 1818 3366 1798 Q3440 1790 3512 1816 M3160 1946 Q3250 1960 3344 1932 Q3438 1924 3511 1942" stroke="#ac8960" stroke-width="9" opacity=".16"/>
    ${pass(12, '#c6a67d', .18)}${pass(6, '#a48561', .27)}${pass(2, '#796f5d', .54)}
    ${pass(0, '#bba88c', 1)}${pass(0, 'url(#generated-street-paving)', .82)}
  </g>`;
}

function ground() {
  const washes = [
    [1, 3204, 1716, 183, 170, -11], [4, 3241, 1814, 144, 146, -28], [1, 3240, 1886, 140, 132, 24],
    [4, 3508, 1718, 142, 150, -20], [1, 3484, 1833, 183, 182, 16], [4, 3479, 1924, 144, 103, -10],
    [4, 3263, 1658, 105, 120, 30], [1, 3325, 1712, 154, 132, -22], [1, 3410, 1780, 178, 190, 10],
    [4, 3283, 1781, 105, 97, 113], [4, 3444, 1699, 99, 102, 17], [4, 3400, 1875, 110, 103, -30],
    [1, 3312, 1907, 175, 160, 32], [1, 3370, 1614, 180, 160, 0], [1, 3384, 1455, 128, 145, 17],
    [4, 3270, 1473, 126, 100, 0], [4, 3491, 1504, 88, 83, 80], [4, 3458, 1365, 144, 120, -12],
    [4, 3275, 1606, 160, 133, 17], [1, 3455, 1598, 136, 125, -37], [1, 3424, 1490, 77, 63, 0],
    [1, 3435, 1412, 159, 119, 31], [4, 3590, 1410, 132, 129, 49],
    [1, 3535, 1352, 116, 108, -14], [2, 3268, 2195, 50, 47, 0],
  ];
  return washes.map(placement => sprite('texture', ...placement, .64)).join('');
}

function stall([variant, x, y, angle, size, goods], contact) {
  return `<g transform="translate(${x} ${y}) rotate(${angle})">
    ${sprite('texture', 1, 1, 1, size * 1.7, size * 1.3, 8, .63)}
    ${contact?.(0, 0, size, size) ?? ''}${sprite('stall', variant, 0, 0, size, size, 0, 1, 'awning')}
    ${sprite('goods', goods, -size * .4, size * .32, size * .39, size * .39, 12)}
    ${sprite('goods', goods % 8 + 1, size * .43, size * .24, size * .28, size * .28, -14)}
  </g>`;
}

function market(contact) {
  const stalls = [
    [4, 3334, 1646, -83, 28, 6], [1, 3403, 1661, 94, 26, 2],
    [6, 3338, 1673, -92, 23, 1], [5, 3299, 1713, 7, 23, 7],
    [3, 3343, 1717, -96, 26, 3], [2, 3406, 1714, 91, 29, 8],
    [6, 3335, 1750, -80, 31, 1], [5, 3401, 1747, 102, 25, 4],
    [1, 3338, 1783, -87, 25, 7], [4, 3392, 1775, 96, 26, 5],
    [2, 3319, 1820, -87, 25, 5], [3, 3391, 1826, 93, 30, 2], [5, 3326, 1851, -84, 30, 4],
    [1, 3385, 1857, 106, 24, 3], [4, 3450, 1802, 9, 28, 2],
    [2, 3314, 1889, -79, 29, 6], [6, 3377, 1910, 106, 25, 3], [3, 3310, 1920, -80, 22, 8],
  ];
  const leaves = [
    [4,3262,1617,44,32], [3,3282,1640,19,0], [1,3437,1627,41,53], [6,3454,1635,22,-11],
    [2,3306,1680,27,7], [6,3316,1677,17,0], [2,3434,1695,24,72],
    [4,3293,1758,58,-24], [1,3270,1770,34,15], [3,3290,1783,20,2], [5,3312,1740,14,30],
    [1,3441,1748,44,34], [5,3428,1763,15,0], [6,3442,1771,29,8],
    [2,3245,1722,31,31], [6,3259,1726,19,24], [3,3240,1861,36,23], [5,3254,1864,21,0],
    [3,3504,1715,33,34], [5,3522,1719,22,27], [2,3483,1857,37,61], [6,3467,1864,18,10],
    [2,3293,1838,32,51], [4,3422,1847,53,60], [6,3443,1837,24,-6], [3,3405,1862,20,44],
    [1,3279,1890,48,31], [2,3258,1870,22,52], [5,3401,1943,14,12],
    [4,3308,1484,55,20], [5,3336,1489,18,17], [3,3421,1506,16,0], [1,3474,1491,41,30],
    [3,3490,1483,19,35], [6,3421,1425,26,0], [2,3512,1447,34,-14], [6,3540,1396,22,-10],
  ];
  const marks = [[3371,1644,0], [3370,1734,4], [3360,1823,8], [3348,1904,11], [3481,1430,36]];
  return marks.map(([x, y, angle]) => sprite('texture', 3, x, y, 18, 62, angle, .36)).join('')
    + stalls.map(item => stall(item, contact)).join('') + cluster('green', leaves)
    + cluster('goods', [[2,3280,1710,13,9],[8,3283,1724,11,-6],[4,3428,1718,12,19],[3,3417,1782,12,0],
      [6,3427,1785,10,42],[1,3431,1793,9,29],[3,3311,1779,15,12],[8,3315,1788,10,0],[5,3293,1870,14,32]]);
}

function gate(feature) {
  if (feature.id !== 'gate-north') return '';
  return `<g class="street-detail">
    ${sprite('texture', 2, 0, 62, 41, 37, 0, .86)}
    ${sprite('texture', 2, 0, -60, 39, 33, 180, .78)}
    ${cluster('gate', [[1,-42,-45,31,0],[1,42,-45,31,0],[2,-24,54,16,91],[2,24,54,16,-91],
      [3,-66,-43,25,2],[3,46,52,18,6],[4,-68,61,32,-3]])}
    ${cluster('goods', [[4,61,52,12,6],[7,-41,66,14,-12]])}
  </g>`;
}

function shop(feature) {
  if (feature.renderType !== 'shop') return '';
  const id = Number(feature.id.slice(-2));
  const x = feature.width / 3, y = feature.height / 2 + 3;
  return `<g class="street-detail">${cluster('goods', [[id % 8 + 1, x, y, 14, 6], [(id + 4) % 8 + 1, -x, y, 11, -12]])}</g>`;
}

function banks() {
  const shingle = [[3350,1295,10], [3420,1309,8], [3485,1315,5], [3602,1319,-2], [3675,1317,-5],
    [3746,1314,-5], [3372,873,188], [3520,894,183], [3593,898,178]];
  const shore = shingle.map(([x, y, a]) => sprite('texture', 5, x, y, 102, 65, a, .88)).join('');
  const rocks = [[3,3398,1304,42,8],[3,3462,1311,34,4],[3,3493,1321,26,11],[3,3625,1316,24,0],
    [3,3682,1310,31,8],[3,3412,881,29,180],[3,3521,895,43,180]];
  const boats = [[4,3426,1303,37,99],[2,3446,1281,45,21],[4,3612,1305,40,90],
    [1,3639,1270,63,22],[2,3684,1284,44,63],[2,3537,921,42,151]];
  const reeds = [[5,3390,1322,27,7],[3,3438,1322,25,7],[6,3453,1336,45,4],[5,3484,1336,18,44],
    [2,3616,1338,41,2],[3,3633,1327,26,-7],[5,3655,1335,22,0],[6,3527,867,42,0]];
  const current = [[3410,1245,99],[3614,1267,78],[3645,1081,145],[3390,1103,120],[3368,952,95],[3587,956,103]];
  return `<g class="street-detail">${shore}${cluster('river', rocks)}${cluster('green', reeds)}
    ${cluster('goods', [[4,3487,1357,16,9],[1,3501,1360,13,14],[8,3494,1367,12,17],[5,3585,1356,19,-8],[7,3601,1350,15,9]])}
    ${current.map(([x,y,w]) => sprite('texture', 6, x, y, w, w * .57, 0, .65, 'ripple')).join('')}
    ${cluster('river', boats)}
  </g>`;
}

function wake() {
  return `<g class="street-detail" transform="rotate(-10 3508 1086)">
    ${Array.from({ length: 9 }, (_, i) => sprite('texture', 6, i % 2 ? 3568 : 3448, 929 + 43 * i, 79, 40, 10, .57, 'ripple')).join('')}
  </g>`;
}

export function createStreetArt(contact) {
  return { definitions, gate, shop, banks: banks(), wake: wake(),
    roads: `<g class="street-detail">${ground()}${paving()}${market(contact)}</g>` };
}
