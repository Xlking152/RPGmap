import { escapeHtml as esc } from '../html.js';
import { field, select } from './inputs.js';
import { checkCard } from '../../rule-cards/data.js';

export function passivePreview(root, service, actor, effects, cardId) {
  let current;
  root.hidden = true;
  root.innerHTML = `<div class="rc-pair">${select('预览情境','situation',
    [['melee','近战攻击'],['ranged','远程攻击'],['fear','恐惧豁免'],['none','无触发条件']]) +
    field('距离（尺）','distance',30,'number')}</div><div class="rc-panel"></div>`;
  const situation = root.querySelector('select'), feet = root.querySelector('input');
  const panel = root.querySelector('.rc-panel');
  function draw() {
    const attackType = situation.value;
    const meters = feet.valueAsNumber * 0.3;
    feet.parentElement.hidden = attackType !== 'ranged';
    try {
      checkCard(attackType !== 'ranged' || (meters >= 0 && meters <= 9999 * 0.3),'预览距离须在 0 至 9999 尺之间');
      const trial = service.preview(actor,current,{cardId,effects,attackType,meters,fear:attackType==='fear'});
      const totals = trial.changes.filter(c=>c.target!=='system.combat.attack').map(c=>c.label+' '+c.before+' → '+c.after);
      const notes = trial.coverage.map(c=>c.label+'取「'+c.winner+'」的 '+c.value+'，「'+c.ignored+'」不叠加');
      if (current.changes.some(c=>service.isProtectionTarget(c.target))) notes.push('同种抗力或减伤采用最高值。');
      panel.innerHTML = [trial.state,...totals,...new Set(notes)].map(esc).join('<br>');
    } catch (err) { panel.textContent = err.message; }
  }
  root.oninput = event => { event.stopPropagation(); draw(); };
  return card => {
    root.hidden = !card;
    if (!card) { current = null; return; }
    if (current?.when !== card.when) situation.value = card.when === 'pointBlank' ? 'ranged' : card.when === 'always' ? 'none' : card.when;
    current = card;
    situation.parentElement.hidden = card.when === 'always';
    draw();
  };
}
