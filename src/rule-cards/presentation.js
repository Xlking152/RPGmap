import { linkedCard } from './links.js';
export { linkedCard };
import { createTemplateIndex, resolveFieldValues, visibleFields } from './templates.js';
import { checkCard } from './data.js';

export const settlementLabels = Object.freeze({ automatic: '自动结算', assisted: '辅助结算', manual: '手动裁定' });
const join = list => [...new Set(list.filter(s => typeof s === 'string' && s.trim()))].join('\n');

// A caller may supply a visible compendium record, a character row or a
// validated definition. No world store, cast callback or editor is consulted.
export function describeCard(library, request) {
  const { actor, pack, collection, derived } = request;
  let { item, instanceId, card } = request;
  if (request.id && !item) {
    item = actor?.system?.[collection]?.find?.(r => r.id === request.id) ||
      derived?.[collection]?.find?.(r => r.id === request.id) || derived?.checks?.[collection]?.find?.(r => r.id === request.id);
    checkCard(item, '这项能力已不在角色上');
    instanceId ||= linkedCard(actor.system, collection, item.id)?.id;
  }
  const held = instanceId && library.get(actor, instanceId);
  const template = held?.template || (card && createTemplateIndex(pack?.templates).resolve(card.templateId));
  card = held?.card || card;
  checkCard(card || item, '规则卡不存在');
  const values = template && resolveFieldValues(template, card.values);
  const fields = (template ? visibleFields(template, values) : []).filter(f => Object.hasOwn(values, f.id))
    .map(f => [f.label, typeof values[f.id] === 'boolean' ? (values[f.id] ? '是' : '否') : String(values[f.id])]);
  const instance = held?.instance;
  const info = library.inspect?.({ ...request, item, card, instance }) || {};
  if (info.action && request.summarize) request.summarize(info);
  const mode = info.mode || 'manual';
  const source = held || pack;
  const unavailable = join([instance?.enabled === false && '该卡已停用', info.blocked]);
  const description = [card?.description, item?.description, info.description].find(s => typeof s === 'string' && s.trim());
  const body = card || item;
  return {
    // The full reader needs the same resolved copy, bindings and inspection
    // as the compact face. Keep list rows and exported definitions unchanged.
    ...(request.reader && { reader: { item, card, instance, info, derived,
      pack: held ? actor.system.cardLibrary?.find(group => group.pack.packId === held.packId)?.pack : pack } }),
    name: body.name || '未命名规则卡', icon: body.icon || template?.icon || info.icon,
    type: template?.name || info.type || '规则卡', mode, fields, template,
    source: join([body.source, info.source, request.source, source && source.packId + ' · ' + source.revision]),
    tags: card?.tags || [], summary: body.summary, description: description || '来源未提供完整描述',
    builtin:info.builtin, rules: body.rules, instructions: body.instructions, requirements: join([body.requirements, info.requirements]),
    available: unavailable || info.available || (mode === 'manual' ? '仅供查阅，按文字裁定' : actor ? '使用时按规则核对目标与条件' : '选择角色后核对可用性'),
    blocked: Boolean(unavailable), resource: info.resource, range: info.range, target: info.target,
    check: info.check, effect: info.effect, notes: info.notes,
  };
}
