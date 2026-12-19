import { CanvasTexture, MeshStandardMaterial, SRGBColorSpace } from 'three';
import { getDice3dSpec } from '../../contracts/dice3d.js';
import { getPolyhedronData } from './geometry.js';

const TEXTURE_SIZE = 256;

const DEFAULT_PALETTES = Object.freeze({
  default: Object.freeze({
    fill: '#1e293b',
    edge: '#334155',
    text: '#f8fafc',
    stroke: '#0f172a',
  }),
  'd100-tens': Object.freeze({
    fill: '#1e3a5f',
    edge: '#38bdf8',
    text: '#f8fafc',
    stroke: '#0c1f35',
  }),
  'd100-ones': Object.freeze({
    fill: '#292524',
    edge: '#a8a29e',
    text: '#fef3c7',
    stroke: '#1c1917',
  }),
  critSuccess: Object.freeze({
    fill: '#14532d',
    edge: '#4ade80',
    text: '#fef08a',
    stroke: '#052e16',
  }),
  critFail: Object.freeze({
    fill: '#7f1d1d',
    edge: '#f87171',
    text: '#fee2e2',
    stroke: '#450a0a',
  }),
});

function needsUnderline(label) {
  return label === '6' || label === '9';
}

function resolvePalette(dieType, { critSuccess = false, critFail = false } = {}) {
  if (critSuccess) return DEFAULT_PALETTES.critSuccess;
  if (critFail) return DEFAULT_PALETTES.critFail;
  return DEFAULT_PALETTES[dieType] || DEFAULT_PALETTES.default;
}

function resolveStandardFaceTypography(label, dieType) {
  const twoDigits = String(label || '').length >= 2;
  if (dieType === 'd20') {
    return { fontSize: twoDigits ? 54 : 72, offsetY: 4 };
  }
  if (dieType === 'd10' || dieType === 'd100-tens' || dieType === 'd100-ones') {
    return { fontSize: twoDigits ? 56 : 74, offsetY: -12 };
  }
  if (dieType === 'd12') {
    return { fontSize: twoDigits ? 66 : 86, offsetY: 2 };
  }
  return { fontSize: twoDigits ? 64 : 86, offsetY: 2 };
}

function drawStandardFaceCanvas(label, palette, dieType) {
  const canvas = document.createElement('canvas');
  canvas.width = TEXTURE_SIZE;
  canvas.height = TEXTURE_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const size = TEXTURE_SIZE;
  ctx.fillStyle = palette.fill;
  ctx.fillRect(0, 0, size, size);

  // 高对比度内描边增强多面体棱线辨识度
  ctx.strokeStyle = palette.edge;
  ctx.lineWidth = 10;
  ctx.strokeRect(8, 8, size - 16, size - 16);

  const fontFamily = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const typo = resolveStandardFaceTypography(label, dieType);
  let fontSize = typo.fontSize;

  ctx.font = `800 ${fontSize}px ${fontFamily}`;
  const maxWidth = size * 0.46;
  const measured = ctx.measureText(label);
  if (measured && measured.width > maxWidth && measured.width > 0) {
    fontSize = Math.max(24, Math.floor(fontSize * (maxWidth / measured.width)));
    ctx.font = `800 ${fontSize}px ${fontFamily}`;
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const cx = size / 2;
  const cy = size / 2 + typo.offsetY;

  ctx.lineJoin = 'round';
  ctx.lineWidth = 6;
  ctx.strokeStyle = palette.stroke;
  ctx.strokeText(label, cx, cy);

  ctx.fillStyle = palette.text;
  ctx.fillText(label, cx, cy);

  if (needsUnderline(label)) {
    const underlineY = cy + fontSize * 0.44;
    ctx.fillStyle = palette.text;
    ctx.fillRect(cx - fontSize * 0.28, underlineY, fontSize * 0.56, 6);
  }

  return canvas;
}

function drawTetrahedronFaceCanvas(cornerLabels, palette) {
  const canvas = document.createElement('canvas');
  canvas.width = TEXTURE_SIZE;
  canvas.height = TEXTURE_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const size = TEXTURE_SIZE;
  ctx.fillStyle = palette.fill;
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = palette.edge;
  ctx.lineWidth = 8;
  ctx.strokeRect(8, 8, size - 16, size - 16);

  // 三个顶点对应的 UV 位置在 canvas 中分别位于顶峰、左下、右下
  const spots = [
    { x: size * 0.5, y: size * 0.22, rot: 0 },
    { x: size * 0.25, y: size * 0.72, rot: (2 * Math.PI) / 3 },
    { x: size * 0.75, y: size * 0.72, rot: -(2 * Math.PI) / 3 },
  ];

  ctx.font = '800 58px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  for (let i = 0; i < 3; i += 1) {
    const spot = spots[i];
    const label = String(cornerLabels[i] ?? '');
    ctx.save();
    ctx.translate(spot.x, spot.y);
    ctx.rotate(spot.rot);
    ctx.lineWidth = 7;
    ctx.strokeStyle = palette.stroke;
    ctx.strokeText(label, 0, 0);
    ctx.fillStyle = palette.text;
    ctx.fillText(label, 0, 0);
    ctx.restore();
  }

  return canvas;
}

