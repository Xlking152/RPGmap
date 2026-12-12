import { cubicPoint, navigationRoads } from './package.js';

// Authoring-only. Positions are in map units; a yard or battlement is painted
// inside its owning feature so damage masks and restoration need no second state.
const counts = { ground: 8, official: 8, military: 10, supply: 8, home: 12, gate: 6, green: 10, farm: 6, river: 4 };
const atlas = Object.fromEntries(Object.entries(counts).map(([group, count]) => [group,
  Array.from({ length: count }, (_, i) => `assets/city/${group}-${String(i + 1).padStart(2, '0')}.webp`),
]));
const round = n => Math.round(n * 100) / 100;
const mix = ([x, y], [u, v], t) => [round(x + (u - x) * t), round(y + (v - y) * t)];
const bearing = ([x, y], [u, v]) => round(Math.atan2(v - y, u - x) * 180 / Math.PI);
const group = (zone, contents) => `<g class="city-art" data-city-art="${zone}">${contents}</g>`;

// Shared paint instead of a separate blurred render surface for each prop.
function contact(x, y, width, height, level = '') {
  return `<ellipse class="city-contact${level}" cx="${round(x + 1)}" cy="${round(y + height * .12)}" rx="${round(width * .58)}" ry="${round(height * .5)}" fill="url(#city-contact)"/>`;
}

function prop(kind, id, x, y, size, angle = 0, height = size) {
  const href = atlas[kind]?.[id - 1];
  if (!href) throw new Error(`Unknown Lanzhou city prop: ${kind} ${id}`);
  const level = size < 18 ? ' city-small' : size < 34 ? ' city-mid' : '';
  const shade = kind === 'ground' || kind === 'farm' || kind === 'river' ? '' : contact(x, y, size, height, level);
  return shade + `<image href="${href}" x="${-size / 2}" y="${-height / 2}" width="${size}" height="${height}" transform="translate(${round(x)} ${round(y)}) rotate(${round(angle)})" class="city-prop-${kind}${level}"/>`;
}

function props(kind, spots) {
  return spots.map(spot => prop(kind, ...spot)).join('');
}

// Feather the material, not the whole district: gradients in the source texture
// stay local and do not reveal the edge of a tile at high zoom.
function wash(id, x, y, width, height, a = 0, opacity = .56) {
  return `<image href="assets/street/texture-0${id}.webp" x="${-width / 2}" y="${-height / 2}" width="${width}" height="${height}" transform="translate(${round(x)} ${round(y)}) rotate(${a})" mask="url(#street-feather)" preserveAspectRatio="none" opacity="${opacity}"/>`;
}

const definitions = `<radialGradient id="city-contact">
    <stop offset="0" stop-color="#402e1e" stop-opacity=".4"/>
    <stop offset=".63" stop-color="#402e1e" stop-opacity=".24"/>
    <stop offset="1" stop-color="#402e1e" stop-opacity="0"/>
  </radialGradient><style>
    .city-art { pointer-events:none; }
    .city-prop-ground { opacity:.72; }
    [data-city-art="battlements"] .city-prop-ground { opacity:.46; }
    .street-goods, .street-green, .street-stall, .street-river, .street-gate { filter:none; }
    .temple-compound .temple-ground, .temple-compound .building-shadow,
    .wall-tower-feature .building-shadow, .wall-tower-feature rect,
    .pass-gate-feature rect, .pass-gate-feature .hip-ridge, .pass-gate-feature .roof-ridge { opacity:0; }
    .generated-landmark-art:not(.generated-yellow-river-pontoon),
    .generated-building-art, .generated-city-gatehouse {
      filter:drop-shadow(1px 2px 0 rgba(57,40,21,.42));
    }
    .rammed-wall { fill:#a39982; stroke:#786e56; stroke-width:2; }
    .wall-stone-patina { opacity:.5; }
    .wall-shadow { opacity:.19; }
    .wall-cap-joints { stroke-dasharray:1 11 1 12 1 14; stroke-width:3; }
    .wall-crown { stroke:#c8bfa5; stroke-width:3; }
    .field-overlay { opacity:.39; }
    .mountain-light { opacity:.33; }
    .gully { stroke:#777963; stroke-width:13; opacity:.24; }
    svg[data-zoom-tier="overview"] .city-small, svg[data-zoom-tier="overview"] .city-mid,
    svg[data-zoom-tier="mid"] .city-small { display:none; }
    svg:not([data-zoom-tier="detail"]) .city-contact { display:none; }
  </style>`;

