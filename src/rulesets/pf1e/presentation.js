import { spellAim } from './spell-aim.js';
import { sheet } from './character-sheet.js';
import { visionPanel } from './vision-panel.js';
import { attackDialog } from './attack-dialog.js';
import { openLevelUpWizard } from './level-up-wizard.js';
import { pf1eSpellClasses, pf1eSpellMetadata } from './spell-index.js';
import { spellLevelFor } from './casting.js';
import { renderCastingList } from './casting-sheet.js';

const names = '酸液飞溅 冻结射线 眩晕术 魔法飞弹 燃烧之手 油腻术 法师护甲 护盾术 侦测魔法 光亮术 稳定伤势 治疗轻伤 祝福术 防护邪恶 灼热射线 隐形术 镜影术 蛛网术 树肤术 火球术 闪电束 加速术 飞行术 解除魔法 任意门 高等隐形术 石肤术 传送术 寒冰锥 解离术 高等传送术 虹光喷射 阳炎爆 心灵屏障 真言术：死'.split(' ');
const ids = 'acid-splash ray-of-frost daze magic-missile burning-hands grease mage-armor shield'.split(' ')
  .map(id => 'pf1e-' + id).concat(names.slice(8).map(name => 'chm-spell-' + name.replace('：', '-')));

function spellGlyph(item) {
  let index = ids.indexOf(item.id);
  const meta = pf1eSpellMetadata(item.id);
  if (index < 0 && Number.isInteger(meta?.spellGlyph)) index = meta.spellGlyph;
  if (index < 0 && ['spell', 'spells'].includes(item.category)) {
    index = names.indexOf(String(item.name || '').replace(/[（(]\d+环[）)]$/, ''));
  }
  if (index < 0) return null;
  return { index, label: names[index] || meta?.name || item.name, resource: 'spellGlyphs' };
}

function castingOptions(sources, spellId) {
  const options = sources.map(source => ({
    id: source.id, name: source.name, level: spellLevelFor(source, spellId), pools: source.pools,
    known: (source.type === 'spontaneous' ? source.knownSpellIds : source.spellbook).includes(spellId),
  })).filter(s => s.known && s.level != null);
  return { options, castingSourceId: options[0]?.id, chooseSource: sources.length > 1 };
}

export const pf1ePresentation = Object.freeze({
  sheet, spellAim, visionPanel, openLevelUpWizard, attackDialog,
  castingOptions, spellLevelFor, spellGlyph, renderCastingList,
  spellFilters: () => ({
    classes: pf1eSpellClasses(), schools: ['防护','咒法','预言','惑控','塑能','幻术','死灵','变化'],
  }),
});
