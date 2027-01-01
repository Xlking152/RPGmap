// Authoring recipes are data, never executable instructions from a map.
// The same records feed the local editor, the offline builder and AI tools.
// Footprints are in metres. Scale of a source PNG is not a collision rule.
import finish from '../../素材库/七图外观.json' with {type:'json'};
import lamps from '../../素材库/酒馆灯具.json' with {type:'json'};
import crypt from '../../素材库/密室石门.json' with {type:'json'};
import gate from '../../素材库/山隘升降闸.json' with {type:'json'};
import veil from '../../素材库/神殿嵌石屏.json' with {type:'json'};

const natural='neutral-nature', east='song-east', west='classic-fantasy';
const recipes=[];
const ground=(terrain,other={})=>({kind:'ground',terrain,...other});
function define(id,name,group,theme,item,info,files,extra={}) {
  recipes.push({id,name,group,theme,item,info,files,...extra});
}
const paint=(texture,ruin)=>({texture,...(ruin && {ruin})});
const inn='l1-inn',house='l1-grey-tile',forest='l1-forest',wharf='l1-wharf';

for(const [id,label,m,ruin,theme,thickness] of [
  ['kit-slate','灰青砖墙','brick','l1-rampart',east,.45],['kit-beam','朱漆木墙','wood',house,east,.35],
  ['kit-palisade','缚索木栅','wood',forest,natural,.35],['kit-marble','回纹石墙','stone','l1-marble',west,.6],
  ['map-wall-stone','砌石墙','stone','l1-keep',natural,.55],['map-wall-wood','铁箍木墙','wood',inn,west,.4],
  ['map-wall-brick','红砖墙','brick','l1-brick-house',west,.45],['map-wall-metal','铆铁墙','metal','L1-02',west,.35],
])define(id,label,'建筑',theme,{kind:'wall',material:m,thickness},'沿线铺设 · 挡路及视线',paint(id,ruin));

for(const [prefix,t,door,win] of [
  ['kit-song',east,'朱漆铜环门','朱木格窗'],['kit-iron',west,'铆铁堡门','铁框玻璃窗'],['oak',natural,'橡木双扇门','木板窗'],
]){
  const name=k=>prefix+'-'+k;
  define(name('door'),door,'门窗',t,{kind:'door',open:false,width:1.5},'贴墙对齐 · 开启后可通行与观察',
    {texture:name('door'),alternate:name('sill'),leaf:name('leaf')});
  define(name('shutters'),win,'门窗',t,{kind:'window',open:false,width:1.5},'贴墙对齐 · 打开窗板后可观察、翻窗',
    {texture:name('shutters'),alternate:name('glass')});
}

for(const [door,name,info] of [
  [crypt,'密室石门','石面双扇 · 开启与打毁后可通行和观察 · 沿用门的规则'],
  [veil,'神殿嵌石屏','日轮石屏沿固定滑轨向右收起 · 沿用门的规则'],
  [gate,'山隘升降闸','整片栅闸向上收起 · 固定导槽 · 沿用门的规则']
]){
  const {closed:texture,open:alternate,leaf,broken:ruin}=door.states;
  define(texture,name,'门窗',west,{kind:'door',open:false,width:Math.max(...door.rectMeters.slice(2)),
    ...(door.lift && {lift:true}),...(door.slide && {slide:true})},
    info,{texture,alternate,...(leaf && {leaf}),ruin});
}

for(const [k,name,theme] of [['oak','橡木梯',west],['rose','朱漆木梯',east],['stone','石阶',natural]]){
  const id='kit-stair-'+k;
  define(id,name,'交通',theme,{kind:'stair',width:1.5,rise:'straight',returnGap:.3},
    '楼梯 · 拖向上层出口，请在楼板上留出通道',{texture:id,alternate:id+'-down'});
}