function officialCourt() {
  const walks = 'M2774 2782 L2765 2608 L2744 2449 M2533 2610 L2765 2608 L2981 2602';
  return group('official-court',
    wash(2, 2760, 2560, 500, 418, -4, .42)
    + `<path d="${walks}" fill="none" stroke="#8b795d" stroke-width="23" opacity=".34"/>
       <path d="${walks}" fill="none" stroke="url(#generated-street-paving)" stroke-width="19" opacity=".97"/>`
    + props('green', [[4,2528,2423,68,24],[5,2560,2436,29],[1,2923,2414,74,56],[6,2963,2429,39],
      [3,2610,2724,62,12],[6,2643,2720,28],[4,2915,2709,61,46],[5,2881,2716,31],
      [1,2652,2524,40,13],[3,2850,2514,42,65],[6,2604,2489,27],[6,2911,2484,31]])
    + props('ground', [[4,2749,2530,54,-94],[5,2604,2610,32],[1,2932,2605,34],[8,2562,2725,46]]));
}

function footpaths() {
  // These marks join the existing road mouths to courtyards, beneath the
  // paved surface. They never create a through route outside the east wall.
  const alleys = 'M3230 2294 Q3265 2296 3302 2300 M3150 2528 Q3232 2531 3304 2540';
  const yards = [
    'M2170 1838 Q2370 1840 2578 1818 T2890 1790 M2396 1833 Q2416 1901 2430 1980',
    'M2245 2021 Q2320 2015 2430 1980 T2640 1955 M2677 1799 Q2666 1758 2671 1691',
    'M3555 1716 Q3651 1706 3701 1713 L3798 1740 M3752 1727 Q3743 1804 3757 1878 Q3740 1932 3711 1971',
    'M3578 1849 Q3666 1830 3751 1854 M3711 1971 Q3717 2072 3693 2168',
    'M2216 2594 Q2325 2597 2423 2580 M2363 2585 Q2399 2469 2358 2311 M2363 2585 Q2365 2680 2311 2742',
    'M3021 2172 Q3110 2180 3178 2166 Q3230 2102 3235 2005 M3178 2166 Q3195 2186 3190 2210',
    'M3482 2566 Q3493 2673 3515 2750 Q3545 2789 3615 2793 M3546 2293 Q3579 2412 3590 2587',
    'M3262 2534 Q3249 2664 3187 2723 M3250 760 Q3412 813 3561 783 L3690 753',
  ].join(' ');
  const tracks = `${yards} ${alleys}`;
  return group('worn-paths', `<g fill="none" stroke-linecap="round" stroke-linejoin="round">
    <path d="${tracks}" stroke="#b9996b" stroke-width="23" opacity=".13"/>
    <path d="${tracks}" stroke="#ad8b61" stroke-width="12" opacity=".23"/>
    <path d="${tracks}" stroke="#efdbb0" stroke-width="7" opacity=".34"/>
    <path d="${alleys}" stroke="url(#generated-street-paving)" stroke-width="4" opacity=".57"/>
  </g>` + props('ground', [[2,3270,2296,31,4],[2,3218,2533,41,5],[1,3301,2541,17],[6,3304,2302,24],
    [2,2285,1836,54,-1],[2,2733,1804,47,-6],[6,2412,1924,19],[3,2543,1959,34,-7],
    [2,3748,1772,54,88],[2,3657,1712,46,1],[6,3698,1844,27],[2,2304,2593,51,-2],[6,2374,2520,21]]));
}

