import {availablePacks} from './library.mjs';
import {openMap} from './build.mjs';
import {buildMapArchive,inspectMapArchive} from '../../src/packages/map-archive.js';
import {STUDIO_MAPS} from '../studio-catalogue.mjs';

// The server accepts catalogue IDs, never project paths or arbitrary recipe names.
export async function editorRecipe(id,digest,open=openMap) {
  if (!STUDIO_MAPS.slice(1).some(s=>s.id===id)) throw Error('未找到匹配的内置场景，请核对工程编号。');
  let current=await open(id);
  if(open===openMap && digest!==current.base.project.sourceDigest)for(const pack of Object.keys(await availablePacks())) {
    const alt=await open(id,{pack});
    if(alt.base.project.sourceDigest===digest){current=alt;break;}
  }
  if (digest===current.base.project.sourceDigest) {
    return {async prepare(input,preview) {
      const {base,compile,spec}=current;
      if ([spec.version,spec.reference.version].includes(input.version))
        throw Error('不能覆盖历史地图，请指定新版本。');
      const built=await compile(input.version,new Map([[id,input]]),preview);
      if (!preview&&input.version===spec.edition) {
        const expected=inspectMapArchive(buildMapArchive(await compile(input.version,new Map()))).fingerprint;
        if (inspectMapArchive(buildMapArchive(built)).fingerprint!==expected) throw Error('手改工程请另存新版本。');
      }
      return {built,spec:base.spec,edit:{source:built.source},base};
    }};
  }
  const {base,compile,index}=await open(id,{studio:false});
  const original=inspectMapArchive(buildMapArchive(await compile(base.project.version,new Map([[id,base.project]]))));
  return {spec:base.spec,source:base.source,index,original};
}
