// Reviewed entries included by the public pack builder. Preserve registration order.
export const publicFeatures = new Map();
const mod = (target, value, bonusType = 'untyped') => ({ target, value, bonusType, mode: 'add' });
function feat(name, hint, modifiers = [], details = {}) {
  const id = 'chm-feat-' + name;
  publicFeatures.set(id, { id, name, category: 'feat', hint, modifiers, mode: 'automatic', ...details });
}
for (const [name, target, amount, hint] of [
  ['精通先攻','combat.initiative',4,'先攻 +4。'], ['钢铁意志','saves.will',2,'意志 +2。'],
  ['强韧加强','saves.fort',2,'强韧 +2。'], ['闪电反射','saves.ref',2,'反射 +2。'],
]) feat(name, hint, [mod(target, amount)]);
feat('闪避','可保留敏捷加值时，AC 获得 +1 闪避加值。',[mod('defense.ac',1,'dodge')]);
feat('健壮','生命上限增加角色等级，最低增加 3 点。',[],{ toughness: true });
feat('法术升阶','准备或施放时可选择更高的有效环级。只代付高环位时不提高 DC。');
feat('灵巧武艺','战技检定改用敏捷修正。');
feat('防御式战斗训练','战技防御计算中以生命骰数代替基础攻击加值。');
feat('近距射击','30 尺内的远程武器攻击和伤害各 +1。');
feat('猛力攻击','随基础攻击加值提升。按主手、双手或副手计算，战技例外由 GM 核对。',[],{ mode: 'assisted', toggle: true });
feat('武器专攻','需选择具体武器，使用该武器的攻击检定 +1。', [], { weapon: true, attack: 1 });
feat('精准射击','远程攻击勾选射入近战时免除通常的 −4 减值。');
feat('致命瞄准','启用时，远程武器攻击承受减值并提高伤害。接触攻击不适用。',[],{ toggle: true });
feat('寓守于攻','启用防御战术时按基础攻击加值扣近战命中并提高闪避 AC。',[],{ toggle: true });
for (const [name, skills] of Object.entries({
  特技专家:'特技 飞行', 警觉:'察觉 察言观色', 动物亲和:'驯养动物 骑术', 运动健将:'攀爬 游泳',
  诈欺师:'唬骗 易容', 妙手:'解除装置 巧手', 威逼:'唬骗 威吓', 魔法天赋:'法术辨识 使用魔法装置',
  谈判专家:'交涉 察言观色', 自给自足:'医疗 生存', 隐秘:'脱逃 隐匿',
})) feat(name, skills.replace(' ','、') + '检定 +2。单项技能达到 10 级时，该项提高到 +4。', [], { skills: skills.split(' ') });
for (const name of ['摔绊','冲撞','缴械','擒抱','击破','闯越','阴招','拖拽','移位','盗取']) {
  feat('精通'+name, '实施和对抗'+name+'时，分别获得 +2 战技检定和 +2 战技防御。');
  feat('高等'+name, '实施'+name+'时，战技检定再 +2。额外效果由 GM 处理。',[],{ mode:'assisted' });
}
for (const [name, hint, modifiers] of [
  ['应变者','先攻获得 +2 背景加值。',[mod('combat.initiative',2,'trait')]],
  ['自制力','先攻与专注各获得 +1 背景加值。',[mod('combat.initiative',1,'trait')]],
  ['战术家','先攻获得 +1 背景加值。每日借机攻击奖励需单独声明。',[mod('combat.initiative',1,'trait')]],
  ['解剖师','仅在确认重击时获得 +1 背景加值。',[]],
  ['甲胄士','穿着盔甲的防具检定减值减少 1，最低降到 0。',[]],
]) {
  const id = 'chm-trait-' + name;
  publicFeatures.set(id, { id, name, hint, category:'trait', modifiers, mode: name === '战术家' ? 'assisted' : 'automatic',
    ...(name === '自制力' && { concentration: 1 }), ...(name === '解剖师' && { confirmation: 1 }) });
}
