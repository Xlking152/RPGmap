import path from 'node:path';
import { renderCanvas } from './v4-map-canvas.mjs';

const imageTypes = {
  '.webp': 'webp', '.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.svg': 'svg+xml',
};

// Authoring only. Flatten the shared L1 artwork once so later cuts reuse a
// single map-sized image. Bound the decoded bitmap to at most 16 MiB.
export async function bakeRuinSurface({ width, height, patterns, assets }) {
  const scale = Math.min(32, 2048 / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const defs = patterns.join('').replace(/href="([^"]+)"/g, (_, href) => {
    const file = href.replaceAll('&quot;', '"').replaceAll('&apos;', "'")
      .replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
    const type = imageTypes[path.extname(file).toLowerCase()];
    if (!type || !assets.has(file)) throw new Error('Cannot bake L1 texture ' + file);
    return 'href="data:image/' + type + ';base64,' + assets.get(file).toString('base64') + '"';
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${width} ${height}">`
    + `<defs>${defs}</defs><rect width="${width}" height="${height}" fill="url(#standard-l3-ruin)"/></svg>`;
  const encoded = await renderCanvas(async markup => {
    const img = new Image();
    img.src = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml' }));
    try {
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      canvas.getContext('2d').drawImage(img, 0, 0);
      const data = canvas.toDataURL('image/webp', .88);
      if (!data.startsWith('data:image/webp;base64,')) throw new Error('WebP encoding failed');
      return data.split(',')[1];
    } finally {
      URL.revokeObjectURL(img.src);
    }
  }, svg);
  return Buffer.from(encoded, 'base64');
}
