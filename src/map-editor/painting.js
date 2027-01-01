import { transition } from './material-versions.js';
import { contours } from './regions.js';
import { imageMatrix, frameCorners } from './calibration.js';
import { terrainTypes, wallTypes, outline } from './project.js';
import { textureLayout, textureMode } from './layout.js';
import { fixtureMarkup } from './fixture-art.js';
import { flights } from './flights.js';
import { intersectionArea } from '../engine/geometry.js';
import { levelOf, ROOF, STREET } from './storeys.js';

// Deliberately accepts only validated structures and content-addressed files.
// No XML, filenames or links from the authoring project enter the host SVG.
export function projectPainting(project, resources, bindings) {
  const images = new Map((project.images || []).map(a => [a.id,a]));
  const planes = [], entries = new Map();
  const apertures = new Map(), {down} = flights(project);
  const roofs = project.objects.filter(o => o.terrain==='roof');
  for (const item of project.objects) {
    if (!item.wallId) continue;
    if (!apertures.has(item.wallId)) apertures.set(item.wallId,[]);
    apertures.get(item.wallId).push(outline(item,bindings.get(item.wallId),project.grid));
  }
  function load(ref, assets) {
    const resource = resources.get(ref);
    if (!resource) throw new Error('缺少制图素材 ' + ref);
    assets.set(resource.path,resource.bytes);
    return resource.path;
  }
  const options = {
    files: { load },
    assetIndex: { resources: [...images.keys()].map(id => ({ id, file:id, layer:'L1', seamlessTile:true })) },
    painting({ assets, extraDefs }) {
      let counter = 0;
      const tiles = new Map();
      const surface = project.finishes?.surface;
      for (const layer of project.backgrounds || []) {
        const asset = images.get(layer.assetId), path = load(asset.id,assets);
        const ref = 'art-plane-' + layer.id;
        const floorId=levelOf(layer), corners=frameCorners(layer,asset);
        const zones=layer.scope==='inside' ? roofs.filter(o => intersectionArea(corners,o.points)>1e-7) : [];
        entries.set(layer.id,{ ref, repairs:[], floorId, zones });
        planes.push({ id:layer.id, scope:layer.scope, path, corners, floorId });
        extraDefs.push(`<image id="${ref}" href="${path}" width="${asset.width}" height="${asset.height}" transform="matrix(${imageMatrix(layer).join(' ')})" preserveAspectRatio="none"/>`);
      }

      function tile(id, item = {}) {
        const {width:w,height:h,patternTransform} = textureLayout(item,images.get(id),project.grid.meters);
        const key = [id,w,h,patternTransform].join('/');
        if (!tiles.has(key)) {
          const pattern = 'art-pattern-' + ++counter;
          extraDefs.push(`<pattern id="${pattern}" width="${w}" height="${h}" patternUnits="userSpaceOnUse" patternTransform="${patternTransform}"><image href="${load(id,assets)}" width="${w}" height="${h}" preserveAspectRatio="none"/></pattern>`);
          tiles.set(key,`url(#${pattern})`);
        }
        return tiles.get(key);
      }

      const slice = item => item?.look === 'trace' || item?.look === 'slice';
      const artwork = (item, polygon, descending=false) => {
        if (item.kind==='light' || item.kind==='stair') {
          const draw = fixture => fixtureMarkup(fixture,polygon,descending,id=>load(id,assets));
          if (item.kind!=='light' || !item.alternate) return draw(item);
          // Both validated images stay inside the same room and damage mask.
          const state = lit => '<g'+(item.lit===lit ? '' : ' display="none"')+'>'+draw({...item,lit})+'</g>';
          return '<g data-lamp-for="light-'+item.id+'">'+state(true)+state(false)+'</g>';
        }
        const points = polygon.join(' ');
        const region = `<polygon points="${points}"`;
        const clipped = content => {
          const ref = 'art-clip-' + ++counter;
          extraDefs.push(`<clipPath id="${ref}" clipPathUnits="userSpaceOnUse">${region}/></clipPath>`);
          return `<g clip-path="url(#${ref})">${content}</g>`;
        };
        if (slice(item)) {
          const [x,y] = item.look === 'slice' && item.offsetXY || [0,0];
          const plane = entries.get(item.backdrop);
          const ground = item.underlay ? tile(item.underlay)
            : surface ? 'url(#standard-l2-ground)' : '#ddd8c2';
          // Erase the printed copy on its own plane, even when a cut-out
          // has since been moved. Damage can now hide the feature alone.
          const origin = polygon.map(([u,v]) => [u-x,v-y]).join(' ');
          plane.repairs.push(`<polygon points="${origin}" fill="#ddd8c2"/>`
            + (ground === '#ddd8c2' ? '' : `<polygon points="${origin}" fill="${ground}"/>`));
          return clipped(`<use href="#${plane.ref}" transform="translate(${x} ${y})"/>`);
        }
        const terrain = terrainTypes[item.terrain];
        if (!item.texture) {
          if (item.terrain === 'hill' || item.terrain === 'depression') {
            const shadow = item.terrain === 'hill' ? '#eaf4c0' : '#635030';
            return `${region} fill="${terrain.fill}"/>` + clipped(`${region} fill="none" stroke="${shadow}" stroke-width=".45" opacity=".42"/>`);
          }
          if (item.terrain === 'difficult') return `${region} fill="${terrain.fill}" opacity=".24"/>`;
          if (terrain?.category) return `${region} fill="${terrain.fill}" stroke="#504937" stroke-width=".05"/>`;
          return null;
        }
        if (['contain','cover'].includes(textureMode(item))) {
          const {x,y,width,height,preserveAspectRatio,transform} = textureLayout(item,images.get(item.texture),project.grid.meters);
          const rotation = transform ? ' transform="'+transform+'"' : '';
          const backing = item.terrain==='roof' ? region+' fill="#504b45"/>' : '';
          return backing+clipped(`<image href="${load(item.texture,assets)}" x="${x}" y="${y}" width="${width}" height="${height}" preserveAspectRatio="${preserveAspectRatio}"${rotation}/>`);
        }
        const fill = tile(item.texture,item);
        const base = terrain?.fill || wallTypes[item.material].fill;
        return `${region} fill="${base}"/>${region} fill="${fill}"/>`;
      };
      const planesFor = floor => [...entries.values()].filter(e => e.floorId===floor)
        .map(({ref,repairs,zones}) => {
          const body = `<use href="#${ref}"/>${repairs.join('')}`;
          if (!zones.length) return `<g data-plane="${ref}">${body}</g>`;
          return zones.map(zone => {
            const clip='room-clip-'+ ++counter;
            extraDefs.push(`<clipPath id="${clip}"><polygon points="${zone.points.join(' ')}"/></clipPath>`);
            return `<g data-plane="${ref}" data-room-zone="${zone.id}" clip-path="url(#${clip})">${body}</g>`;
          }).join('');
        }).join('');
      return {
        covers:id => bindings.has(id),
        feature(id, polygon) {
          const item = bindings.get(id);
          if (!item) return null;
          let art = artwork(item,polygon);
          const edges=transition(item,project);
          if (edges.length) {
            const color=terrainTypes[item.terrain].fill;
            art ??= '<polygon points="'+polygon.join(' ')+'" fill="'+color+'"/>';
            // Outline the original contours once. Triangulation cuts must never become banks.
            if (id===item.id) {
              const stroke=item.texture && textureMode(item)==='tile' ? tile(item.texture,item) : color;
              const path=contours(item).flat().map(r=>'M'+r.join('L')+'Z').join('');
              art='<g fill="none" stroke="'+stroke+'" stroke-linejoin="round" pointer-events="none">'+
                edges.map(([width,opacity])=>'<path d="'+path+'" stroke-width="'+width+'" opacity="'+opacity+'"/>').join('')+'</g>'+art;
            }
          }
          for (const stair of down.get(id) || []) {
            const drawing = artwork(stair,outline(stair,null,project.grid),true);
            art += '<g data-landing-for="'+stair.id+'" pointer-events="none">'+drawing+'</g>';
          }
          if (!apertures.has(id)) return art;
          // Cut through the printed wall itself. A destroyed door or window
          // must remain an empty aperture when only its host gets repaired.
          const ref = 'art-openings-' + ++counter;
          const cut = [polygon,...apertures.get(id)].map(ring => 'M'+ring.join('L')+'Z').join('');
          extraDefs.push(`<clipPath id="${ref}" clipPathUnits="userSpaceOnUse"><path d="${cut}" clip-rule="evenodd"/></clipPath>`);
          const wall = art ?? `<polygon points="${polygon.join(' ')}" fill="${wallTypes[item.material].fill}"/>`;
          return `<g clip-path="url(#${ref})">${wall}</g>`;
        },
        background: () => planesFor(STREET),
        floor(id) {
          if (id===STREET) return '';
          if (id!==ROOF) return planesFor(id);
          return roofs.map(o => artwork(o,o.points)).join('');
        },
      };
    },
  };
  return { options, planes };
}
