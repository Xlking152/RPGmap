import { CanvasTexture, MeshStandardMaterial, SRGBColorSpace } from 'three';
import { DEFAULT_DICE_FONT, getDice3dSpec } from '../../contracts/dice3d.js';
import { getPolyhedronData } from './geometry.js';

const TEXTURE_SIZE = 256;

const DEFAULT_PALETTES = Object.freeze({
  default: Object.freeze({
    fill: '#1e293b',
    edge: '#475569',
    text: '#f8fafc',
    stroke: '#0f172a',
    roughness: 0.42,
    metalness: 0.14,
  }),
  'd100-tens': Object.freeze({
    fill: '#1e3a5f',
    edge: '#38bdf8',
    text: '#f8fafc',
    stroke: '#0c1f35',
    roughness: 0.36,
    metalness: 0.18,
  }),
  'd100-ones': Object.freeze({
    fill: '#292524',
    edge: '#a8a29e',
    text: '#fef3c7',
    stroke: '#1c1917',
    roughness: 0.36,
    metalness: 0.15,
  }),
  critSuccess: Object.freeze({
    fill: '#14532d',
    edge: '#4ade80',
    text: '#fef08a',
    stroke: '#052e16',
    roughness: 0.28,
    metalness: 0.25,
  }),
  critFail: Object.freeze({
    fill: '#7f1d1d',
    edge: '#f87171',
    text: '#fee2e2',
    stroke: '#450a0a',
    roughness: 0.32,
    metalness: 0.2,
  }),
});

function needsUnderline(label) {
  return label === '6' || label === '9';
}

