import { isDeepStrictEqual } from 'node:util';
import { newProject, rectangle, round, validateProject } from '../../src/map-editor/project.js';
import { inspectEditorImage } from '../../src/map-editor/image-source.js';

// Only loose furniture belongs to this editor layer. Stairs, doors, light
// sources, walls and floor visibility are retained in the room layout.
const furniture=/<image href="(assets\/bazaar-([\w-]+)\.webp)" x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" preserveAspectRatio="none"\/>/g;
export function roomLayer({data,svg},files,version) {
  const {width,height,gridSizeMeters:meters}=data;
  const images=new Map(),objects=[];
  for (const [,file,name,x,y,w,h] of svg.matchAll(furniture)) {
    const {asset}=inspectEditorImage(files.get(file));
    images.set(asset.id,{...asset,label:name});
    objects.push({id:'prop-'+objects.length,kind:'ground',label:name,terrain:'prop',
      texture:asset.id,textureMode:'contain',points:rectangle([+x,+y],[round(+x + +w),round(+y + +h)])});
  }
  const project={...newProject(),id:'editor-'+data.id,name:data.name+' · 陈设',version,objects,images:[...images.values()],
    grid:{cols:Math.ceil(width/meters),rows:Math.ceil(height/meters),meters,extentMeters:[width,height]}};
  if (!objects.length) throw Error('未找到陈设 '+data.id);
  validateProject(project);
  return project;
}

export function placeFurniture(svg,base,input) {
  validateProject(input);
  const {version,objects,...header}=input;
  const positions=objects.map(o=>o.points[0]);
  const expected=base.objects.map((o,i)=>({...o,points:o.points.map(p=>p.map((v,k)=>
    round(v-o.points[0][k]+positions[i]?.[k])))}));
  if (!isDeepStrictEqual({...header,version:base.version,objects:base.objects},base)||
      !isDeepStrictEqual(objects,expected)) throw Error('房间陈设层仅支持平移原陈设。');
  let index=0;
  const result=svg.replace(furniture,(tag,file,name,x,y)=>{
    const [u,v]=positions[index++];
    return tag.replace(' x="'+x+'" y="'+y+'"',' x="'+u+'" y="'+v+'"');
  });
  if (index!==objects.length) throw Error('陈设数量与房间不一致。');
  return result;
}
