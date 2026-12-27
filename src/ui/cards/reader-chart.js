import { escapeHtml as esc } from '../html.js';
import { METERS_PER_5FT } from '../../measurement/units.js';
import { renderUiIcon } from '../icons.js';
import { ruleIconUrl } from '../rule-icon-url.js';

export function portrait(actor) {
  const src=actor?.img;
  return typeof src==='string' && /^data:image\/(png|jpeg|webp);base64,/i.test(src)
    ? `<img draggable="false" alt="" src="${esc(src)}">`
    : actor?.name ? esc([...actor.name][0]) : renderUiIcon('user');
}

// This is a diagram, never a miniature of the live scene. In particular,
// no hidden targets or map geometry can be inferred by opening a card.
export function effectChart(m, id) {
  const {target:t, ruleset, shape, area, extent}=m;
  if (!t || !shape) return '';
  const mode=t.mode;
  const caster=portrait(m.actor);
  const images=[];
  for (const entry of ruleset.actor?.templates?.presets || []) {
    const url=ruleIconUrl(ruleset,'icon.monsters.'+entry.id);
    if (url) images.push(`<img draggable="false" alt="" src="${esc(url)}">`);
    if (images.length===2) break;
  }
  const target=i=>images[i] || renderUiIcon('paw',{size:20});
  const token=(x,y,content,start=false)=>`<span class="rb-piece${start?' rb-start':''}" style="left:${x/4.13}%;top:${y/3.06}%">${content}</span>`;
  const arc=(ax,ay,bx,by)=>`<path d="M${ax} ${ay}Q${ax+30} ${by+15} ${bx} ${by}" stroke="#19796c" fill="none" stroke-width="2" stroke-dasharray="4 6"/>`;
  const measure=(x,y,w)=>area ? `<g stroke="#b95928" stroke-width="2"><path d="M${x} ${y}h${w}m0-7v14"/></g>
    <text x="${x+w/2}" y="${y-11}" text-anchor="middle" fill="#9e431b" font-size="15" font-family="Segoe UI, sans-serif" font-weight="600">${esc(m.distance(t.sizeMeters,'short'))}</text>` : '';
  let form='',pieces='',guides='';
  if (mode==='circle') {
    form='<circle cx="206" cy="153" r="120"/>';
    guides=`<circle cx="206" cy="153" r="130" stroke="#db7637" fill="none" stroke-dasharray="4 7"/>
      <circle cx="206" cy="153" r="5" fill="#c35f2d"/>${measure(206,153,120)}${m.spell?.centered?'':arc(47,271,200,154)}`;
    pieces=(m.spell?.centered ? token(206,153,caster,true) : token(47,265,caster,true))+
      token(168,105,target(0))+token(230,208,target(1));
  } else if (mode==='cone' || mode==='sector') {
    const angle=Math.max(1,Math.min(179,Number(t.angleDeg)||90))*Math.PI/360;
    const r=Math.min(272,131/Math.sin(angle)), x=84+Math.cos(angle)*r, dy=r*Math.sin(angle);
    form=`<path d="M84 153L${x} ${153-dy}A${r} ${r} 0 0 1 ${x} ${153+dy}Z"/>`;
    guides=measure(84,153,r);
    pieces=token(68,153,caster,true)+token(84+.68*r,153+.35*dy,target(0));
  } else if (mode==='line' || mode==='rect') {
    const w=mode==='line'?259:202;
    const h=t.widthMeters && t.sizeMeters ? Math.min(246,Math.max(10,w*t.widthMeters/t.sizeMeters)):mode==='line'?46:w;
    form=`<rect x="100" y="${153-h/2}" width="${w}" height="${h}" rx="2"/>`;
    guides=measure(100,145-h/2,w);
    pieces=token(65,153,caster,true)+token(245,153,target(0));
  } else if (mode==='self') {
    form='<circle cx="206" cy="153" r="48"/>';
    pieces=token(206,153,caster,true);
  } else {
    const multi=mode==='multi' && t.maxTargets!==1;
    const y=multi?95:150;
    guides=arc(88,201,282,y)+(multi?arc(88,201,315,214):'');
    form=`<circle cx="282" cy="${y}" r="32"/>`+(multi?'<circle cx="315" cy="214" r="32"/>':'');
    pieces=token(88,201,caster,true)+token(282,y,mode==='point'?renderUiIcon('crosshair'):target(0))+(multi?token(315,214,target(1)):'');
  }
  // Only dimensioned circles have a fixed radius in this diagram. Scale
  // their grid to the table's standard increment, not to the caster level.
  const measured=mode==='circle' && area && t.sizeMeters>=.5;
  const increment=measured ? METERS_PER_5FT*Math.max(1,Math.ceil(t.sizeMeters/(METERS_PER_5FT*10))) : 0;
  const step=measured ? 120*increment/t.sizeMeters : 30;
  const legend=measured ? '每格 '+m.distance(increment) : '范围示意';
  return `<figure class="rb-chart" aria-label="${esc(shape)}示意图">
    <div aria-hidden="true" style="background-size:${step/4.13}% ${step/3.06}%"><svg viewBox="0 0 413 306" fill="none">
    <defs><radialGradient id="${id}"><stop stop-color="#efac51" stop-opacity=".48"/><stop offset=".63" stop-color="#f7bd63" stop-opacity=".25"/><stop offset="1" stop-color="#dc7441" stop-opacity=".33"/></radialGradient></defs>
    <g fill="url(#${id})" stroke="#df7637" stroke-width="2">${form}</g>${guides}</svg>${pieces}</div>
    <figcaption><b>${esc(shape)}</b><span>${esc(legend)}${area?' · '+extent+' '+esc(area):''}</span></figcaption></figure>`;
}
