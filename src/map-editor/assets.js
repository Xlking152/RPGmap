import { imageTypes } from './project.js';

function bytes(data) {
  const raw = atob(data);
  const result = new Uint8Array(raw.length);
  for (let i=0; i<raw.length; i++) result[i] = raw.charCodeAt(i);
  return result;
}

export function usedImages(project) {
  const ids = new Set(Object.values(project.finishes || {}));
  for (const bp of project.blueprints || []) for (const id of bp.dependencies || []) ids.add(id);
  for (const layer of project.backgrounds || []) ids.add(layer.assetId);
  for (const item of project.objects) {
    for (const key of ['texture','underlay','ruin','alternate','leaf']) if (item[key]) ids.add(item[key]);
  }
  return (project.images || []).filter(a => ids.has(a.id));
}

// The service validates raw contents before the browser gets a preview URL.
// This includes authoring files from other machines, even with known names.
export function imageStore(fetchImpl) {
  const cache = new Map();
  const controller = new AbortController();
  let library;
  const pending=new Map();
  async function request(route, options) {
    const response = await fetchImpl('/api/manage/maps/' + route, {
      credentials:'same-origin', signal:controller.signal, ...options,
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || '图片校验失败，请检查管理权限与大小。');
    return result;
  }
  const inspect = (body,type) => request('inspect-image', { method:'POST', headers:{'Content-Type':type}, body });
  async function decode(asset, candidates) {
    if (cache.has(asset.id)) return;
    const url = URL.createObjectURL(new Blob([bytes(asset.data)],{type:asset.type}));
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      if (asset.type !== 'image/svg+xml' && (image.naturalWidth !== asset.width || image.naturalHeight !== asset.height)) {
        throw new Error();
      }
      if (!controller.signal.aborted && !cache.has(asset.id)) {
        cache.set(asset.id,{url,asset,candidates});
        return;
      }
    } catch {
      URL.revokeObjectURL(url);
      throw new Error('图片未能完整解码或方向与记录不符，请重新导出正向静态图片。');
    }
    URL.revokeObjectURL(url);
  }
  return {
    url:id => cache.get(id)?.url,
    candidates:id => cache.get(id)?.candidates || [],
    library:async () => library ??= await request('materials'),
    async read(file) {
      if (file.size > 10*1024*1024) throw new Error('单图不能超过 10 MiB。');
      if (file.type && ![...imageTypes,'application/octet-stream'].includes(file.type)) throw new Error('请选择 PNG、JPEG、WebP 或静态 SVG。');
      const {asset,candidates} = await inspect(file,file.type || 'application/octet-stream');
      await decode(asset,candidates);
      return { ...asset, label:file.name.slice(0,96) };
    },
    async material(entry) {
      const id=entry.imageId;
      if(!cache.has(id) && !pending.has(id)) pending.set(id,request('materials?id='+encodeURIComponent(entry.id)).then(async asset=>{
        if(asset.id!==id) throw new Error('素材库已更换，请重新打开编辑器。');
        await decode(asset,[]);
        return asset;
      }).finally(()=>pending.delete(id)));
      const asset=cache.get(id)?.asset || await pending.get(id);
      return { ...asset, label:(entry.purpose || entry.id).slice(0,96) };
    },
    async restore(project) {
      for (const record of project.images || []) {
        const hit = cache.get(record.id);
        const {asset,candidates} = hit || await inspect(bytes(record.data),record.type);
        if (['type','id','data','width','height'].some(key => asset[key] !== record[key])) {
          throw new Error('图片内容或尺寸不一致 · ' + record.label);
        }
        if (!hit) await decode(asset,candidates);
      }
    },
    prune(keep) {
      for (const [id,entry] of cache) if (!keep.has(id)) {
        URL.revokeObjectURL(entry.url);
        cache.delete(id);
      }
    },
    close() { controller.abort(); this.prune(new Set()); },
  };
}

// A small quota in localStorage can lose a project with a single backdrop.
// Keep the last manual save and the recovery snapshot in distinct IDB slots.
export function projectSlot(slot, project) {
  return new Promise((resolve,reject) => {
    const open = indexedDB.open('rpgmap-editor',1);
    open.onupgradeneeded = () => open.result.createObjectStore('projects');
    open.onerror = open.onblocked = () => reject(new Error('无法访问本机工程副本。'));
    open.onsuccess = () => {
      const db = open.result, tx = db.transaction('projects',project ? 'readwrite' : 'readonly');
      const store = tx.objectStore('projects');
      const task = project ? store.put(project,slot) : store.get(slot);
      tx.oncomplete = () => resolve(task.result);
      tx.onabort = () => reject(new Error('工程副本不可用，请检查浏览器的本机存储空间。'));
      db.close();
    };
  });
}