for(const [id,name,theme,preset,bright,mountHeight,size,color] of [
  ['kit-campfire','石圈篝火',natural,'campfire',9,.45,1.4,'#ffaf4f'],
  ['kit-coals','铜炭盆',east,'campfire',3,.55,.95,'#fb883c'],
  ['kit-palace','朱木宫灯',east,'lamp',6,1.8,.85,'#ffd08a'],
  ['kit-lantern','油灯',west,'lamp',4,1,.65,'#ffd98c'],
  ['kit-torch','壁挂火把',west,'flame',6,1.8,.75,'#ffac52'],
  ['kit-candles','蜂蜡烛台',west,'flame',1.5,.85,.5,'#ffcf82'],
  ['cf-l4-candelabra-torch','锻铁多头烛台',west,'flame',6,.8,1.2,'#ffb357'],
  ['v4-l4-beacon','航标与烽火铜盆',west,'campfire',6,.8,1.5,'#ff9843'],
  ['v4-l4-votive','神殿青焰供灯',west,'lamp',3,.8,1.5,'#88efd7'],
]){
  define(id,name,'光源',theme,{kind:'light',preset,bright,dim:bright*2,mountHeight,size,color,lit:true},
    '强光 '+bright+' 米 · 微光 '+bright*2+' 米 · 可熄灭',{texture:id,alternate:id+'-off'});
}

function stamp(id,name,theme,group,terrain,width,height,ruin,extra={}){
  const help=terrain==='tree'?'仅树干阻挡通行与视线':terrain==='bridge'?'桥上可走 · 架设于水面':'可穿行 · 不遮挡视线';
  define(id,name,group,theme,ground(terrain,{textureMode:'contain',...extra}),help,paint(id,ruin),{stamp:[width,height]});
}
for(const [id,name,w,h] of [['L4-03A','绳栏木桥',6,2.32],['L4-03B','石拱桥',6,2.59],['v4-l4-wharf','桩木栈桥',9,2.7]]){
  stamp(id,name,natural,'交通','bridge',w,h,id==='L4-03B'?'l1-keep':wharf);
}
for(const [id,name,w,trunk] of [
  ['L4-04A','阔叶树 · 甲',4.5,.6],['L4-04B','阔叶树 · 乙',4,.55],['L4-04C','苍松',3.75,.55],
  ['kit-snag','枯枝老树',4.5,.65],
])stamp(id,name,natural,'花木','tree',w,w,forest,{trunk});
for(const [id,name,w,h] of [
  ['kit-tent','麻布行帐',3.5,3.5],['kit-pavilion','青布方帐',4,4],['kit-logs','束薪与手斧',1.4,1.4],
  ['kit-rock','青苔石丛',2,2],['kit-reeds','香蒲草',1.4,1.4],['kit-flowers','野花丛',1.2,1.2],
  ['kit-stumps','老树桩',1.8,1.8],['kit-fern','野蕨',1.25,1.25],
  ['L4-04D','低灌木 · 甲',1.8,1.8],['L4-04E','低灌木 · 乙',2.2,2.1],['L4-04F','林下蕨丛',1.5,1.4],
  ['L4-02C','断柱底座',1.5,1.5],['L4-02D','倒塌石柱',3,1.85],
])stamp(id,name,natural,/帐|薪|石|柱/.test(name)?'营地':'花木','prop',w,h,/柱|石/.test(name)?'l1-scree':forest);

