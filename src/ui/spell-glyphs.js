import { escapeHtml } from './html.js';
import { pf1eSpellMetadata } from '../rulesets/pf1e/spell-index.js';

// One same-origin sprite for the spellbook, prepared actions and quick slots.
const sprite = new URL('./spell-glyphs.svg', import.meta.url).href;
const names = '酸液飞溅 冻结射线 眩晕术 魔法飞弹 燃烧之手 油腻术 法师护甲 护盾术 侦测魔法 光亮术 稳定伤势 治疗轻伤 祝福术 防护邪恶 灼热射线 隐形术 镜影术 蛛网术 树肤术 火球术 闪电束 加速术 飞行术 解除魔法 任意门 高等隐形术 石肤术 传送术 寒冰锥 解离术 高等传送术 虹光喷射 阳炎爆 心灵屏障 真言术：死'.split(' ');
const ids = 'acid-splash ray-of-frost daze magic-missile burning-hands grease mage-armor shield'.split(' ')
  .map(id => 'pf1e-' + id).concat(names.slice(8).map(name => 'chm-spell-' + name.replace('：', '-')));

export function spellGlyph(item, size = 32) {
  if (!item || typeof item !== 'object') return '';
  let index = ids.indexOf(item.id);
  const meta = pf1eSpellMetadata(item.id);
  if (index < 0 && Number.isInteger(meta?.spellGlyph)) index = meta.spellGlyph;
  if (index < 0 && ['spell', 'spells'].includes(item.category)) {
    index = names.indexOf(String(item.name || '').replace(/[（(]\d+环[）)]$/, ''));
  }
  if (index < 0) return '';
  size = Math.max(10, Math.min(256, Number(size) || 32));
  const label = escapeHtml(names[index] || meta?.name || item.name);
  return `<svg role="img" aria-label="${label}" class="spell-glyph" data-spell-glyph="${index}" viewBox="0 0 48 48" width="${size}" height="${size}"><title>${label}</title><use href="${sprite}#spell-${index}"/></svg>`;
}
