// Stringified into the installed desktop page. Call at detail zoom, where
// the two city alleys are visible. The neutral road-edge underlay is intentional.
export async function inspectCityRoads(svg) {
  const groups = {}, errors = [], images = [];
  const view = svg?.ownerDocument?.defaultView;
  if (!view) return {ok:false,groups,images,errors:['Missing live city SVG']};
  const page = new URL(view.location.href);
  page.hash = '';
  const patterns = new Map(), decoded = new Map();
  for (const p of svg.querySelectorAll('pattern[id]')) {
    patterns.set(p.id,patterns.has(p.id) ? null : p);
  }

  // Follow the winning CSS paint server, including absolute document URLs.
  // An unused pattern in <defs> or a vector hatch alone cannot satisfy this.
  async function texture(stroke) {
    const match = /^url\(\s*["']?([^"')]+)["']?\s*\)/.exec(stroke);
    if (!match) return 'solid or missing stroke';
    let ref;
    try { ref = new URL(match[1],page); } catch { return 'invalid stroke URL'; }
    const id = ref.hash.slice(1);
    ref.hash = '';
    const pattern = ref.href === page.href && patterns.get(id);
    if (!pattern || !pattern.width.baseVal.value || !pattern.height.baseVal.value) return 'invalid pattern';
    const image = pattern.querySelector('image');
    if (!image?.href.baseVal || !image.width.baseVal.value || !image.height.baseVal.value) return 'missing pattern image';
    const style = view.getComputedStyle(image);
    if (style.display==='none' || style.visibility==='hidden' || Number(style.opacity)===0) return 'hidden pattern image';
    let url;
    try { url = new URL(image.href.baseVal,page); } catch { return 'invalid image URL'; }
    if (url.origin!==page.origin || !/^\/api\/packages\/maps\/m7-layout-capital\/[^/]+\/files\/assets\/.+\.(?:webp|png|jpe?g|avif)$/i.test(url.pathname)) {
      return 'not a packaged city image';
    }
    if (!decoded.has(url.href)) {
      const img = new view.Image();
      img.src = url.href;
      let valid = false;
      try {
        await img.decode();
        valid = img.naturalWidth>0 && img.naturalHeight>0 && img.complete;
      } catch { /* retained as a failed sample */ }
      decoded.set(url.href,valid);
      images.push({path:url.pathname,width:img.naturalWidth,height:img.naturalHeight,valid});
    }
    return decoded.get(url.href) ? null : 'image decode failed';
  }

  const lanes = [...svg.querySelectorAll('path[data-lane]:not(.road-edge)')];
  const roads = [...svg.querySelectorAll('.road:not(.road-edge):not([data-lane])')];
  const laneIds = new Set(lanes.map(p=>p.getAttribute('data-lane')).filter(Boolean));
  if (laneIds.size!==lanes.length) errors.push('Duplicate or unnamed lane');
  for (const [name,expected,paths] of [
    ['lanes',74,lanes],
    ['outside',4,roads.filter(p=>p.closest('.outside-roads'))],
    ['city',6,roads.filter(p=>!p.closest('.outside-roads'))],
  ]) {
    const group = groups[name] = {expected,total:paths.length,textured:0,solid:0};
    if (paths.length<expected) errors.push(name+': expected at least '+expected+', found '+paths.length);
    const failures = new Map();
    for (const path of paths) {
      const style = view.getComputedStyle(path);
      const hidden = style.display==='none' || style.visibility==='hidden' ||
        Number(style.opacity)===0 || Number(style.strokeOpacity)===0 || !parseFloat(style.strokeWidth);
      const reason = hidden ? 'hidden stroke' : await texture(style.stroke);
      if (!reason) { group.textured++; continue; }
      if (reason==='solid or missing stroke') group.solid++;
      const label = path.getAttribute('data-lane') || path.getAttribute('class');
      if (!failures.has(reason)) failures.set(reason,{count:0,label});
      failures.get(reason).count++;
    }
    for (const [reason,{count,label}] of failures) errors.push(name+': '+count+' '+reason+' ('+label+')');
  }
  return {ok:errors.length===0,groups,images,errors};
}
