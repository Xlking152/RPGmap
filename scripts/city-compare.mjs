import assert from 'node:assert/strict';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { renderUiIcon } from '../src/ui/icons.js';
import { cityViewpoints } from '../maps/lanzhou/viewpoints.js';

const root = join(import.meta.dirname, '../output');
const runs = process.argv.slice(2);
assert.equal(runs.length, 2, 'Use two completed --atlas runs, before and after');
const modes = {gm:'主持人', near:'近景', far:'远景', mobile:'手机', player:'玩家视野'};
const cameras = [];
for (const [index, run] of runs.entries()) {
  assert.match(run, /^[a-z0-9]{1,24}$/);
  const dir = join(root, 'playwright', 'city-check-' + run);
  const read = async file => JSON.parse(await readFile(join(dir, file), 'utf8'));
  const report = await read('review.json');
  assert.ok(report.passed && !report.errors.length, run);
  const { rows, mapVersion } = await read('atlas/index.json');
  assert.equal(mapVersion, ['1.1.3', '1.1.4'][index]);
  assert.equal(rows.length, cityViewpoints.length);
  for (const [i, {id, bounds}] of cityViewpoints.entries()) {
    assert.equal(rows[i].id, id);
    assert.deepEqual(rows[i].bounds, bounds);
    for (const mode of Object.keys(modes)) {
      const file = id + '-' + mode + '.jpg';
      assert.equal(rows[i].files[mode], file);
      await access(join(dir, 'atlas', file));
      const camera = rows[i].cameras[mode];
      assert.equal(camera.overflow, 0);
      if (index) {
        const prev = cameras[0][i][mode];
        for (const key of ['zoom', 'width', 'height']) assert.equal(camera[key], prev[key]);
        const pixels = Math.hypot(prev.x - camera.x, prev.y - camera.y) * 2 ** camera.zoom;
        assert.ok(pixels <= 2, 'Mismatched camera: ' + file + ' (' + pixels + 'px)');
      }
    }
  }
  cameras.push(rows.map(row => row.cameras));
}