function resolvePalette(dieType, { critSuccess = false, critFail = false, appearance = null } = {}) {
  if (critSuccess) return DEFAULT_PALETTES.critSuccess;
  if (critFail) return DEFAULT_PALETTES.critFail;
  if (appearance?.material) {
    const mat = appearance.material;
    const base = {
      fill: mat.bodyColor || DEFAULT_PALETTES.default.fill,
      edge: mat.edgeColor || DEFAULT_PALETTES.default.edge,
      text: mat.labelColor || DEFAULT_PALETTES.default.text,
      stroke: '#0b1120',
      roughness: Number.isFinite(Number(mat.roughness)) ? Number(mat.roughness) : 0.38,
      metalness: Number.isFinite(Number(mat.metalness)) ? Number(mat.metalness) : 0.16,
      type: mat.type || 'stone',
    };
    if (dieType === 'd100-ones') {
      return { ...base, edge: base.text };
    }
    return base;
  }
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

function drawSafeSvgOnCanvas(ctx, svgMarkup, size, texture) {
  if (typeof Image === 'undefined' || !svgMarkup) return false;
  try {
    const img = new Image();
    const encoded = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`;
    img.onload = () => {
      try {
        const pad = size * 0.24;
        ctx.drawImage(img, pad, pad, size - pad * 2, size - pad * 2);
        if (texture) texture.needsUpdate = true;
      } catch {}
    };
    img.src = encoded;
    return true;
  } catch {
    return false;
  }
}

function drawGhostFaceCanvas() {
  const canvas = document.createElement('canvas');
  canvas.width = TEXTURE_SIZE;
  canvas.height = TEXTURE_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const size = TEXTURE_SIZE;
  const grad = ctx.createRadialGradient(size * 0.5, size * 0.5, 12, size * 0.5, size * 0.5, size * 0.72);
  grad.addColorStop(0, 'rgba(186, 230, 253, 0.42)');
  grad.addColorStop(1, 'rgba(56, 189, 248, 0.16)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = 'rgba(224, 242, 254, 0.55)';
  ctx.lineWidth = 8;
  ctx.strokeRect(8, 8, size - 16, size - 16);
  return canvas;
}

function drawStandardFaceCanvas(label, palette, dieType, { font = DEFAULT_DICE_FONT, faceOverride = null } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = TEXTURE_SIZE;
  canvas.height = TEXTURE_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { canvas, pendingSvg: null };

  const size = TEXTURE_SIZE;
  ctx.fillStyle = palette.fill;
  ctx.fillRect(0, 0, size, size);

  // 高对比度内描边增强多面体棱线辨识度
  ctx.strokeStyle = palette.edge;
  ctx.lineWidth = 10;
  ctx.strokeRect(8, 8, size - 16, size - 16);

  if (faceOverride?.svg) {
    return { canvas, ctx, pendingSvg: faceOverride.svg };
  }

  const displayLabel = faceOverride?.text || label;
  const fontFamily = font || DEFAULT_DICE_FONT;
  const typo = resolveStandardFaceTypography(displayLabel, dieType);
  let fontSize = typo.fontSize;

  ctx.font = `800 ${fontSize}px ${fontFamily}`;
  const maxWidth = size * 0.46;
  const measured = ctx.measureText(displayLabel);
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
  ctx.strokeText(displayLabel, cx, cy);

  ctx.fillStyle = palette.text;
  ctx.fillText(displayLabel, cx, cy);

  if (!faceOverride?.text && needsUnderline(displayLabel)) {
    const underlineY = cy + fontSize * 0.44;
    ctx.fillStyle = palette.text;
    ctx.fillRect(cx - fontSize * 0.28, underlineY, fontSize * 0.56, 6);
  }

  return { canvas, ctx, pendingSvg: null };
}

function drawTetrahedronFaceCanvas(cornerLabels, palette, font = DEFAULT_DICE_FONT) {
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

  const spots = [
    { x: size * 0.5, y: size * 0.22, rot: 0 },
    { x: size * 0.25, y: size * 0.72, rot: (2 * Math.PI) / 3 },
    { x: size * 0.75, y: size * 0.72, rot: -(2 * Math.PI) / 3 },
  ];

  ctx.font = `800 58px ${font || DEFAULT_DICE_FONT}`;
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
    this.ghostTexture = null;
    this.disposables = new Set();
  }

  getGhostTexture() {
    if (this.ghostTexture) return this.ghostTexture;
    const canvas = drawGhostFaceCanvas();
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.needsUpdate = true;
    this.ghostTexture = texture;
    return texture;
  }

  getStandardTexture(dieType, label, paletteKey, palette, { font = DEFAULT_DICE_FONT, faceOverride = null } = {}) {
    const overrideKey = faceOverride ? `${faceOverride.text || ''}:${faceOverride.svg || ''}` : '';
    const cacheKey = `${dieType}:${paletteKey}:${font}:${label}:${overrideKey}`;
    if (this.textureCache.has(cacheKey)) return this.textureCache.get(cacheKey);
    const { canvas, ctx, pendingSvg } = drawStandardFaceCanvas(label, palette, dieType, { font, faceOverride });
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.needsUpdate = true;
    if (pendingSvg && ctx) {
      drawSafeSvgOnCanvas(ctx, pendingSvg, TEXTURE_SIZE, texture);
    }
    this.textureCache.set(cacheKey, texture);
    return texture;
  }

  /**
   * 按校准后的 faceRemap（faceRemap[meshFaceIndex] = labelIndex）生成每面材质数组。
   * 支持四层外观继承（appearance）、自定义逐面文字/SVG、以及暗骰幽灵骰（ghost: true）。
   */
  createMaterialsForDie(dieType, faceRemap, {
    dropped = false,
    critSuccess = false,
    critFail = false,
    ghost = false,
    appearance = null,
  } = {}) {
    const spec = getDice3dSpec(dieType);
    if (!spec || spec.composite) throw new Error(`Unsupported 3D die type: ${dieType}`);

    if (ghost) {
      const ghostTex = this.getGhostTexture();
      const materials = [];
      for (let i = 0; i < spec.faceCount; i += 1) {
        const mat = new MeshStandardMaterial({
          map: ghostTex,
          color: 0xbae6fd,
          roughness: 0.18,
          metalness: 0.1,
          transparent: true,
          opacity: 0.44,
          depthWrite: false,
        });
        this.disposables.add(mat);
        materials.push(mat);
      }
      return materials;
    }

    const palette = resolvePalette(dieType, { critSuccess, critFail, appearance });
    const paletteKey = critSuccess
      ? 'critSuccess'
      : (critFail
        ? 'critFail'
        : `${palette.fill}|${palette.edge}|${palette.text}|${palette.roughness}|${palette.metalness}`);
    const font = appearance?.font || DEFAULT_DICE_FONT;
    const dieFaces = appearance?.faces?.[dieType] || null;
    const baseOpacity = dropped ? 0.92 : (palette.type === 'glass' ? 0.84 : 1.0);

    if (spec.geometry === 'tetrahedron') {
      const poly = getPolyhedronData(dieType);
      return poly.faces.map(faceVertices => {
        const cornerLabels = faceVertices.map(vertexIndex => {
          const mappedLabelIndex = faceRemap[vertexIndex] ?? vertexIndex;
          const rawLabel = spec.labels[mappedLabelIndex] ?? String(mappedLabelIndex + 1);
          return dieFaces?.[rawLabel]?.text || rawLabel;
        });
        const canvas = drawTetrahedronFaceCanvas(cornerLabels, palette, font);
        const texture = new CanvasTexture(canvas);
        texture.colorSpace = SRGBColorSpace;
        texture.needsUpdate = true;
        this.disposables.add(texture);
        const mat = new MeshStandardMaterial({
          map: texture,
          roughness: palette.roughness,
          metalness: palette.metalness,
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
      const faceOverride = dieFaces?.[label] || null;
      const texture = this.getStandardTexture(dieType, label, paletteKey, palette, { font, faceOverride });
      const mat = new MeshStandardMaterial({
        map: texture,
        roughness: palette.roughness,
        metalness: palette.metalness,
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
    if (this.ghostTexture) {
      this.ghostTexture.dispose?.();
      this.ghostTexture = null;
    }
    for (const item of this.disposables) {
      item.dispose?.();
    }
    this.disposables.clear();
  }
}
