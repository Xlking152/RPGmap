import { resolveAppearance, transition } from './material-versions.js';
import { isOpening, outline, sizeOf, terrainTypes, wallTypes } from './project.js';
import { imageMatrix, onMap } from './calibration.js';
import { contours, hasHoles } from './regions.js';
import { centerOf } from './objects.js';
import { textureLayout, textureMode } from './layout.js';
import { drawOpening } from '../interaction/opening-art.js';
import { drawFixture } from './fixture-art.js';
import { flights } from './flights.js';
import { fieldPitch } from '../effects/terrain-fields.js';
import { mapArt } from '../render/map-art.js';
import { isWall } from '../scene/field-space.js';
import { drawTrial } from './trial-art.js';

export function svg(name, attributes = {}, children = []) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  node.append(...children);
  return node;
}
const vector = { 'vector-effect':'non-scaling-stroke' };
const ignore = { 'pointer-events':'none' };
const transform = layer => 'matrix(' + imageMatrix(layer).join(' ') + ')';
const paint = id => 'url(#' + id + ')';
export const trace = (tag, points, attrs) => svg(tag, { points:points.join(' '), ...vector, ...attrs });
export const dot = ([cx,cy], r, attrs) => svg('circle',{ cx,cy,r,...vector,...attrs });
export const boundary = (item, points, attrs) => hasHoles(item)
  ? svg('path',{ d:contours(item).flat().map(r => 'M'+r.join('L')+'Z').join(''), 'fill-rule':'evenodd', 'clip-rule':'evenodd', ...vector,...attrs })
  : trace('polygon',points,attrs);

function featureLayer(item) {
  if (item.terrain==='slab') return 'slab';
  if (item.kind==='light' || item.kind==='stair') return 'object';
  if (item.kind !== 'ground') return item.kind;
  if (['trigger','ruinZone','field'].includes(item.terrain)) return 'guide';
  if (item.terrain === 'pond') return 'water';
  const category = terrainTypes[item.terrain].category;
  // The assembler keeps L4 structures in author order. L5 props stay above
  // them, so a railing drawn after the bridge deck remains visible.
  return category === 'prop' ? 'object' : category ? 'wall' : 'ground';
}