for(const [theme,base,ruin,rows] of [
  [east,'se-l4-song-',house,[
    ['baxian-table','八仙桌与四凳',2.4,2.4],['bed-carved','雕花拔步床',3,2.25],['screen-altar','漆画屏风供桌',3,1.2],
    ['tea-counter','茶肆柜台',3.75,1.5],['wardrobe-bookshelf','衣柜与博古架',2.6,1.3],['woven-mat-round','圆编草席',3.2,3.2],
  ]],
  [west,'cf-l4-',inn,[
    ['bed-single-inn','旅店单人床',1.15,2.3],['bed-double-noble','雕花双人床',2.6,2.6],
    ['bookshelf-oak','橡木书架',2,1],['desk-alchemist','炼金书桌',2.5,1.25],['banquet-table-long','橡木宴桌',4.5,1.5],
    ['chest-ironbound','铁箍宝箱',1.15,1.15],['tavern-bar-counter','酒馆吧台',4,1.5],
    ['tavern-rug-crimson','红纹地毯',3.6,2.03],['tavern-stool-wood','橡木圆凳',.7,.7],
    ['weapon-rack','兵器架',2,1],['tavern-hearth-stone','石砌壁炉',2.5,1.56],['fur-rug-bear','兽皮毯',2.3,2.3],
    ['nightstand-candle','烛台床头柜',1,1],
  ]],
  [natural,'',wharf,[['L4-05E','酒馆桌椅',3.1,2],['L4-05F','木桶组',1.6,1.7],
    ['v4-l4-freight','橡木货箱',1.4,1.4],['v4-l4-spices','香料篮',1.4,1.4],['v4-l4-tarpaulin','蓝布货垛',3,2]]],
])for(const [k,name,w,h] of rows)stamp(base+k,name,theme,'陈设',/桌与|桌椅|宴桌/.test(name)?'table':'prop',w,h,ruin);

// 城南陈设按实物米数放置。茶肆屋顶独立揭顶，无额外墙体、光源或交互。
for (const [key,name,w,h] of [
  ['tea','青瓷茶案',1.32,1.34],
  ['meal','点心食案',1.72,1.34],
  ['seat','藤面圆凳',0.52,0.56],
  ['tins','茶叶与锡罐',1.02,0.79],
  ['jars','陶瓮与酱坛',1.18,1.16],
  ['fruit','竹篮鲜柿',0.7,0.71],
  ['line','庭院晾架',2.15,1.75],
  ['hob','灰石铁锅灶',1.42,1.46],
  ['grain','粟米粮台',1.62,1.5],
  ['freight','麻绳货垛',1.73,1.68],
  ['bench','修造工具案',2.04,1.68],
  ['hay','马厩饲槽',2.16,1.46],
  ['censer','香炉供案',1.79,1.6],
  ['desk','文案笔砚',2.04,1.62],
  ['hawser','缆绳与系桩',1.48,1.28],
  ['arms','营中枪架',1.84,1.96],
  ['lion','镇阶石狮',1.07,1.38],
  ['incense','三足铜炉',1.38,1.43],
  ['drum','朱漆战鼓',1.23,1.35],
  ['apricot','庭前杏花',4.18,4.39],
  ['cypress','庭柏树冠',3.83,3.86],
  ['skiff','河岸木舟',1.68,4.88],
  ['silk','彩帛布案',1.87,1.57],
  ['money','铜钱衡案',1.62,1.5],
  ['logs','修造木料',1.91,1.85],
]) stamp('kit-bazaar-'+key,name,east,'陈设','prop',w,h,house);
define('kit-bazaar-roof','红幌茶肆庑顶','建筑',east,ground('roof'),'独立屋顶 · 需要楼板',paint('kit-bazaar-roof',house));

// New stamps are visual components. Existing tactical rules come from
// the source map, never from the name or footprint of an illustration.
for(const {id,name,type,size:[w,h]} of finish.art) {
  if(type==='roof') define(id,name,'建筑',west,ground('roof'),'独立屋顶 · 需要楼板',paint(id,inn));
  else stamp(id,name,west,type==='bridge'?'交通':'陈设',type,w*1.5/128,h*1.5/128,
    /石|坡|莲|星盘|墙|堤|碎柱/.test(name)?'l1-scree':wharf);
}

