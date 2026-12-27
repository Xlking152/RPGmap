import { contentImageAttributes } from '../content/references.js';
import { renderUiIcon } from '../ui/icons.js';
import { normalizeHealthBand, healthBandColor } from '../health/injury.js';

// Only read the audience's projected view. Restricted actors may expose a
// health band, but neither synthetic actor data nor timed statuses.
export function initiativeStripHtml(combat, api, escape, compact = false) {
  const order = combat?.combatants;
  if (combat?.state !== 'active' || !order?.length) return '';
  const current = combat.turnHidden ? -1 : combat.turnIndex;
  const definitions = new Map((api.status?.getDefinitions?.() || []).map(def => [String(def.id), def.name]));
  const expired = new Set();
  const cards = order.map(({ tokenId, initiative }, index) => {
    const view = api.combat?.tokenView?.(tokenId);
    const { token, actor } = view || {};
    const name = String(token?.name || view?.name || actor?.name || '未知棋子');
    const warning = [];
    if (token && !token.audienceRestricted && !actor?.audienceRestricted) {
      for (const effect of [...(actor?.effects || []), ...(token.effects || [])]) {
        const label = definitions.get(String(effect.definitionId)) || effect.label || '状态';
        if (effect.enabled !== false && effect.duration?.remaining === 1) {
          warning.push(`${label}剩 1 ${effect.duration.unit === 'rounds' ? '轮' : '回合'}`);
        } else if (effect.expiredAt?.round === combat.round && effect.expiredAt.turn === current) {
          expired.add(`${name} · ${label}`);
        }
      }
    }
    const isCurrent = index === current;
    const stage = isCurrent ? '当前' : current >= 0 && index === (current + 1) % order.length ? '下一位' : '';
    const band = token?.audienceVisibility !== 'vague' && normalizeHealthBand(token?.publicHealthBand);
    const notes = [stage, band, ...warning].filter(Boolean).join(' · ');
    const line = [escape(stage), band && `<span style="color:${healthBandColor(band)}">${band}</span>`, ...warning.map(text=>escape(text))].filter(Boolean).join(' · ');
    const avatar = view?.avatar
      ? `<img ${contentImageAttributes(view.avatar, escape)} alt="">`
      : `<span class="rpg-hud-init-avatar">${escape(Array.from(name)[0])}</span>`;
    return `<button type="button" class="rpg-hud-init-card${isCurrent ? ' is-active' : ''}" ${isCurrent ? 'aria-current="step"' : ''}
      data-hud-focus-token="${escape(tokenId)}" title="${escape([name, notes].filter(Boolean).join(' · '))}">
      ${avatar}<span>${escape(name)}${notes ? `<small>${line}</small>` : ''}</span>
      <b aria-label="先攻 ${escape(initiative ?? '—')}">${escape(initiative ?? '—')}</b></button>`;
  });
  const notice = expired.size ? '已到期 · ' + [...expired].join('、') : '';
  const controls = api.combat?.canManage?.()
    ? '<button type="button" class="rpg-hud-bar-btn" data-hud-combat="next">下一回合</button>' : '';
  const round = `<strong>第 ${escape(combat.round)} 轮${combat.turnHidden ? ' · 等待' : ''}</strong>`;
  const expanded = api.combat?.trackerExpanded?.();
  const heading = compact && api.combat?.toggleTracker
    ? `<button type="button" data-hud-order aria-expanded="${Boolean(expanded)}" title="收放先攻表">${renderUiIcon('repeat',{size:15})}${round}${renderUiIcon(expanded?'chevron-up':'chevron-down',{size:14})}</button>`
    : round;
  return `${heading}
    <div class="rpg-hud-init-track">${cards.join('')}</div>${controls}
    ${notice ? `<div role="status" title="${escape(notice)}">${escape(notice)}</div>` : ''}`;
}