function districts() {
  const washes = [
    [1,2500,1815,990,396,-4], [4,2420,1630,664,118,-2], [4,2712,1940,439,135,4],
    [1,2420,2050,642,312,8], [4,2651,2124,413,157,-8], [1,2847,2008,336,330,-12],
    [4,2642,2496,483,265,12], [4,2903,2703,438,164,-8], [4,3082,2056,392,287,-9],
    [1,2277,2615,410,551,-6], [2,2384,2755,272,269,2,.27], [1,2558,2885,453,182,23],
    [1,3699,1820,388,616,-7], [4,3706,1989,434,243,-3], [1,3680,2090,548,223,-3],
    [4,3557,2490,734,652,6], [1,3703,2656,608,435,-7], [4,3475,2781,393,204,-4],
    [1,2100,2337,524,290,-8], [1,3930,2157,529,288,-11], [1,3129,2943,650,325,-7],
    [4,1920,2248,352,246,11], [4,4093,2249,310,243,-12], [4,3311,3035,281,159,18],
    [1,2975,719,672,347,7], [4,3342,766,468,182,3], [1,3485,822,365,221,12],
    [1,2570,2160,540,168,-5], [1,2988,2200,450,160,-11], [1,3199,2440,213,520,16],
  ];
  const greenery = [
    [1,2201,1652,51],[5,2228,1660,22],[4,2646,1645,55,20],[3,2923,1793,52,-14],[5,2899,1813,25],
    [2,2400,1807,40,36],[1,2352,1969,48],[5,2391,1975,21],[4,2693,1956,46],[6,2670,1972,24],
    [1,2235,2195,54],[5,2258,2219,24],[2,2477,2147,60,8],[3,2565,2236,41],[5,2586,2232,26],
    [3,2845,2208,42],[10,2890,2187,28],[4,3193,1997,63,67],[6,3203,2040,29],[1,3251,2131,46],
    [5,3663,1599,35],[1,3598,1735,34],[2,3744,1862,41],[5,3565,1876,20],[3,3701,2061,34],
    [1,2386,2405,44],[5,2368,2427,23],[3,2391,2628,56],[5,2425,2622,30],[4,2223,2620,39],
    [2,2220,2896,57],[6,2254,2910,29],[1,2450,2936,36],[4,2691,2907,43],[5,2712,2924,23],
    [1,3335,2345,64,41],[5,3367,2328,27],[3,3540,2366,58],[6,3568,2394,24],[2,3661,2446,44],
    [1,3817,2481,64,-22],[5,3784,2486,31],[3,3338,2480,49],[2,3519,2614,52],[5,3544,2612,33],
    [4,3691,2651,45,-42],[6,3670,2654,24],[3,3447,2716,52],[5,3476,2728,30],[1,3728,2774,64],
    [3,1960,2237,81,12],[5,1988,2280,31],[4,1951,2412,62],[6,1919,2436,26],[1,2214,2273,37],
    [1,4041,2069,61],[5,4076,2096,29],[4,4122,2203,52],[5,4092,2205,31],[3,3826,2195,34],
    [2,3031,3048,57],[5,3055,3066,27],[1,3256,3004,68],[6,3303,3024,36],[4,3211,2832,48],
    [4,2866,605,69],[10,2888,631,25],[8,3016,567,79],[2,3053,835,55],[7,2666,684,82],
    [4,3321,683,81],[8,3359,721,67],[3,3591,832,64],[10,3553,814,29],[1,3672,820,52],
  ];
  return group('districts', washes.map(row => wash(...row)).join('')
    + footpaths() + props('green', greenery) + officialCourt() + outskirts());
}

function outskirts() {
  const ridges = [[224,442],[1168,341],[2119,524],[3600,406],[4740,316],[5450,491],
    [248,4232],[932,3890],[1684,4159],[2180,3789],[589,4561],[1767,4669],[3912,3830],[4664,4220],[5422,3757]];
  const crags = ridges.map(([x,y], i) => {
    const side = i % 2 ? -1 : 1;
    return wash(4,x,y,650,392,side * 19,.4) + props('green', [
      [9,x,y,225 + i % 3 * 30,side * 19],[7,x + 145,y + side * 45,115,side * 28],
      [8,x - 132,y - side * 49,99],[10,x + 88,y + 101,72],[4,x + 158,y + 72,61,i * 27],
    ]);
  });
  return group('hills', crags.join('') + props('green', [
    [8,2385,3210,89],[10,2501,3440,57],[7,2931,3277,60],[4,3503,3381,69],[8,3735,3132,78],[5,3864,3418,53],
    [2,1639,1981,98],[5,1682,2021,57],[10,1499,2342,81],[8,1824,2559,98],
    [4,4248,2503,91],[10,4210,2448,64],[8,4668,2242,83],[5,4715,2269,43],
  ]));
}

