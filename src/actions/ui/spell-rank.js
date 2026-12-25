import { escapeHtml } from '../../ui/html.js';

export function selectSpellRank(spell, value = '') {
  for (const key of [
    'repeatOf',
    'focusedTargetId',
    'preparedSlotId',
    'slotLevel',
    'heighten',
    'prepareOnCast',
    'metamagic',
  ])
    delete spell[key];
  if (!value) return;
  if (value.startsWith('repeat:')) {
    spell.repeatOf = value.slice(7);
    return;
  }
  const [rank, raised, fill, meta, exchange] = value.split('/');
  if (exchange) spell.preparedSlotId = decodeURIComponent(exchange);
  spell.slotLevel = Number(rank);
  if (raised === '1') spell.heighten = true;
  if (meta) spell.metamagic = meta.split(',');
  if (fill === '1') spell.prepareOnCast = true;
}

export function spellRankPicker(options, repeat, repeatOf) {
  if (!options || (!repeat && options.length < 2)) return '';
  return `<select data-spell-rank aria-label="消耗法术位" title="代付只更换消耗的环位。升阶会提高有效环级与豁免 DC。">
    ${repeat ? `<option value="repeat:${escapeHtml(repeat.repeatOf)}"${repeatOf ? ' selected' : ''}>续用原法术${repeat.unlimited ? '' : ' · 剩 ' + (repeat.displayUses ?? repeat.remaining) + ' 次'}${repeat.available ? ' · 不扣环位' : ' · 本轮已用'}</option>` : ''}
    ${options.map((o) => `<option value="${o.slotLevel}/${+!!o.heighten}/${+!!o.prepareOnCast}${o.metamagic || o.exchangeName ? '/' + (o.metamagic || []).join(',') : ''}${o.exchangeName ? '/' + escapeHtml(encodeURIComponent(o.preparedSlotId)) : ''}"${o.selected && !repeatOf ? ' selected' : ''}>${escapeHtml(o.label)}</option>`).join('')}
  </select>`;
}
