import { escapeHtml as esc } from '../../ui/html.js';
import { careerSkill, findSkill, standardSkillId } from './careers.js';

const signed = n => n>0?'+'+n:String(n);
const label = (image,text) => `<span class="ci-item">${image}${esc(text)}</span>`;

// Only present the validated plan. The wizard never performs a speculative
// operation on the live actor to draw the before / after columns.
export function careerReview(system,preview,feats,abilityNames,art) {
  const {before={},after={},mythic,abilityBump,pool}=preview;
  const row=(name,old,next,change,image='')=>`<tr><td>${label(image,name)}</td>
    <td>${esc(old)}</td><td>${esc(next)}</td><td class="${change==='—'?'':'rpg-lu-diff-pos'}">${esc(change)}</td></tr>`;
  function number(name,old,next,unit='',image='',format=String) {
    if (!Number.isFinite(old) || !Number.isFinite(next)) return '';
    return row(name,format(old)+unit,format(next)+unit,old===next?'—':signed(next-old),image);
  }
  const cls={id:preview.classId,name:preview.className};
  const rows=[
    number('总等级',before.totalLevel,after.totalLevel,' 级'),
    number([cls.name,preview.archetypeName].filter(Boolean).join(' · '),preview.prevClassLevel,preview.nextClassLevel,
      mythic?' 阶':' 级',art(cls,'classes',24)),
    number('最大生命值',before.hpMax,after.hpMax),
  ];
  const extra=[];
  if (mythic) {
    extra.push(`神话之力 ${preview.power} 次 · d${preview.surgeDie}`);
  } else {
    rows.push(number('基本攻击加值',before.bab,after.bab,'','',signed));
    const saves=['fort','ref','will'];
    const group=f=>saves.map(f).join(' / ');
    if (saves.every(k=>Number.isFinite(before[k]) && Number.isFinite(after[k]))) {
      rows.push(row('强韧 / 反射 / 意志',group(k=>signed(before[k])),group(k=>signed(after[k])),
        group(k=>after[k]===before[k]?'—':signed(after[k]-before[k]))));
    }
    if (pool) extra.push(`${pool.name} · 上限 ${pool.max}`);
    const slots=Object.entries(preview.spellSlotsDelta || {}).filter(([,n])=>n)
      .map(([level,n])=>`${level} 环 ${signed(n)}`);
    if (slots.length) extra.push('法术位变化 · '+slots.join('、'));
  }
  if (abilityBump) {
    const score=system.attributes[abilityBump];
    rows.push(number(abilityNames[abilityBump] || abilityBump,score,score+(mythic?preview.abilityPoints:1)));
  }
  for (const [id,n] of Object.entries(preview.skillAllocations || {})) {
    if (!(n>0)) continue;
    const skill=findSkill(system.skills || [],id) || careerSkill(id);
    const old=skill.ranks || 0;
    rows.push(number(skill.name,old,old+n,' 级',art({...skill,id:standardSkillId(skill)||id},'skills',24)));
  }
  const options=(preview.choices || []).flatMap(g=>g.options || []);
  const gained=[
    ...(preview.autoFeatures || []),
    ...(preview.chosenFeatures || []).map(id=>options.find(o=>o.id===id) || {id,name:id}),
    ...(preview.chosenFeats || []).map(id=>feats.find(f=>f.id===id) || {id,name:id}),
  ];
  const remaining=preview.skillRanksPerLevel-preview.allocatedSkillRanks;
  return `<table class="rpg-lu-diff-table">
    <thead><tr><th>数值项</th><th>升级前</th><th>升级后</th><th>变化</th></tr></thead>
    <tbody>${rows.join('')}</tbody></table>
    <div class="rpg-lu-choice-box ci-review">
      <div class="rpg-lu-section-title">本级新增特性与专长</div>
      <div>${gained.map(f=>label(art(f.ref?{...f,id:f.ref}:f,'features',26),f.name)).join('') || '无'}</div>
      ${extra.map(text=>`<span>${esc(text)}</span>`).join('')}
    </div>
    ${remaining>0?`<div class="ci-note ci-alert">还有 ${remaining} 点技能点未分配，可返回上一步调整。</div>`:''}`;
}