for(const [id,label,theme,terrain,ruin,settings,info] of [
  ['L2-01','草地',natural,'grass','l1-meadow'],['L2-02','土路',natural,'road','l1-mound'],
  ['kit-sand','细沙地',natural,'surface','l1-sand'],['kit-snow','积雪地',natural,'surface','l1-scree'],
  ['kit-marsh','沼泽',natural,'mud','l1-mud'],['map-mire','车辙湿泥',natural,'mud','l1-mud'],
  ['L2-04','溪水',natural,'pond','l1-mud',{waterLevel:0},'地表水体 · 可在上方架桥'],
  ['kit-lava','熔岩池',natural,'pond','l1-scree',{liquid:'lava',waterLevel:0},'地表流体 · 伤害由主持人裁定'],
  ['v4-l2-quay','湿石岸路',natural,'paving','l1-paving'],
  ['v4-l2-basalt','暗青石道',west,'paving','l1-paving'],['map-ashlar','方石路',west,'paving','l1-paving'],
  ['se-l2-song-interior-brick-floor','青砖地',east,'brick','l1-paving'],
  ['cf-l4-wood-plank-floor','橡木地板',west,'planks',inn],['map-debris','碎石坡',natural,'rubble','map-debris'],
  ['se-l4-song-roof-grey-tile-cutout','灰青瓦屋顶',east,'roof',house],
  ['cf-l4-tavern-roof-cutout','旅店木瓦屋顶',west,'roof',inn],
  ['kit-crystal','冰棱覆面',west,'surface','l1-scree',{},'仅地表外观 · 无墙体阻挡'],
  ['kit-mist','瘴雾覆面',west,'surface',null,{},'仅地表外观 · 不遮挡视野'],
  ['kit-acid','酸池覆面',west,'surface',null,{},'仅地表外观 · 不自动扣血'],
  ['kit-web','蛛网地面',west,'surface',null,{difficult:true},'困难地形 · 不自动施法'],
]){
  const group=terrain==='roof'?'建筑':terrain==='pond'?'水域':theme===west&&id.startsWith('kit-')?'环境覆面':'地表';
  define(id,label,group,theme,ground(terrain,settings),info || (terrain==='roof'?'独立屋顶 · 需要楼板':
    ['mud','rubble'].includes(terrain)?'填充轮廓 · 困难地形':'填充轮廓'),paint(id,ruin));
}

for(const [id,name,theme,texture,ruin] of [
  ['floor-song','青砖楼板',east,'se-l2-song-interior-brick-floor',house],
  ['floor-oak','橡木楼板',west,'cf-l4-wood-plank-floor',inn],
  ['floor-quay','岸石平台',natural,'v4-l2-quay',wharf],
])define(id,name,'建筑',theme,ground('slab'),'楼板可承重 · 可生成楼层',paint(texture,ruin));

for(const [kind,name,preview,info] of [
  ['fire','火场','map-embers','进入提示主持人裁定'],['oil','油面','map-pitch','进入提示主持人裁定'],
  ['ice','青冰','map-frost','进入提示主持人裁定'],['rubble','碎石区','map-debris','困难地形'],
  ['difficult','泥泞区','map-mire','困难地形'],['stoneWall','石墙','map-ashlar','沿轮廓生成 · 挡路及视线'],
  ['fireWall','火墙','map-embers','沿轮廓生成 · 穿越提示裁定'],['waterWall','水墙','map-torrent','沿轮廓生成 · 可修改遮挡'],
]){
  const gm=['fire','oil','ice','fireWall'].includes(kind);
  define('field-'+kind,name,'持续效果',null,ground('field',{effect:{kind,duration:'permanent',source:'地图',
    ...(gm?{consequence:'gm',when:['enter']}:{})}}),info+' · 可改规则',{}, {preview});
}