// Local SVG resources live only for the life of the editor. Use the same
// layer order, fill rule and map-space texture anchors as the archive.
export function sceneArt(state,scale) {
  const { project, images, selected, ids, layer, tool, marks, candidate, hidden, stage } = state;
  const { grid, objects, finishes = {}, backgrounds = [] } = resolveAppearance(project);
  const [width,height] = sizeOf(grid);
  const box = { width,height };
  const byId = new Map(objects.map(o => [o.id,o]));
  const byImage = new Map((project.images || []).map(o => [o.id,o]));
  const editing = stage === 'edit', defs = svg('defs'), planes = new Map(), patterns = new Map();
  const frame = svg('clipPath',{id:'editor-frame'},[svg('rect',box)]);
  defs.append(frame);
  const canvas = svg('g',{'clip-path':paint('editor-frame')});
  const board = svg('g'), details = svg('g'), guides = svg('g'), active = svg('g');
  const group = name => svg('g',{'data-layer':name});
  const layers = Object.fromEntries(['slab','ground','water','wall','object','door','window','guide','spawn'].map(k => [k,group(k)]));
  const tile = (id,item = {}) => {
    const asset = byImage.get(id);
    if (!asset) return;
    const {width:w,height:h,patternTransform} = textureLayout(item,asset,grid.meters);
    const key = [id,w,h,patternTransform].join('/');
    if (!patterns.has(key)) {
      const ref = 'editor-fill-' + patterns.size;
      defs.append(svg('pattern',{id:ref,width:w,height:h,patternUnits:'userSpaceOnUse',
        patternTransform}, [
        svg('image',{href:images.url(id),width:w,height:h,preserveAspectRatio:'none'}),
      ]));
      patterns.set(key,paint(ref));
    }
    return patterns.get(key);
  };
  const surface = tile(finishes.surface) || '#ddd8c2';
  board.append(svg('rect',{...box,fill:surface}));
  for (const plane of backgrounds) {
    const asset = byImage.get(plane.assetId);
    const id = 'editor-plane-' + plane.id;
    defs.append(svg('image',{id,href:images.url(asset.id),width:asset.width,height:asset.height,transform:transform(plane),preserveAspectRatio:'none'}));
    const group = svg('g',{'data-plane':plane.id},[svg('use',{href:'#'+id})]);
    planes.set(plane.id,group);
    if (!hidden.has(plane.id) || !editing) board.append(group);
  }
  const damage = stage === 'ruin' || stage === 'crater';
  const material = (kind, pitch) => {
    const key = 'editor-material-' + kind + '-' + pitch;
    if (!patterns.has(key)) {
      const size = {width:pitch,height:pitch};
      defs.append(svg('pattern',{id:key,patternUnits:'userSpaceOnUse',...size},
        [svg('image',{...size,href:mapArt[kind],preserveAspectRatio:'none'})]));
      patterns.set(key,paint(key));
    }
    return patterns.get(key);
  };
  const damageFill = name => tile(finishes[name]) || material(name==='ruin' ? 'rubble' : 'crater',grid.meters*4);
  const broken = svg('g',{},damage ? [svg('rect',{...box,fill:damageFill(stage)})] : []);
  const {trial,markers={}}=state;
  const destroyed=new Set(trial?.hidden || []);
  const {up,down}=flights(state.whole || project);
  const preview=images?.stairs?.(state.whole || project);
  if (preview) defs.append(svg('filter',{id:'editor-contact',x:'-40%',y:'-40%',width:'180%',height:'180%'},
    [svg('feDropShadow',preview.shadow)]));
  function fixture(group,item,points,attrs,upper=false) {
    const shown=preview && item.kind==='stair' ? preview(item) : item;
    if (shown!==item) {
      const shadow=svg('g',{filter:paint('editor-contact')});
      group.append(shadow);
      group=shadow;
    }
    drawFixture(shown,points,(tag,props)=>group.append(svg(tag,{...props,...attrs})),upper,images?.url);
  }
  const xy = p => Array.isArray(p) ? p : [p.x,p.y];
  function mask(parent,holes,id) {
    const cut='cut-'+id;
    defs.append(svg('mask',{id:cut,maskUnits:'userSpaceOnUse',...box},
      [svg('rect',{...box,fill:'white'}),...holes.map(r => trace('polygon',r.map(xy),{fill:'black'}))]));
    const g=svg('g',{mask:paint(cut)});
    parent.append(g);
    return g;
  }
  for (let item of objects) {
    const { kind, id } = item, name = featureLayer(item);
    let group=layers[name];
    if (trial) {
      if (destroyed.has(id)) {
        if (trial.action==='restore') group.append(trace('polygon',outline(item,byId.get(item.wallId),grid),
          {fill:'#8c513962','data-id':id,stroke:'#d5aa6c'}));
        continue;
      }
      if (Object.hasOwn(trial.damage,id)) group=mask(group,trial.damage[id],id);
      if (trial.brokenLights.includes('light-'+id)) item={...item,lit:false};
    }
    if (kind==='light' || kind==='stair') {
      const points=outline(item,null,grid);
      if (kind==='light' && editing && item.lit && (ids.has(id) || markers.lighting)) {
        for (const r of [item.dim,item.bright]) group.append(dot(item.at,r,{fill:item.color+'36',stroke:item.color,...ignore}));
      }
      if (kind==='stair' && !up.has(id)) {
        // Keep the top-floor template selectable without promising an ascent.
        if (!editing) continue;
        if (!item.disabled && (!down.size || ids.has(id))) fixture(group,item,points,{opacity:.54,...ignore});
        group.append(trace('polygon',points,{fill:'transparent',stroke:'#73563a','stroke-width':.05,
          'stroke-dasharray':'.16 .1','data-id':id}));
      } else if (!item.fixtureId || editing || item.texture) {
        fixture(group,item,points,{'data-id':id});
      }
      if (kind==='light') {
        group.append(dot(item.at,Math.max(.25,8/scale),{fill:'transparent',stroke:editing && ids.has(id) ? '#00777b' : 'none',
          'stroke-width':3,'data-id':id}));
        continue;
      }
    }
    if (kind === 'spawn') {
      if (editing) {
        const [x,y] = item.at, r = 7/scale;
        group.append(dot(item.at,item.radius ?? grid.meters*2,{ stroke:'#057178','stroke-dasharray':'4 3', fill:'#00787d22','data-id':id }),
          dot(item.at,r,{stroke:ids.has(id) ? '#073a41' : 'white',fill:'#008284','stroke-width':2,'data-id':id}),
          svg('path',{d:'M'+(x-r/2)+' '+y+'h'+r+'M'+x+' '+(y-r/2)+'v'+r,stroke:'#fff',...vector,...ignore}));
      }
      continue;
    }
    const points = outline(item,byId.get(item.wallId),grid);
    // Rehearsal terrain cuts hide the entire object. Only the ruin preview
    // uses its own oriented door sprite instead of a tiled ground material.
    const debris = kind==='door' && item.ruin && images.url(item.ruin);
    if (stage === 'ruin' && item.ruin) {
      if (debris) drawOpening(broken,points,'broken',false,true,{broken:debris});
      else broken.append(boundary(item,points,{fill:tile(item.ruin)}));
    }
    if (!editing && name === 'guide' && item.terrain!=='field') continue;
    const traced = item.look === 'trace' || item.look === 'slice';
    const color = isOpening(kind) || kind==='stair' ? 'transparent' : (terrainTypes[item.terrain] || wallTypes[item.material]).fill;
    const shape = attrs => boundary(item,points,attrs);
    const edges=transition(item,project);
    if (edges.length) {
      const stroke=item.texture && textureMode(item)==='tile' ? tile(item.texture,item) : color;
      for (const [width,opacity] of edges) group.append(shape({...ignore,'data-blend':id,
        'vector-effect':'none',fill:'none',stroke,'stroke-width':width,'stroke-linejoin':'round',opacity}));
    }
    let fill = color;
    if (isOpening(kind)) drawOpening(group,points,kind,item.open,true,item.texture && {
      closed:images.url(item.texture),open:images.url(item.alternate),leaf:item.leaf && images.url(item.leaf),
      broken:debris,lift:item.lift,slide:item.slide,
    });
    else if (kind==='stair') fill='transparent';
    else if (traced || (item.texture && ['contain','cover'].includes(textureMode(item)))) {
      const clip = 'editor-object-' + id;
      defs.append(svg('clipPath',{id:clip},[shape({})]));
      const clipped = svg('g',{'clip-path':paint(clip),...ignore});
      if (traced) {
        const [x,y] = item.look === 'slice' && item.offsetXY || [0,0];
        planes.get(item.backdrop).append(shape({transform:'translate('+(-x)+' '+(-y)+')',fill:tile(item.underlay) || surface}));
        clipped.append(svg('use',{href:'#editor-plane-'+item.backdrop,transform:'translate('+x+' '+y+')'}));
      } else {
        if (item.terrain==='roof') group.append(shape({fill:'#504b45',...ignore}));
        clipped.append(svg('image',{href:images.url(item.texture),...textureLayout(item,byImage.get(item.texture),grid.meters)}));
      }
      group.append(clipped);
      fill = 'transparent';
    } else if (item.texture) {
      group.append(shape({fill:color,...ignore}));
      fill = tile(item.texture,item);
    }
    if (kind === 'wall' && (editing || trial)) group.append(trace('polyline',[item.start,item.end],{'data-id':id,stroke:'transparent','stroke-width':11}));
    const highlight = editing && ids.has(id);
    const guide = name === 'guide';
    const effect=item.terrain==='field'&&(item.effect||{kind:'fire'});
    if(effect){
      const ink=material(effect.kind,fieldPitch);
      const wall=isWall(effect.kind);
      const face=shape(wall?{fill:'none',stroke:ink,'stroke-width':effect.thickness??.4,'stroke-linejoin':'round'}:{fill:ink});
      face.removeAttribute('vector-effect');
      face.setAttribute('opacity',effect.opacity??(effect.kind==='waterWall'?.55:.85));
      face.setAttribute('data-id',id);
      group.append(face);
      fill='transparent';
    }
    group.append(shape({'data-id':id,fill,stroke:highlight ? '#00777b' : effect&&!editing?'none': guide ? color : !editing || kind==='stair' ? 'none' : kind === 'ground' ? '#25382950' : '#38433e',
      'fill-opacity':guide || item.terrain === 'difficult' ? .24 : 1, 'stroke-width':highlight ? 3 : guide ? 2 : 1,
      'stroke-linejoin':'round', ...(guide ? {'stroke-dasharray':'6 4'} : {})}));
    for (const stair of down.get(id) || []) {
      if (destroyed.has(stair.id) || trial && Object.hasOwn(trial.damage,stair.id)) continue;
      fixture(group,stair,outline(stair,null,grid),ignore,true);
    }
    if (editing && item.terrain === 'tree') group.append(dot(centerOf(item),(item.trunk ?? .6)/2,
      { fill:'#604129',stroke:'#fff',...ignore }));
    if (highlight && tool === 'select' && ids.size === 1 && selected === id && !item.locked && !isOpening(kind)) {
      const paths = item.start ? [[[item.start,item.end]]] : contours(item);
      paths.forEach((poly,part) => poly.forEach((ring,r) => ring.forEach((point,index) => {
        const attrs = { 'data-id':id,'data-handle':[part,r,index].join('/'),stroke:'#00787e' };
        if (kind === 'ground') {
          const end = ring[(index+1)%ring.length];
          active.append(trace('polyline',[point,end],{...attrs,'data-edge':'1',stroke:'transparent','stroke-width':9,cursor:'move'}));
        }
        active.append(dot(point,4.4/scale,{...attrs,fill:'#fff','stroke-width':1.7,cursor:'crosshair'}));
      })));
    }
  }

  const calibrated='translate('+(grid.origin || [0,0]).join(' ')+') rotate('+(grid.angle || 0)+')';
  const lines = (id,step,stroke,matrix) => {
    defs.append(svg('pattern',{id,width:step,height:step,patternUnits:'userSpaceOnUse',patternTransform:matrix || calibrated},[
      svg('path',{d:'M'+step+' 0H0V'+step,fill:'none',stroke,'stroke-width':1.5/(scale*(matrix ? layer.unit : 1))}),
    ]));
    details.append(svg('rect',{...box,fill:paint(id),...ignore}));
  };
  if ((editing || trial) && state.gridVisible) {
    let step = grid.meters;
    while (step * scale < 9) step *= 2;
    lines('editor-grid',step,'#1c41485c');
    if (state.pixel && layer && layer.unit*scale >= 6) lines('editor-pixel',1,'#1c414845',transform(layer));
    else if (state.step && state.step < grid.meters && state.step*scale >= 10) lines('editor-fine-grid',state.step,'#1c41482c');
  }
  if (tool === 'background' && layer && editing) {
    if (candidate) guides.append(trace(candidate.closed ? 'polygon' : 'polyline',candidate.points.map(p => onMap(layer,p)),
      {fill:candidate.closed ? '#0a919548' : 'none',stroke:'#00666f','stroke-width':3,...ignore}));
    if (marks.length) guides.append(trace('polyline',marks,{stroke:'#a93b21','stroke-width':2,...ignore}),
      ...marks.map(p => dot(p,5/scale,{fill:'#a93b21',stroke:'#fff','stroke-width':2,...ignore})));
  }
  board.append(layers.slab,layers.ground,layers.water,details,layers.wall,layers.door,layers.window,layers.object,layers.guide,layers.spawn,active);
  if (editing && Object.values(markers).some(Boolean)) {
    for (const o of objects) {
      if (o.at || featureLayer(o)==='guide') continue;
      const solid=o.kind==='wall' || o.terrain==='tree' || isOpening(o.kind) && !o.open;
      const tint=markers.vision && solid ? '#764db9' :
        markers.collision && (solid || o.kind==='window' || o.terrain==='pond') ? '#c44b2d' :
        markers.support && ['slab','bridge','platform'].includes(o.terrain) ? '#087d71' :
        markers.damage && o.terrain!=='difficult' ? '#ce8725' : '';
      if (tint) guides.append(boundary(o,outline(o,byId.get(o.wallId),grid),{fill:tint+'55',stroke:tint,'stroke-width':2,...ignore}));
    }
  }
  if (state.ghost) {
    const attrs={fill:'#c05b322b',stroke:'#a93b21','stroke-width':2,'stroke-dasharray':'6 4',...ignore};
    guides.append(state.ghost.at ? dot(state.ghost.at,.42,attrs) : trace('polygon',state.ghost.points,attrs));
  }
  if(state.bp) for (const {points,at,line,color='#00787e'} of state.bp.guides()) {
    const attrs={fill:line?'none':color+'32',stroke:color,'stroke-width':2,'stroke-dasharray':'6 3',...ignore};
    if(points) guides.append(trace(line?'polyline':'polygon',points,attrs));
    if(at) guides.append(dot(at,5/scale,{...attrs,fill:color,stroke:'white'}));
  }
  if (trial) drawTrial({trial,canvas,defs,board,box,scale,svg,dot,trace,damageFill,guides});
  if (damage) {
    const cut = dot(state.damageAt,state.damageRadius,{fill:'#000'});
    defs.append(svg('mask',{ id:'editor-damage',maskUnits:'userSpaceOnUse',x:0,y:0,...box },[svg('rect',{...box,fill:'#fff'}),cut]));
    board.setAttribute('mask',paint('editor-damage'));
    canvas.append(broken);
  }
  canvas.append(board);
  if (damage) {
    // This preview has a circular cut. Reuse the actual rim atlas without
    // spinning up the live renderer or baking anything into a map archive.
    const [cx,cy] = state.damageAt, r = state.damageRadius;
    const count = Math.max(5, Math.min(64, Math.ceil(2*Math.PI*r/.83)));
    const step = Math.PI*2*r/count, height = Math.min(.82,step*.84);
    defs.append(svg('symbol',{id:'editor-rim',viewBox:(stage==='crater' ? '384' : '0')+' 0 384 160',
      preserveAspectRatio:'none',overflow:'hidden'}, [svg('image',{width:768,height:640,href:mapArt.edges})]));
    const seam = svg('g',{...ignore,transform:'translate('+cx+' '+cy+')'});
    for (let i=0;i<count;i++) {
      seam.append(svg('use',{href:'#editor-rim',x:-step*.88,y:-r-height*(.43+.09*Math.sin(i*7)),
        width:step*1.76,height,transform:'rotate('+360*i/count+') scale('+(i%2 ? -1 : 1)+' 1)'}));
    }
    canvas.append(seam);
  }
  return [defs,canvas,guides];
}
