import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderCanvas } from './v4-map-canvas.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const library = path.join(root, '素材库', 'classic-fantasy');
const light = (color, preset = 'normal') => ({ color, preset, brightCells: preset === 'weak' ? 2 : 4, dimCells: preset === 'weak' ? 4 : 8 });
// id, title, span, material, height in feet, sight, fixture
const subjects = [
  ['freight', '码头·橡木货箱', 2, 2, 'wood', 5, false],
  ['spices', '码头·香料货篮', 2, 2, 'fragile', 4, false],
  ['tarpaulin', '码头·蓝帆布货垛', 3, 2, 'wood', 8, true],
  ['cutter', '码头·红舷单桅艇', 8, 3, 'wood', 6, false],
  ['lighter', '码头·青舷驳船', 8, 3, 'wood', 6, false],
  ['capstan', '绞索铜盘', 2, 2, 'wood', 4, false],
  ['wharf', '码头·桩木引桥', 10, 3, 'wood', 0, false],
  ['parapet', '山隘·花岗石垛墙', 4, 1, 'stone', 12, true],
  ['mangonel', '山隘·重型弩床', 3, 3, 'wood', 6, false],
  ['beacon', '山隘·铜火盆', 1, 1, 'stone', 4, false, light('#ff9843')],
  ['lotus', '神殿·青玉莲柱', 2, 2, 'stone', 16, true],
  ['votive', '神殿·琉璃长明灯', 1, 1, 'fragile', 3, false, light('#88efd7', 'weak')],
  ['sunwheel', '神殿·日轮星盘', 6, 6, 'stone', 0, false],
  ['rosette', '神殿·赤铜嵌石', 2, 2, 'stone', 0, false],
];
const terrain = [
  ['quay', '码头·湿石岸路', 4, 4, true], ['basalt', '神殿·暗青石板', 4, 4, true],
  ['banner', '织金绛红长毯', 2, 5], ['kelp', '浅水浮萍与涟漪', 4, 2],
  ['rope', '码头·旧缆绳', 2, 2], ['scree', '山隘·砾石草簇', 4, 3],
  ['dust', '风蚀地表积尘', 5, 4], ['threshold', '磨蚀阶石', 4, 2],
  ['shore', '碎石河岸与浅浪', 4, 1], ['procession', '镶铜引道', 4, 1],
  ['grass', '道旁枯草与落叶', 4, 1], ['wake', '水面细浪与倒影', 6, 2],
];
const jobs = [];
for (const [key, title, w, h, material, height, sight, fixture] of subjects) {
  const bridge = key === 'wharf';
  for (const layer of bridge ? ['L4'] : ['L4', 'L3']) {
    const intact = layer === 'L4';
    const ruinId = 'v4-l3-' + key;
    jobs.push({ key, layer, w, h, meta: {
      id: 'v4-' + layer.toLowerCase() + '-' + key,
      purpose: title + (intact ? '' : '·破坏后'), material, materialTier: material,
      blocksMovement: intact && height > 0, blocksVision: intact && sight,
      blockingHeightFt: intact ? height : 0, bridgeOverWater: bridge, pairingMode: bridge ? 'none' : 'paired',
      ...(intact && !bridge ? { ruinAssetId: ruinId, ruinRef: ruinId } : {}),
      ...(intact && fixture ? { defaultLight: fixture } : {}),
    } });
  }
}
for (const [key, title, w, h, tile = false] of terrain) {
  jobs.push({ key, layer: 'L2', w, h, meta: {
    id: 'v4-l2-' + key, purpose: title, material: 'ground', materialTier: 'ground',
    blocksMovement: false, blocksVision: false, blockingHeightFt: 0, seamlessTile: tile, pairingMode: 'none',
  } });
}