// Keep catalogue references symbolic here. Only images selected by the user
// become content-addressed resources in a portable authoring document.
// The original theme-independent suggestions are pairs of images only.
// They need not match a prefab's rules, footprint or choice of debris.
const pairings = {
  stone:['map-wall-stone','l1-keep'], wood:['map-wall-wood','l1-inn'], cliff:['L2-03','l1-scree'],
  brickWall:['map-wall-brick','l1-rampart'], metal:['map-wall-metal','L1-02'],
  grass:['L2-01','l1-meadow'], road:['L2-02','l1-mound'], mud:['map-mire','l1-mud'],
  paving:['v4-l2-basalt','l1-paving'], brick:['se-l2-song-interior-brick-floor','l1-rampart'],
  planks:['cf-l4-wood-plank-floor','l1-inn'], bridge:['cf-l4-wood-plank-floor','l1-wharf'],
  slab:['cf-l4-wood-plank-floor','l1-inn'], roof:['se-l4-song-roof-grey-tile-cutout','l1-grey-tile'],
  hill:['L2-01','l1-mound'], depression:['v4-l2-quay','l1-mud'], pond:['L2-04','l1-mud'],
  platform:['v4-l2-quay','l1-paving'], rubble:['map-debris','map-debris'],
  tree:['L4-04A','l1-forest'], table:['L4-05E','l1-inn'],
};

// A themed suggestion takes precedence. Never import its rules into an
// existing item, especially a light with a custom radius or a locked prop.
const styles={
  [east]:{roof:'se-l4-song-roof-grey-tile-cutout',slab:'floor-song',table:'se-l4-song-baxian-table',
    brickWall:'kit-slate',wood:'kit-beam',stair:'kit-stair-rose',door:'kit-song-door',window:'kit-song-shutters',
    lamp:'kit-palace',campfire:'kit-coals',paving:'se-l2-song-interior-brick-floor'},
  [west]:{roof:'cf-l4-tavern-roof-cutout',slab:'floor-oak',table:'cf-l4-banquet-table-long',stair:'kit-stair-oak',
    door:'oak-door',window:'oak-shutters',brickWall:'map-wall-brick',lamp:'kit-lantern',flame:'kit-torch'},
  [natural]:{wood:'kit-palisade',table:'L4-05E',stair:'kit-stair-stone',lamp:'kit-lantern',
    door:'oak-door',window:'oak-shutters',roof:'cf-l4-tavern-roof-cutout',slab:'floor-oak'},
  any:{lava:'kit-lava',stair:'kit-stair-oak',lamp:'kit-lantern',flame:'kit-candles',campfire:'kit-campfire'},
};
for(const [theme,roles] of Object.entries(styles)) for(const [role,id] of Object.entries(roles)) {
  const p=recipes.find(row=>row.id===id);
  (p.match??={})[theme]=role;
}
// A linked lamp can switch the illustration of an existing prop. Keep that
// companion out of files so a plain stamp never spawns a light or an extra image.
for (const p of recipes) {
  const off=lamps.pairs[p.files.texture]?.offId;
  if (off && p.item.kind==='ground') p.unlit=off;
}
export const mapPrefabs=recipes;
export const prefabImages=new Set(recipes.flatMap(p=>[p.preview,p.unlit,...Object.values(p.files)].filter(Boolean)));

export function attachPrefabs(items) {
  const byId=new Map(items.map(it=>[it.id,it]));
  for(const key of prefabImages) if(!byId.has(key)) throw new Error('缺少预制素材 '+key);
  for(const p of recipes) {
    const entry=byId.get(p.preview || p.files.texture);
    if(p.unlit) byId.get(p.unlit).companion=true;
    (entry.prefabs??=[]).push(p);
  }
  for(const p of recipes) for(const key of p.item.kind==='door' ? ['alternate','leaf','ruin'] : ['alternate','leaf']){
    if(p.files[key]) byId.get(p.files[key]).companion=true;
  }
  // Keep the pair discoverable if one of its images is missing locally.
  for (const [role,ids] of Object.entries(pairings)) {
    const files=paint(...ids);
    for (const id of new Set(ids)) {
      const entry=byId.get(id);
      if (entry) (entry.fills??={})[role]=files;
    }
  }
  return items;
}