function junctions() {
  const strips = [];
  for (const road of navigationRoads) {
    const major = road.kind === 'major';
    if (road.kind === 'alley') continue;
    for (const curve of road.curves) {
      for (let i = 1; i <= 6; i++) {
        const t = i / 7;
        const point = cubicPoint(curve, t);
        if (road.id === 'north-approach' && t > .5) break;
        const angle = bearing(point, cubicPoint(curve, t + .01));
        const side = i % 2 ? 1 : -1;
        const offset = (major ? 11 : 9) * side;
        const rad = angle * Math.PI / 180;
        strips.push(prop('ground', [0,7,6,4,3,8,1][i], point[0] - Math.sin(rad) * offset,
          point[1] + Math.cos(rad) * offset, i === 3 ? 35 : 22, angle));
        if (i % 3 === 1) strips.push(prop('ground', 2, ...point, 39, angle));
      }
    }
  }
  return group('crossings', strips.join('') + props('ground', [
    [1,3268,2195,27,-7],[5,3245,2207,17,4],[6,3295,2198,24],[4,3272,2176,17,-71],
    [8,2159,2329,19],[5,3852,2166,25],[1,3130,2878,29,-7],[4,3134,2891,23,87],
    [3,3352,1482,29],[5,3421,1482,21],[7,3312,2131,24,74],[5,2781,2796,18,-3],
  ]));
}

function gate({ id, width, height }) {
  const x = width / 2, y = height / 2;
  const sides = {
    'gate-north': [[4,-24,-74,15],[4,24,-74,15]],
    'gate-east': [[2,58,-68,32,4],[4,-42,58,18],[3,36,62,24],[6,-37,-62,25,-4]],
    'gate-south': [[2,47,68,33,-4],[3,-34,-62,28],[5,-59,59,31,16],[4,44,-61,17]],
    'gate-west': [[2,-50,64,32,-8],[4,41,59,16],[4,-41,-59,16],[6,29,-61,28,8]],
    'jincheng-gatehouse': [[2,-68,69,43],[3,-52,-68,35],[5,63,70,32,-7],[6,54,-68,38]],
  };
  return group(id, (id === 'gate-north' ? '' : wash(2,0,0,width * 1.65,height * 2.1,0,.85))
    + props('ground', [[1,1,y + 5,30],[6,2,-y - 11,29],[5,x + 5,-y,28]])
    + props('gate', sides[id]));
}

// Keep a stone coping on the outward edge of each wall. The uneven wash and
// groups of worn stones are anchored to the segment rather than a global tile.
function wall({ id, geometry }) {
  const ring = geometry.points;
  const [a,b,c,d] = ring, facing = bearing(a,b);
  const count = Math.max(2, Math.round(Math.hypot(b[0]-a[0], b[1]-a[1]) / 98));
  const clip = `city-stone-${id}`;
  const blocks = [];
  for (let i = 0; i < count; i++) {
    const t = (i + .5) / count;
    const outer = mix(a,b,t), inner = mix(d,c,t);
    const p = mix(outer,inner,.48 + (i % 3) * .07);
    blocks.push(wash(i % 3 === 2 ? 4 : 1,...p,140,98,Math.round(facing),i % 2 ? .34 : .49));
    const wear = mix(p, mix(a,b,Math.min(1, t + (i % 2 ? -.08 : .08))), .28);
    if (i % 3 !== 1) blocks.push(prop('ground', [3,5,1,6,8][(id.length + i) % 5],...wear,22 + i % 4 * 5,facing + i * 29));
    const offset = mix(outer,inner,.11);
    blocks.push(prop('gate',1,...offset,32 + (i % 3) * 4,facing));
  }
  const path = [mix(a,d,.19),mix(b,c,.19)];
  return group('battlements', `<clipPath id="${clip}"><polygon points="${ring.join(' ')}"/></clipPath>
    <g clip-path="url(#${clip})">
      <path d="M${path.join(' L')}" fill="none" stroke="#584931" stroke-width="7" opacity=".23"/>
      ${blocks.join('')}
    </g>`);
}

