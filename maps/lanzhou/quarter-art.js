// Export-only paint, in local coordinates for destructible objects. All new
// surfaces use the existing near/mid zoom thresholds and contact shadow.
const quarters = ['watch', 'market', 'court', 'camp', 'trades', 'home', 'quay', 'wild'];
const asset = (name, n) => `assets/quarters/${name}-0${n}.webp`;

const sentries = {
  'gate-north': [[1,61,78,31,2],[4,-47,84,29,-6],[3,41,65,13]],
  'gate-east': [[2,63,76,34],[4,-74,-66,38,5],[3,-66,64,19]],
  'gate-south': [[1,87,69,38,-3],[3,68,-68,21],[4,-49,85,28]],
  'gate-west': [[2,-58,-79,31],[1,77,-73,34,4],[4,39,73,33]],
  'jincheng-gatehouse': [[1,100,78,42],[2,-92,-85,45],[4,28,81,29],[3,-34,79,23]],
};

const courts = {
  'yamen-main-hall': [[1,0,77,30],[2,-88,63,24],[2,88,63,24]],
  'yamen-rear-hall': [[1,0,72,32],[2,-78,52,17],[2,78,52,17]],
  'yamen-gate': [[4,-43,32,24],[4,43,32,24]],
  'chenghuang-temple-compound': [[3,0,18,16],[2,-88,54,20],[2,88,54,20],[4,-86,-23,36,89]],
};

// Shops face uneven lanes. Keep their wares away from the centre and leave
// the gap at the temple open instead of repeating a stall on every roof.
const shops = [
  [[4,64,18,32,5],[1,59,40,19,-7]], [[2,-57,41,15],[3,14,43,20,2]],
  [[1,-17,41,22,5],[1,-38,44,17,-8]], null, [[3,-57,30,21,-6],[2,-41,42,13]],
  [[4,-59,-4,27,-9],[3,-59,18,16,2]], [[1,31,43,21,-2]],
  [[3,4,37,19]], [[4,-6,-41,27,5]], [[2,17,38,15]],
];

const camp = [
  [[1,-54,-57,44,-4],[4,-19,-51,18]], [[2,14,44,32,4],[4,42,46,19,3]],
  [[3,-55,-53,35,12]], [[4,69,47,20],[2,39,46,26]],
  [[1,16,55,42,-3]], [[3,-47,-46,31,-9],[4,46,44,23,4]],
];

const homes = [
  [3,22,44,17],[2,-21,-53,31,4],[4,0,-45,22],[3,-12,-51,19],
  [1,-9,56,43,-4],[2,2,44,27,-6],[3,-5,-48,22],[1,-5,54,42,6],
  [4,-8,43,20],[3,0,-45,17],[2,24,-46,29,-4],[1,-7,56,39,-2],
  [4,-1,48,18,6],[2,-33,-41,28,5],[1,-5,-55,41,3],[3,3,48,21],
  [4,-4,39,16],[2,-14,45,31,-8],
];

export function withQuarterArt(base) {
  function paint(name, spots) {
    if (!spots) return '';
    const parts = spots.map(([id,x,y,size,angle=0]) => {
      const level = size < 23 ? ' city-small' : size < 48 ? ' city-mid' : '';
      const shadow = name === 'court' && id === 1 ? '' : base.contact(x,y,size,size,level);
      return shadow + `<image href="${asset(name,id)}" class="quarter-prop${level}" transform="translate(${x} ${y}) rotate(${angle})" x="${-size/2}" y="${-size/2}" width="${size}" height="${size}"/>`;
    });
    return `<g class="city-art" data-quarter="${name}">${parts.join('')}</g>`;
  }
  function yard(feature) {
    const { category, id } = feature;
    const index = Number(id.slice(-2)) - 1;
    if (courts[id]) return paint('court', courts[id]);
    if (category === 'market') return paint('market', shops[index]);
    if (category === 'barracks') return paint('camp', camp[index]);
    if (category === 'residence') return paint('home', [homes[index]]);
    if (category === 'granary') return paint('trades', [[index%2 ? 4 : 1,index === 1 ? -51 : 6,index === 1 ? -42 : 42,21,4]]);
    if (category === 'workshop') return paint('trades', [[3,index === 1 ? -41 : -9,-48,33,index*3-5]]);
    if (category === 'stable') return paint('trades', [[2,-16,45,27,-5],[4,10,49,20,2]]);
    return '';
  }
  const quay = paint('quay', [
    [4,3615,893,50,-8],[1,3674,914,90,12],[2,3608,855,27,8],[3,3643,864,29,-5],
    [4,3284,861,40,12],[1,3248,901,77,-19],[2,3260,826,28,-14],
    [1,3348,1254,76,21],[3,3367,1320,34,7],[2,3386,1343,30,14],
    [4,3771,1309,53,-5],[3,3732,1350,30,-12],[2,3778,1357,38,13],
  ]);
  const trees = paint('wild', [
    [1,2467,1669,62,5],[2,2548,1650,51,-2],[1,3074,1722,56,14],[1,3587,1960,42,-28],
    [2,2588,2448,58,9],[2,2864,2423,62,-12],[1,2843,2719,55,34],[1,2629,2661,53,-13],
    [2,2998,1951,57,7],[1,3097,1842,49,-8],[1,3286,2118,43,22],
    [1,3630,2351,50,-16],[2,3779,2440,48,6],[1,3304,2586,49,3],[1,3813,2704,52,12],
    [1,3292,805,40,18],[2,3659,707,68,-8],[4,3715,699,83,13],[1,3768,738,57,-9],
    [2,2863,831,61,-13],[4,3133,506,122,-5],[3,3919,782,86,8],
    [4,1066,3952,159,9],[2,1151,3977,85,22],[2,1579,4019,111,-24],
    [4,1928,4261,162,-26],[4,668,4326,134,9],[2,645,4467,106,12],
  ]);
  function field(feature, surface) {
    const [a,b,c,d] = feature.geometry.points;
    const east = feature.id.includes('east');
    const edge = east ? .65 : .22;
    const x = Math.round(a[0]+(b[0]-a[0])*edge), y = Math.round(a[1]+(b[1]-a[1])*edge);
    const grove = paint('wild', [[3,x,y+62,79,6],[2,x-64,y+64,68,-13],[1,x+51,y+73,44,12],
      [4,Math.round((d[0]+c[0])/2),Math.round((d[1]+c[1])/2)-72,68,-7]]);
    return base.field(feature, surface, grove);
  }
  return {
    ...base,
    resources: [...base.resources, ...quarters.flatMap(name => [1,2,3,4].map(id => asset(name,id)))],
    gate: feature => base.gate(feature) + paint('watch', sentries[feature.id]),
    yard: feature => base.yard(feature) + yard(feature),
    districts: base.districts + trees,
    waterfront: base.waterfront + quay,
    field,
  };
}