// Orthographic sprites in world-aligned pixel coordinates. Edges and bevels
// face north-west. Each object has its own seed, so adding one never repaints another.
function paint(jobs) {
  const tau = Math.PI * 2;
  return jobs.map(({ key, layer, w, h, meta }) => {
    const canvas = document.createElement('canvas');
    const W = canvas.width = w * 128, H = canvas.height = h * 128;
    const c = canvas.getContext('2d', { willReadFrequently: true });
    const X = W / 2, Y = H / 2;
    let seed = 50831;
    for (const ch of meta.id) seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619);
    const r = (max = 1, min = 0) => {
      seed = Math.imul(1664525, seed) + 1013904223 | 0;
      return min + (seed >>> 0) / 4294967296 * (max - min);
    };
    const pick = values => values[Math.floor(r(values.length))];
    const repeat = (n, fn) => { for (let i = 0; i < n; i++) fn(i); };
    function grad(x, y, w, h, ...colors) {
      const gradient = c.createLinearGradient(x, y, x + w, y + h);
      colors.forEach((color, i) => gradient.addColorStop(i / (colors.length - 1), color));
      return gradient;
    }
    function draw(fill, stroke, width) {
      if (fill) { c.fillStyle = fill; c.fill(); }
      if (stroke) { c.strokeStyle = stroke; c.lineWidth = width; c.stroke(); }
    }
    function box(x, y, width, height, fill, stroke, size = 1, radius = 0) {
      c.beginPath(); c.roundRect(x, y, width, height, radius);
      draw(fill, stroke, size);
    }
    function circle(x, y, R, fill, stroke, size = 1, ry = R) {
      c.beginPath(); c.ellipse(x, y, R, ry, 0, 0, tau);
      draw(fill, stroke, size);
    }
    function poly(points, fill, stroke, size = 1) {
      c.beginPath(); points.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y));
      if (fill) c.closePath();
      draw(fill, stroke, size);
    }
    function local(x, y, angle, fn) {
      c.save(); c.translate(x, y); c.rotate(angle); fn(); c.restore();
    }
    function ring(n, fn, x = X, y = Y) {
      repeat(n, i => local(x, y, i / n * tau, () => fn(i)));
    }
    const dark = '#251f1a', gold = '#d5a861', light = '#f4d59a', iron = '#353d3f';
    const metal = (x, y, d) => grad(x-d, y-d, d*2, d*2, '#fff4bc', '#c48d47', '#805223', '#d1a152', '#3d3022');
    function disc(x,y,d) {
      circle(x+1, y+2, d+1, '#1b140f95');
      circle(x, y, d, metal(x,y,d), '#332517', Math.max(1,d*.08));
      circle(x-d*.27, y-d*.35, d*.27, '#ffeeaf92');
    }
    function stone(x,y,w,h,colors = ['#aaa899', '#77796f', '#4c514d']) {
      box(x,y,w,h,grad(x,y,w*.7,h*1.7,...colors),'#282d2d',2,Math.min(5,h*.12));
      poly([[x+2,y+h-4],[x+3,y+3],[x+w-3,y+2]],null,'#fff0c458',2);
      poly([[x+4,y+h-3],[x+w-3,y+h-3],[x+w-3,y+5]],null,'#191a1d66',3);
      repeat(w*h/550, () => {
        const px=x+r(w-6,4), py=y+r(h-4,3);
        poly([[px-2,py+1],[px,py-1],[px+3,py-1]],null,pick(['#27242035','#f8f2dc29']),r(3,.6));
      });
    }
    function plank(x,y,width,height,weathered = false) {
      const colors = weathered ? ['#aa997b','#81745e','#625449','#766554'] : ['#dfb678','#a27146','#794b29','#93643a'];
      c.save();
      box(x,y,width,height,grad(x,y,0,height,...colors),'#332417',1.8,1.5);
      c.clip();
      box(x,y,width,height,pick(['#32160028','#f6d99910','#1e354a17']));
      repeat(height*width/85, () => {
        const px=x+r(width), py=y+r(height);
        poly([[px-35,py+r(1.7,-1.7)],[px,py],[px+r(22,4),py+r(1,-1)]],null,
          pick(['#fdd69745','#321e1252','#2e180f3a']),r(1.9,.3));
      });
      repeat(width/130, () => {
        const px=x+r(width), py=y+r(height);
        circle(px,py,6,'#31190860','#321d1477',1,2);
        circle(px,py+1,12,null,'#311e1577',.8,4);
      });
      c.restore();
    }
    function beam(x1,y1,x2,y2,size,weathered = false) {
      const distance = Math.hypot(x2-x1,y2-y1);
      local(x1,y1,Math.atan2(y2-y1,x2-x1), () => {
        box(3,3-size/2,distance,size,'#25170866');
        plank(0,-size/2,distance,size,weathered);
        for (const inset of [size*.54, distance-size*.54]) disc(inset,0,Math.min(4,size*.15));
      });
    }
    function cable(x1,y1,x2,y2,thickness = 7) {
      const path = [[x1,y1],[x2,y2]];
      poly(path,null,'#2d2019',thickness+3);
      poly(path,null,'#b68f57',thickness);
      c.setLineDash([2,3]);
      poly(path,null,'#ffedb1',thickness*.65);
      c.setLineDash([]);
    }
    function spiral(x,y,radius) {
      const points = Array.from({length:250},(_,i) => {
        const a = i * .155, R = radius * (.1+i/280);
        return [x+Math.cos(a)*R, y+Math.sin(a)*R*.94];
      });
      poly(points,null,'#422715',radius/6);
      poly(points,null,'#bf9e65',radius/8);
      c.setLineDash([2.3,3.6]);
      poly(points,null,'#ffeeab',radius/11);
      c.setLineDash([]);
    }
    function looseRock(x, y, size, tint = 0) {
      local(x, y, r(tau), () => {
        const p = [[-1,-.3],[-.35,-.88],[.43,-.8],[1,-.2],[.62,.55],[-.22,.78],[-.92,.5]].map(([px,py]) => [size*px,size*py]);
        poly(p.map(([u,v]) => [u+size*.18, v+size*.27]),'#201e1b96');
        poly(p,pick(tint ? ['#4c5254','#6b6d68','#807c70','#938573'] : ['#8d8265','#706654','#c1b895','#7e7668']),'#342f2bc1',.9);
        poly([p[0],p[1],p[2],[0,-size*.3]],'#f2edcf74');
        poly([p[3],p[4],p[5],[0,size*.36]],'#17191875');
      });
    }
    function radial(x,y,diameter,inner,outer) {
      const p = c.createRadialGradient(x,y,0,x,y,diameter);
      p.addColorStop(0,inner); p.addColorStop(1,outer);
      circle(x,y,diameter,p);
    }
    c.lineJoin = 'round';
    if (layer === 'L3') {
      const lumber = meta.material === 'wood';
      local(X, Y, 0, () => {
        c.scale(X / Y, 1);
        radial(0,0,Y,'#1d1613f0','#39302700');
      });
      repeat(70*w*h, () => {
        const a=r(tau), d=Math.sqrt(r(.88));
        const x=X+Math.cos(a)*d*X, y=Y+Math.sin(a)*d*Y;
        looseRock(x,y,Math.min(y,H-y,x,W-x,r(8,1)),1);
      });
      repeat((lumber?5:12)*w*h, () => {
        const a=r(tau), d=Math.sqrt(r(.53));
        const x=X+Math.cos(a)*d*X, y=Y+Math.sin(a)*d*Y;
        if (lumber) local(x,y,r(tau), () => {
          const L=Math.min(y,H-y,x,W-x,r(64,10));
          poly([[-L,-6],[L*.85,-6],[L*.63,-3],[L,1],[L*.75,5],[-L,5]],
            grad(-L,0,2*L,2,'#382117','#8a6140','#4d2e1f'),'#251911',1.5);
          poly([[-L,-3],[L*.7,-4]],null,'#dfbb7755',1.6);
        });
        else looseRock(x,y,r(23,7),1);
      });
      if (['lotus','sunwheel','rosette','votive'].includes(key)) repeat(w*h*3, () => {
        const x=r(W*.8,W*.2), y=r(H*.8,H*.2);
        poly([[x-4,y],[x+5,y+2],[x+1,y+10]],'#366864',gold,1.4);
      });
    } else if (key === 'quay' || key === 'basalt') {
      const wet = key === 'quay';
      box(0,0,W,H,wet?'#444845':'#212529');
      const pitch = wet ? 32 : 64;
      for (let j=0; j<H/pitch; j++) {
        let x0 = -(j%2)*pitch*.6;
        const count = wet ? 8 : 4;
        const breaks = Array.from({length:count+1},(_,i) => i*(W/count)+x0+(i&&i<count ? r(pitch*.4,-pitch*.4) : 0));
        for (let i=0; i<count; i++) {
          const palette = wet ? ['#969484','#747871','#696b62'] : ['#666c67','#4c5353','#424b4a'];
          // Duplicate the very same clipped stone, including its chips.
          const start = seed;
          for (const dx of [0,W]) {
            seed = start;
            stone(dx+breaks[i],j*pitch,breaks[i+1]-breaks[i],pitch,palette);
          }
        }
      }
    } else if (key === 'spices') {
      repeat(9,i=>plank(4,4+27*i,248,26));
      for (const [x,y,color] of [[68,66,'#944221'],[185,69,'#c79e49'],[70,184,'#78853d'],[185,184,'#904225']]) {
        circle(x+6,y+7,56,'#180c0788');
        circle(x,y,55,'#472c1c','#291606',3);
        for(const rim of [48,52]) circle(x,y,rim,null,'#bd8d50',4);
        ring(36,()=>poly([[-4,45],[2,54]],null,'#f4d490',2.3),x,y);
        repeat(265,()=>{
          const a=r(tau), R=Math.sqrt(r())*41, px=x+Math.cos(a)*R, py=y+Math.sin(a)*R;
          circle(px,py,r(6,3),color,'#2a160c73',1.4);
          circle(px-1.4,py-1.8,2,'#ffffae7a');
        });
        radial(x-10,y-12,47,'#ffdf9150','#ffdf9100');
      }
    } else if (key === 'freight') {
      box(3,3,W-6,H-6,dark);
      repeat(9, i=>plank(9,7+i*27,238,27));
      beam(12,12,244,244,28); beam(244,12,12,244,28);
      for (const d of [16,240]) { beam(4,d,252,d,23); beam(d,5,d,251,23); }
      for (const x of [9,212]) for (const y of [9,212]) {
        box(x,y,35,35,grad(x,y,24,36,'#959482',iron,'#685d48'),dark,3,4);
        disc(x+9,y+10,4); disc(x+26,y+25,4);
      }
      for (const d of [61,195]) cable(d,2,d,H-2,8);
      disc(X,Y,25); circle(X,Y,18,'#9f4229',dark,2);
      ring(6,()=>poly([[0,-15],[3,-3],[-3,-3]],'#edc37b'));
    } else if (key === 'tarpaulin') {
      repeat(8,i=>plank(5,6+i*30,W-10,30));
      for (let i=0; i<3; i++) {
        const x=15+i*120;
        box(x,15,114,H-30,grad(x,10,107,31,'#23424b','#729492','#4e7580','#233942'),dark,4,16);
        repeat(75,()=> {
          const y=r(H-35,35);
          poly([[x+8,y],[x+r(45,10),y+r(13,-13)]],null,pick(['#22262944','#cbc7a936']),r(3,1));
        });
        for(const d of [25,88]) cable(x+d,8,x+d,H-8,9);
      }
      for(const d of [49,122,199]) cable(3,d,W-3,d,8);
      repeat(3,i=>disc(72+i*120,122,9));
    } else if (key === 'wharf') {
      for(const y of [22,H-22]) plank(0,y-16,W,32,true);
      repeat(32,i=>local(i*40+20,H/2,Math.PI/2,()=> {
        const len=r(H-4,H-19);
        plank(-len/2,-19,len,39,true);
        for (const x of [-155,155]) for (const y of [-8,8]) disc(x,y,3);
      }));
      for (const y of [23,H-23]) {
        beam(0,y,W,y,16,true);
        for(const x of [30,324,640,956,W-30]) {
          disc(x,y,23);
          circle(x,y,17,'#644932',dark,2); circle(x,y,11,null,'#b79161',2);
          circle(x,y,6,null,'#38251b',2);
        }
      }
      spiral(1147,82,39); spiral(157,H-68,32);
    } else if (key === 'cutter' || key === 'lighter') {
      const hull = new Path2D('M12 192 Q102 -9 507 9 Q825 21 1000 130 L1000 254 Q825 363 507 375 Q102 393 12 192Z');
      c.fillStyle = '#472619'; c.fill(hull);
      c.save(); c.clip(hull);
      repeat(15,i=>plank(10,i*26,990,26,true));
      repeat(11,i=>beam(103+i*84,15,103+i*84,H-15,22));
      repeat(5,i=>plank(120,127+i*26,734,26));
      for(const p of [18,42,66]) {
        c.lineWidth=2*(70-p);
        c.strokeStyle=({18:'#331f18',42:key==='lighter'?'#265255':'#943f23',66:'#efc78a'})[p]; c.stroke(hull);
      }
      for(const x of [225,384,625,804]) beam(x,46,x,H-46,38);
      for(const x of [262,370,486,616,727,821]) {
        const d=Math.cos((x-490)/365)*122;
        disc(x,Y-d,7); disc(x,Y+d,7);
      }
      spiral(306,118,43);
      local(708,198,.15,()=>{
        box(-58,-70,116,140,grad(0,-70,0,140,'#6d5f4b','#f3ddb6','#a09578','#ceaf7f'),dark,2,15);
        for(const y of [-39,39]) cable(-60,y,60,y,9);
      });
      disc(495,193,44); circle(495,193,29,iron,gold,4); disc(495,193,19);
      for (const y of [134,250]) { beam(855,y,996,y,16); cable(850,y,624,192,5); }
      if (key === 'lighter') {
        for (const x of [356,456,556]) for (const y of [134,247]) {
          circle(x+5,y+5,50,'#12080690');
          c.save(); circle(x,y,49,'#563a1f'); c.clip();
          repeat(5,i=>plank(x-52,y-50+i*20,104,20)); c.restore();
          circle(x,y,47,null,iron,6);
          circle(x,y,42,null,'#eeca83',1.8);
          disc(x+18,y-16,5);
        }
        cable(268,75,593,294,9); cable(321,278,585,61,9);
      }
      c.restore();
      c.strokeStyle = '#201d17'; c.lineWidth=8; c.stroke(hull);
    } else if (key === 'capstan') {
      circle(X+6,Y+8,88,'#1c17147f');
      disc(X,Y,85); circle(X,Y,72,iron,dark,4);
      ring(12,()=>disc(0,-72,5));
      ring(8,()=>beam(0,-123,0,-14,19));
      disc(X,Y,60); circle(X,Y,43,iron,dark,4);
      ring(6,()=>{ box(-4,-45,8,19,gold,dark,2); disc(0,-33,4); });
      disc(X,Y,23);
    } else if (key === 'parapet') {
      box(0,2,W,H-4,'#292926');
      repeat(8,i=>stone(i*64,5,64,118,['#77786f','#4c504b','#36352d']));
      repeat(4,i=>{
        const x=i*128;
        stone(x,18,128,92);
        stone(x+19,9,90,110,['#d4cbb3','#9c998a','#817a69']);
        poly([[x+43,37],[x+71,49],[x+66,57],[x+87,71]],null,'#39332f68',2);
      });
    } else if (key === 'mangonel') {
      disc(X,Y,117); circle(X,Y,96,'#453326',iron,9);
      ring(12,()=>disc(0,-107,6));
      for(const x of [155,229]) beam(x,17,x,359,39);
      for(const y of [55,306]) beam(88,y,296,y,34);
      beam(38,173,296,173,26);
      beam(38,211,296,211,26);
      cable(132,21,336,192,7); cable(132,363,336,192,7);
      poly([[120,18],[53,103],[36,188],[53,281],[120,366],[148,366],[85,276],[71,192],[85,108],[148,18]],
        grad(45,0,95,0,'#44302b','#c3945f','#543523'),dark,5);
      for(const y of [29,355]) disc(127,y,15);
      beam(21,192,333,192,13,true);
      poly([[4,192],[60,170],[48,192],[60,214]],grad(0,174,0,37,'#e3eeea','#919ca1','#253439'),dark,3);
      for (const y of [166,218]) box(279,y-8,85,15,iron,'#110f0c',2);
      for(const x of [155,229,307]) for(const y of [54,192,329]) disc(x,y,9);
    } else if (key === 'beacon' || key === 'votive') {
      const hot = key === 'beacon';
      const colors = hot ? ['#ff5627','#ff9429','#fff5af'] : ['#079bab','#42e4df','#e1fff0'];
      disc(X,Y,58); circle(X,Y,50,iron,'#130e0a',3);
      ring(8,()=>{ disc(0,-51,5); box(-3,-46,6,15,gold,dark,1); });
      circle(X,Y,39,'#1b1015',gold,3);
      repeat(145,()=> {
        const a=r(tau), d=r(33);
        circle(X+Math.cos(a)*d,Y+Math.sin(a)*d,r(8,2),pick(colors));
      });
      radial(X,Y,46,colors[2],colors[0]+'00');
      if(!hot) ring(6,()=>poly([[-2,-47],[3,-47],[1,-15]],gold,dark,1));
    } else if (key === 'lotus') {
      stone(6,6,244,244,['#9d9d80','#746e54','#424236']);
      stone(20,20,216,216,['#838365','#484a3b','#35352e']);
      for(const x of [32,224]) for(const y of [32,224]) disc(x,y,13);
      disc(X,Y,104); circle(X,Y,93,'#2b4440',dark,4);
      ring(16,()=>{
        poly([[0,-92],[-14,-64],[0,-33],[14,-64]],grad(-13,-33,23,-55,'#213c3c','#63a495','#153534'),gold,2.5);
        poly([[0,-86],[0,-39]],null,'#d3dcaa94',1.4);
      });
      disc(X,Y,44); circle(X,Y,32,grad(X-20,Y-25,34,55,'#baf0d2','#34857c','#1e322d'),dark,3);
      circle(X-8,Y-12,12,'#e9fff330');
    } else if (key === 'sunwheel' || key === 'rosette') {
      const main = key === 'sunwheel';
      if (!main) stone(1,1,W-2,H-2,['#697472','#444f4c','#394446']);
      local(X,Y,0,()=>{
        const scale = W/768;
        c.scale(scale,scale);
        const wheel = (radius,fill,edge=gold,line=5) => circle(0,0,radius,fill,edge,line);
        wheel(375,'#213536','#181d1c',13);
        wheel(358,'#525649','#daac66',7);
        wheel(324,'#214344','#8d6f4a',9);
        wheel(292,'#253637','#cc9d5e',4);
        for(const n of [56,88]) ring(n,i=>{
          const radius = n===56?340:310;
          box(-2,-radius-9,4,i%4?11:19,i%4?'#9c815c':light);
        },0,0);
        ring(16,i=>{
          const len=i%2?207:283;
          poly([[0,-len],[-57,-117],[0,-44],[57,-117]],i%2?'#305757':'#ad824a','#1c2422',6);
          poly([[0,-len+21],[0,-61],[40,-121]],i%2?'#6e9082':'#e7ca82');
          if(!(i%2)) {
            disc(0,-340,13);
            poly([[0,-224],[-14,-138],[0,-109],[14,-138]],'#235554',dark,3);
          }
        },0,0);
        wheel(104,'#187070','#171f1d',12);
        wheel(90,'#2e5352',gold,8);
        ring(12,()=>disc(0,-75,5),0,0);
        disc(0,0,62);
        wheel(42,'#194642',dark,7);
        poly([[0,-37],[-29,0],[0,37],[29,0]],'#70a296',light,4);
        poly([[0,-34],[-23,0],[0,33]],'#b7c89c');
      });
    } else if (key === 'banner') {
      box(9,21,W-18,H-42,grad(9,0,W-18,0,'#5f2020','#8d3932','#774034','#963b30','#512123'),dark,4);
      for(const d of [15,22,40,48]) box(d,d+14,W-d*2,H-d*2-28,null,d===22?gold:'#c99558',d===22?5:2);
      for(const y of [124,320,516]) {
        local(X,y,Math.PI/4,()=>{
          box(-48,-48,96,96,'#632b24',gold,3);
          box(-34,-34,68,68,'#3b4640',gold,2);
          ring(8,()=>poly([[0,-28],[-10,0],[10,0]],'#d5a45d'),0,0);
          circle(0,0,9,'#6e3022');
        });
      }
      repeat(87,i=>{
        const x=10+i*2.7;
        for (const y of [22,H-22]) poly([[x,y],[x+r(4,-4),y+Math.sign(y-Y)*r(18,9)]],null,'#c79350',2);
      });
    } else if (key === 'shore' || key === 'grass') {
      const riverside = key === 'shore';
      const sample = () => {
        const x = r(W-17,17);
        return [x, Y+Math.sin(x*.034)*6+Math.cos(x*.081)*4, Math.sin(x*Math.PI/W)**.48];
      };
      repeat(200,()=>{
        const [x,y,fade] = sample();
        radial(x,y,34*fade,riverside?'#282a2294':'#5a562e5c','#33261500');
        if (riverside) {
          const d=r(35,7);
          poly([[x-7,y-d+2],[x+3,y-d],[x+12,y-d+3]],null,'#a7dac781',r(3,.8));
          circle(x,y-d-6,r(1.5,.4),'#d0edce9b');
        }
      });
      repeat(riverside?325:120,()=>{
        const [x,y,fade] = sample();
        looseRock(x,y+r(15,-11),r(riverside?12:5,1)*fade,1);
      });
      repeat(170,()=>{
        const [x,y,fade] = sample();
        local(x,y+r(18,4),r(.8,-.8),()=> {
          repeat(5,()=>poly([[0,0],[r(17,-17),r(30,6)*fade],[4,2]],
            pick(['#39462c','#626931','#8f8d43','#676727','#b6a853'])));
        });
      });
    } else if (key === 'wake') {
      repeat(350,()=>{
        const x=r(W-55,55), y=r(H-17,17);
        const d=Math.sin(Math.PI*y/H)*Math.sin(Math.PI*x/W);
        if (r()>d) return;
        poly([[x-32,y+3],[x-8,y-3],[x+9,y],[x+26,y-3]],null,pick(['#b1e3d878','#eff6ce71','#17394c5b']),r(4,1));
      });
    } else if (key === 'procession') {
      box(0,10,W,108,'#193a39ad');
      for (const y of [10,23,H-10,H-23]) {
        poly([[0,y],[W,y]],null,'#33271a',6);
        poly([[0,y-1],[W,y-1]],null,'#ceb273',2.5);
      }
      repeat(8,i=>{
        const x=32+64*i;
        poly([[x-30,64],[x,30],[x+30,64],[x,98]],'#3e4642','#c3a064',2);
        disc(x,64,9);
      });
    } else if (key === 'threshold') {
      repeat(6,i=>stone(0,i*42+1,W,42,['#b7b19e','#868778','#4f534b']));
      for(const x of [9,W-31]) stone(x,0,22,H);
    } else if (key === 'rope') {
      spiral(90,86,78);
      const cord = new Path2D('M160 72 Q152 165 100 151 C44 132 64 241 129 226 S196 177 232 212');
      c.lineWidth=13; c.strokeStyle='#533b26'; c.stroke(cord);
      c.lineWidth=9; c.strokeStyle='#c6a465'; c.stroke(cord);
      c.setLineDash([2,4]); c.lineWidth=6; c.strokeStyle='#ffdd96'; c.stroke(cord);
    } else if (key === 'scree') {
      repeat(285,()=> {
        const a=r(tau), d=r(.93);
        looseRock(X+Math.cos(a)*d*X,Y+Math.sin(a)*d*Y,r(3,1)+(1-d)**2*r(12));
      });
      repeat(30,()=>{
        const x=r(W-35,35), y=r(H-35,35);
        repeat(9,()=>poly([[x,y],[x+r(16,-16),y-r(24,7)]],null,pick(['#554c29','#a29a54','#6a793e']),r(3,.7)));
      });
    } else if (key === 'kelp') {
      repeat(9,()=>{
        const x=r(W-54,54), y=r(H-40,40);
        for (const d of [32,44]) circle(x,y,d,null,'#dcebd95b',1.9,d*.5);
        repeat(23,()=> {
          const cx=x+r(39,-39), cy=y+r(19,-19);
          circle(cx+2,cy+3,9,'#10323d66');
          circle(cx,cy,r(12,4),pick(['#536b3c','#8a9956','#495f3a']), '#bac68888',1.1);
        });
      });
    } else if (key === 'dust') {
      repeat(390,()=> {
        const a=r(tau), d=r(.83);
        const x=X+Math.cos(a)*d*X,y=Y+Math.sin(a)*d*Y;
        radial(x,y,r(41,3),pick(['#30241330','#2f251137','#b4884e2b']),'#74512400');
        circle(x,y,r(4,.3),'#53463375');
      });
    } else throw new Error(key);
    const image = c.getImageData(0,0,W,H);
    const data = image.data;
    for(let i=0;i<data.length;i+=4) if(data[i+3]) {
      const x=(i/4)%W, y=Math.floor(i/(4*W));
      const wear = r(18,-18) + 5*Math.sin(tau*(x*7/W + y*3/H)) + 4*Math.cos(tau*(x*4/W - y*8/H));
      for(let j=0;j<3;j++) data[i+j]+=wear;
    }
    c.putImageData(image,0,0);
    return canvas.toDataURL('image/webp',.88).split(',')[1];
  });
}

const images = await renderCanvas(paint, jobs);
for (const [index, {layer, w, h, meta}] of jobs.entries()) {
  const directory = path.join(library, layer, 'tactical');
  await mkdir(directory, { recursive: true });
  const file = path.join(directory, meta.id);
  await writeFile(file + '.webp', Buffer.from(images[index],'base64'));
  const metadata = { ...meta, gridSpan: [w,h], pixelsPerGrid: 128,
    source: 'RPGmap · 原创俯视战术素材 · scripts/generate-v4-tactical-assets.mjs' };
  await writeFile(file + '.meta.json', JSON.stringify(metadata,null,2) + '\n');
}
await import('./index-map-assets.mjs');
console.log('Generated ' + jobs.length + ' tactical assets');