function yard({ id, category, width, height }) {
  const n = Number(id.slice(-2));
  const x = Math.round(width * .34), y = height / 2 + 9;
  const garden = (kind, spots) => group(category, props(kind, spots));
  switch (category) {
    case 'temple':
      return garden('official', [[1,0,93,31],[2,-44,96,17],[2,44,96,17],[3,28,101,12],
        [4,-26,98,15],[8,83,-27,26,96],[6,84,6,18]]);
    case 'yamen':
      if (id === 'yamen-main-hall' || id === 'yamen-rear-hall') {
        return garden('official', [[1,0,y,43],[2,-52,y,23],[2,52,y,23],[6,-29,y,14],[6,29,y,14]]);
      }
      return garden('official', id === 'yamen-gate'
        ? [[6,-24,y-6,15],[6,24,y-6,15],[2,-51,-y,16],[2,51,-y,16]]
        : [[7,-x,y,22,3],[5,x,y,18,12]]);
    case 'barracks':
      return garden('military', [
        [[1,-x,y+3,32,-3],[2,x,y-2,24,3],[5,x-27,y-2,15,-8]],
        [[3,-x+20,y,41,2],[5,-x-14,y+2,17,-6]],
        [[4,x-5,y,27,13],[2,-x,y+8,32,-2],[2,-x+36,y+8,32,-2]],
        [[5,x-19,y,21,5],[1,x+13,y+6,30,2]],
        [[4,-x,y,25,-20],[3,x-6,y+5,44,6],[5,x-38,y,15,-5]],
        [[2,-x,y+6,27,4],[3,x,-y,38,6]],
      ][n-1]);
    case 'granary':
      return garden('supply', [
        [[1,-x,y,23,7],[2,x,y,18,-7],[3,x-19,y,14,6]],
        [[4,-x+10,y-2,23,-3],[2,-x+33,y,16,5]],
        [[3,-x+8,y,22,-9],[3,-x+30,y+4,19,2],[1,x-6,y+7,32]],
        [[2,-x,y-1,21,-7],[4,-x+18,-y,24,9]],
        [[4,-x+22,-y-8,30,19],[2,x-19,y,21,-6]],
        [[1,-x,-y,25,-3],[8,-x+27,-y,23,4]],
      ][n-1]);
    case 'stable':
      return garden('supply', [[5,-x,y,39],[6,-x+24,y,16],[7,x,y,28,4],[8,x-32,y,25,-3]]);
    case 'workshop':
      return garden('military', [[n % 2 ? 6 : 7,-x,y+1,26,4],[8,-x+21,y,15,4],
        [9,x,y,23,-12],[10,x-21,y+3,14,8]]);
    case 'market-office':
      return garden('official', [[1,0,y,25],[7,x,y,21],[5,-x,y,15]]);
    case 'market':
      return garden('ground', [[[5,9,y,18,-3]],[[8,-18,y+4,16,40]],[[1,-6,y,25,13]],[],
        [[6,2,y+4,14,7]],[[3,-5,y,21,18]],[[7,16,-y,22,-23]],[[5,0,y,17,-4]],
        [[1,7,y,17,56]],[[8,-12,y+2,19,-41]]][n-1]);
    case 'residence':
      return garden('home', [[(n - 1) % 12 + 1,-x,n === 14 ? -y : y,19,n % 2 ? -4 : 6],
        [(n + 3) % 12 + 1,x,y+1,17,n % 3 * 5],[(n + 7) % 12 + 1,x-16,y,11,-7]]);
    default:
      return '';
  }
}

// Fields are destructible and drawn later than the base roads. Cut only the
// paint, retaining both the original field hit polygon and the road centerline.
function easternRoadCutout() {
  const road = navigationRoads.find(r => r.id === 'east-country-road');
  const edge = dy => `M${[road.curves[0][0][0], road.curves[0][0][1] + dy]} ` +
    road.curves.map(curve => 'C' + curve.slice(1).map(([x,y]) => [x,y+dy]).join(' ')).join(' ');
  return `<clipPath id="city-east-verge"><path clip-rule="evenodd" d="M0 0H6000V5000H0Z ${edge(-10)}V0H3915Z ${edge(10)}V0H3915Z"/></clipPath>`;
}

