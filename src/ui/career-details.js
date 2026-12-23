import { escapeHtml } from './html.js';

const rows = value => Array.isArray(value) ? value : [];
const names = values => rows(values).map(v => v?.name ?? v).filter(Boolean).join('、');
const tradition = { arcane:'奥术', divine:'神术', any:'法术' };

export function careerDetails(item) {
  const sections = [];
  const line = (label, value) => {
    if (value) sections.push('<p class="rpg-cb-desc"><b>' + escapeHtml(label) + '</b>　' + escapeHtml(String(value)) + '</p>');
  };
  const fold = (title, lines) => {
    if (!lines.length) return;
    sections.push('<details><summary>' + escapeHtml(title) + '</summary><ol class="rpg-cb-effect-list">' +
      lines.map(v => '<li>' + escapeHtml(v) + '</li>').join('') + '</ol></details>');
  };
  line('使用方式', { reference:'仅供查阅', assisted:'辅助处理，条件由 GM 复核', automatic:'自动处理' }[item.support]);
  line('资料待补', names(item.missing));
  line('所属职业', item.baseClassName);
  const pre = item.prerequisites;
  if (pre) {
    line('入职条件', [
      pre.bab && '基本攻击 +' + pre.bab,
      pre.minimumSpellLevel && pre.minimumSpellLevel + ' 环' + (tradition[pre.spellTradition] || '法术'),
      ...rows(pre.skills).map(s => s?.name + ' ' + s?.ranks + ' 级'),
    ].filter(Boolean).join(' · '));
    line('GM 核对', names(pre.manual));
  }
  line('职业成长', [item.hitDie, item.skillRanksPerLevel && '每级技能点 ' + item.skillRanksPerLevel + ' + 智力调整值',
    item.hpPerRank && '每阶生命 +' + item.hpPerRank].filter(Boolean).join(' · '));
  line('本职技能', names(item.classSkills));
  for (const [key, label] of [['replaces','替换'], ['alters','调整'], ['grants','获得']]) {
    line(label, rows(item[key]).map(v => (v?.level ? v.level + ' 级 ' : '') + (v?.name ?? v)).join('、'));
  }
  const levels = rows(item.levelTable).map((r, index) => {
    const level = index + 1;
    const features = rows(item.classFeatures).filter(f => f?.level === level);
    const slots = Object.entries(item.spellSlotsByLevel?.[level] || {}).map(([k,v]) => k + ' 环×' + v);
    return [level + ' 级', '攻击 +' + r?.bab, '强韧 / 反射 / 意志 ' + [r?.fort,r?.ref,r?.will].join('/'),
      names(features), item.spellcasting?.advanceWhen?.[index] && '推进原施法职业', slots.length && '基础位 ' + slots.join('、')].filter(Boolean).join(' · ');
  });
  fold('逐级成长（' + levels.length + ' 级）', levels);
  fold('神话道途成长', rows(item.ranks).map(r => [r?.rank + ' 阶', '神话之力 ' + r?.power, names(r?.features)].join(' · ')));
  fold('可选能力', [item.choices, ...Object.values(item.optionGroups || {})].map(names).filter(Boolean));
  return sections.length ? '<div class="rpg-cb-section">' + sections.join('') + '</div>' : '';
}