// No server required. Only the camera manifest and relative paths to screened
// captures are included, never URLs, session data or uploaded avatars.
const html = `<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>兰州纪事 · 全城实房对照</title>
<style>
*{box-sizing:border-box}
body{margin:0;color:#233630;background:#edf1ef;font:14px/1.5 "Microsoft YaHei",system-ui,sans-serif}
header,nav,footer,.group,button,main{display:flex;align-items:center}
header{background:#17352e;color:#fff;padding:0 24px;min-height:54px;justify-content:space-between}
h1{font-size:16px;font-weight:600;display:flex;gap:12px;align-items:center;margin:0}
header span{color:#bdd4ca;font-size:12px}
nav{background:white;justify-content:center;flex-wrap:wrap;padding:10px 16px;gap:10px 30px;border-bottom:1px solid #d3ddd7}
.group{gap:4px}
button,select,a{color:inherit;font:inherit;border:0;background:none;cursor:pointer;min-height:36px;padding:0 11px;border-radius:5px}
button:hover,select:hover{background:#eaf3ee}
button[aria-pressed=true]{background:#186550;color:white}
select{min-width:132px;font-weight:600;border:1px solid #c5d4cd;background:white}
#prev svg{transform:rotate(180deg)}
main{min-height:calc(100dvh - 165px);justify-content:center;padding:14px}
figure{position:relative;width:min(100%,calc((100dvh - 193px) * var(--ratio)));margin:0;background:#d5ded8;box-shadow:0 3px 13px #192f2317;aspect-ratio:var(--ratio);--cut:50%}
img{display:block;position:absolute;inset:0;width:100%;height:100%}
#after{clip-path:inset(0 0 0 var(--cut))}
#bar{position:absolute;inset:0 auto 0 var(--cut);width:2px;background:white;box-shadow:0 0 6px #132b27}
#bar:after{content:'\u2194';position:absolute;top:50%;transform:translate(-50%,-50%);background:#193d34;color:white;border:2px solid white;border-radius:50%;width:36px;text-align:center;line-height:36px;font-size:22px}
input{margin:0;position:absolute;inset:0;opacity:0;width:100%;height:100%;cursor:ew-resize;touch-action:pan-y}
figure:focus-within{outline:3px solid #188564}
footer{justify-content:center;gap:18px;flex-wrap:wrap;padding:4px 10px 14px}
a{background:white;display:grid;place-items:center;text-decoration:none;border:1px solid #c8d7d1}
a:hover{text-decoration:underline}
output{font-variant-numeric:tabular-nums;font-size:12px;color:#4a645b}
@media(max-width:680px){header{padding:0 12px}header span{font-size:11px}nav{padding:7px 4px;gap:7px}button{padding:0 8px;font-size:13px}main{min-height:0;padding:8px}figure{width:min(100%,calc(64dvh * var(--ratio)))}footer{gap:6px}output{order:3;width:100%;text-align:center}}
</style>
<header><h1>${renderUiIcon('layers')}兰州纪事 · 全城对照</h1><span>18 处地点 / 90 组实拍</span></header>
<nav aria-label="对照选项"><div class="group">
<button id="prev" title="上一处" aria-label="上一处">${renderUiIcon('chevron-right')}</button>
<select id="place" aria-label="地点">${cityViewpoints.map(v=>'<option value="'+v.id+'">'+v.name+'</option>').join('')}</select>
<button id="next" title="下一处" aria-label="下一处">${renderUiIcon('chevron-right')}</button></div>
<div class="group">${Object.entries(modes).map(([mode,name])=>'<button data-mode="'+mode+'">'+name+'</button>').join('')}</div>
</nav>
<main><figure id="frame"><img id="before" alt="西市版"><img id="after" alt="全城版"><div id="bar"></div><input id="split" type="range" min="0" max="100" value="50" aria-label="对照分界"></figure></main>
<footer><a id="left" target="_blank" rel="noopener">左 · 1.1.3 原图</a><output id="meta"></output><a id="right" target="_blank" rel="noopener">右 · 1.1.4 原图</a></footer>
<script>
const byId = id=>document.getElementById(id);
const place=byId('place'), frame=byId('frame'), split=byId('split'), modes=[...document.querySelectorAll('[data-mode]')];
const cameras=${JSON.stringify(cameras[1].map(row=>Object.fromEntries(Object.entries(row).map(([mode,c])=>[mode,[c.width,c.height,c.zoom]]))))};
const runs=${JSON.stringify(runs)};
let mode='gm';
function update(){
  for (const item of modes) item.setAttribute('aria-pressed',String(item.dataset.mode===mode));
  const [width,height,zoom]=cameras[place.selectedIndex][mode];
  frame.style.setProperty('--ratio',width/height);
  for (let i=0;i<2;i++){
    const src='../playwright/city-check-'+runs[i]+'/atlas/'+place.value+'-'+mode+'.jpg';
    byId(i?'after':'before').src=byId(i?'right':'left').href=src;
  }
  byId('meta').textContent=(place.selectedIndex+1)+' / '+place.length+'   ·   '+width+' × '+height+'   ·   Z '+zoom;
  history.replaceState(null,'','#'+place.value+'/'+mode);
}
place.onchange=update;
for (const item of modes) item.onclick=()=>{mode=item.dataset.mode;update()};
for(const [id,delta] of [['prev',-1],['next',1]]) byId(id).onclick=()=>{
  place.selectedIndex=(place.selectedIndex+delta+place.length)%place.length;
  update();
};
split.oninput=()=>frame.style.setProperty('--cut',split.value+'%');
const [requested,view]=location.hash.slice(1).split('/');
place.value=[...place.options].some(o=>o.value===requested)?requested:'yamen';
if(modes.some(item=>item.dataset.mode===view)) mode=view;
update();
</script></html>`;
const out = join(root, 'city-art');
await mkdir(out, { recursive:true });
await writeFile(join(out,'index.html'), html);
console.log('Compared',cityViewpoints.length * Object.keys(modes).length,'camera pairs');