export class DiceTextureAtlas {
  constructor() {
    this.textureCache = new Map();
    this.disposables = new Set();
  }

  getStandardTexture(dieType, label, paletteKey, palette) {
    const cacheKey = `${dieType}:${paletteKey}:${label}`;
    if (this.textureCache.has(cacheKey)) return this.textureCache.get(cacheKey);
    const canvas = drawStandardFaceCanvas(label, palette, dieType);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.needsUpdate = true;
    this.textureCache.set(cacheKey, texture);
    return texture;
  }

  /**
   * 按校准后的 faceRemap（faceRemap[meshFaceIndex] = labelIndex）生成每面材质数组。
   */
  createMaterialsForDie(dieType, faceRemap, {
    dropped = false,
    critSuccess = false,
    critFail = false,
  } = {}) {
    const spec = getDice3dSpec(dieType);
    if (!spec || spec.composite) throw new Error(`Unsupported 3D die type: ${dieType}`);

    const paletteKey = critSuccess ? 'critSuccess' : (critFail ? 'critFail' : (DEFAULT_PALETTES[dieType] ? dieType : 'default'));
    const palette = resolvePalette(dieType, { critSuccess, critFail });
    const baseOpacity = dropped ? 0.92 : 1.0;

    if (spec.geometry === 'tetrahedron') {
      const poly = getPolyhedronData(dieType);
      return poly.faces.map(faceVertices => {
        const cornerLabels = faceVertices.map(vertexIndex => {
          const mappedLabelIndex = faceRemap[vertexIndex] ?? vertexIndex;
          return spec.labels[mappedLabelIndex] ?? String(mappedLabelIndex + 1);
        });
        const canvas = drawTetrahedronFaceCanvas(cornerLabels, palette);
        const texture = new CanvasTexture(canvas);
        texture.colorSpace = SRGBColorSpace;
        texture.needsUpdate = true;
        this.disposables.add(texture);
        const mat = new MeshStandardMaterial({
          map: texture,
          roughness: 0.38,
          metalness: 0.14,
          transparent: true,
          opacity: baseOpacity,
        });
        this.disposables.add(mat);
        return mat;
      });
    }

    const materials = [];
    for (let meshFaceIndex = 0; meshFaceIndex < spec.faceCount; meshFaceIndex += 1) {
      const labelIndex = faceRemap[meshFaceIndex] ?? meshFaceIndex;
      const label = spec.labels[labelIndex] ?? String(labelIndex + 1);
      const texture = this.getStandardTexture(dieType, label, paletteKey, palette);
      const mat = new MeshStandardMaterial({
        map: texture,
        roughness: 0.36,
        metalness: 0.15,
        transparent: true,
        opacity: baseOpacity,
      });
      this.disposables.add(mat);
      materials.push(mat);
    }
    return materials;
  }

  dispose() {
    for (const tex of this.textureCache.values()) {
      tex.dispose?.();
    }
    this.textureCache.clear();
    for (const item of this.disposables) {
      item.dispose?.();
    }
    this.disposables.clear();
  }
}