function field({ id, geometry }, surface, decorations = '') {
  const [a,b,c,d] = geometry.points;
  const pos = (s,t) => mix(mix(a,b,s),mix(d,c,s),t);
  const hedges = [];
  const tones = ['#b7a469','#8d9b61','#c3ae6b','#778c69','#ac9359'];
  const angle = bearing(a,b);
  const east = id.includes('east'), river = id.endsWith('river');
  const columns = east ? [0,.24,.45,.62,.84,1] : [0,.27,.47,.76,1];
  for (let i = 0; i < columns.length - 1; i++) {
    const rows = (i + Number(river)) % 2 ? [0,.41,1] : [0,.31,.7,1];
    for (let j = 0; j < rows.length - 1; j++) {
      const s = columns[i], t = rows[j], u = columns[i+1], v = rows[j+1];
      const ring = [pos(s,t),pos(u,t),pos(u,v),pos(s,v)];
      const center = pos((s+u)/2,(t+v)/2);
      const variant = (i * 3 + j + id.length + Number(east)) % tones.length;
      const tone = tones[variant];
      hedges.push(`<polygon points="${ring.join(' ')}" fill="${tone}" opacity=".48" stroke="#cdb68a" stroke-width="5"/>`);
      if (variant !== 2) hedges.push(prop('farm',3,...center,124 + variant * 12,angle + (variant === 1 ? 90 : 0)));
      else hedges.push(wash(4,...center,240,205,angle,.8));
      if ((i + j) % 2 === 0) {
        hedges.push(prop('farm',1 + (i % 2),...pos(s + .035,t + .08),49,angle + i * 13));
      }
    }
  }
  for (const [i, t] of [.16,.34,.67,.84].entries()) {
    hedges.push(prop('farm',4,...pos(t,.95),106,angle));
    hedges.push(prop('green',i % 2 ? 2 : 5,...pos(t,.06),61,angle + i * 17));
  }
  const content = surface + group('fields', hedges.join('') + decorations);
  return id === 'field-east-river' ? `<g clip-path="url(#city-east-verge)">${content}</g>` : content;
}

function waterfront() {
  // Follow the same cubic bank coordinates as the water artwork. Leave the
  // pontoon crossing and its existing landing clear.
  const banks = [
    [[0,846],[650,775],[1180,1005],[1800,910]],
    [[1800,910],[2350,826],[2800,758],[3348,868]],
    [[3348,868],[3890,976],[4310,712],[4895,780]],
    [[4895,780],[5380,838],[5650,718],[6000,760]],
    [[6000,1242],[5510,1178],[5230,1325],[4705,1253]],
    [[4705,1253],[4200,1182],[3855,1392],[3330,1292]],
    [[3330,1292],[2850,1200],[2470,1290],[1950,1392]],
    [[1950,1392],[1360,1505],[690,1228],[0,1322]],
  ];
  const shore = [];
  for (const [bank, curve] of banks.entries()) {
    for (let i = 1; i < 11; i++) {
      const t = (i + [-.29,.23,-.11,.36,-.35,.06][(i+bank) % 6]) / 11;
      const p = cubicPoint(curve,t);
      if (p[0] > 3310 && p[0] < 3720) continue;
      const angle = bearing(p,cubicPoint(curve,t + .025));
      const sign = bank < 4 ? -1 : 1;
      shore.push(wash(5,...p,215,81,Math.round(angle),.72));
      const variant = (i * 5 + bank) % 7;
      if (variant !== 1) shore.push(prop('farm',5 + variant % 2,p[0],p[1] + sign * (variant + 3),25 + variant * 6,angle + variant * 6));
      if (variant === 2 || variant === 5) shore.push(prop('green',8,p[0]+35,p[1] + sign * 25,variant === 2 ? 72 : 39,angle));
    }
  }
  return group('riverbank', shore.join('') + props('river', [
    [1,3354,914,79,21],[2,3394,877,18],[3,3403,823,28,-35],[4,3383,820,16],
    [1,3575,954,67,-11],[2,3544,888,17],[2,3475,1367,16],[4,3597,1368,15],
    [1,3834,1278,72,7],[3,3816,1350,29,7],[2,3848,1313,17],
  ]));
}

function deck() {
  const seams = [], glints = [];
  // The original bridge image is stretched to match the authoritative deck.
  // Trace fine board ends over it, leaving its side boats and rails unobscured.
  for (let i = 0; i < 51; i++) {
    const y = 832 + i * 10.25;
    const offset = [0,-1,1,0,2,-2,1][i % 7];
    seams.push(`M3479 ${y}l58 ${offset}m-55 2h3m48 0h2`);
    glints.push(`M3480 ${y+1}l56 ${offset}`);
  }
  return group('bridge-deck', `<g fill="none" stroke-linecap="round" class="city-mid">
      <path d="${seams.join('')}" stroke="#342617" stroke-width=".7" opacity=".53"/>
      <path d="${glints.join('')}" stroke="#e2c599" stroke-width=".55" opacity=".48"/>
    </g>` + props('river', [[2,3477,843,15],[2,3539,898,14],[2,3477,1138,16],[2,3539,1328,17]]));
}

export function createCityArt() {
  return {
    resources: Object.values(atlas).flat(), definitions: definitions + easternRoadCutout(), gate, wall, field, yard, contact,
    districts: districts(), junctions: junctions(), waterfront: waterfront(), deck: deck(),
  };
}
