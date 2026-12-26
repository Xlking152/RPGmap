// Reviewed numerical bindings. Each key is a stable catalogue id. No part of
// an item's description, hint or user-provided script is parsed as a rule.
import { registerConditionalSkills } from './feature-uses.js';

export const featureLibrary = new Map();
const split = (names) => names.split(' ');
const mod = (target, value, bonusType = 'untyped') => ({ target, value, bonusType, mode: 'add' });
function bind(category, names, hint, options = {}) {
  for (const name of split(names)) {
    const id = `chm-${category}-${name}`;
    const old = featureLibrary.get(id);
    featureLibrary.set(id, {
      id,
      category,
      name,
      modifiers: [],
      mode: 'automatic',
      ...old,
      ...options,
      hint: old ? old.hint + hint : hint,
    });
  }
}
const trait = (names, hint, options) => bind('trait', names, hint, options);
const feat = (names, hint, options) => bind('feat', names, hint, options);
const assisted = { mode: 'assisted' };

for (const [names, target, amount, label] of [
  ['机灵鬼', 'saves.ref', 1, '反射'],
  ['铁胃人 工薪族 失落者', 'saves.fort', 1, '强韧'],
  ['坚信徒', 'saves.will', 1, '意志'],
  ['百战兵 机敏客', 'combat.initiative', 2, '先攻'],
  ['通缉犯 伏击者', 'combat.initiative', 1, '先攻'],
])
  trait(names, `${label} +${amount} 背景加值。`, { modifiers: [mod(target, amount, 'trait')] });
trait('不倦', '生命上限 +1。环境与急行军等体质检定由 GM 判断。', { modifiers: [mod('health.max', 1)], ...assisted });

// A class skill is derived, never written into the base training record.
// A choice may select just the class skill, or both the bonus and class skill.
function skills(names, list, { amount = 1, trained = '', choice, ...options } = {}) {
  const matches = split(list);
  const effects = [];
  if (amount)
    effects.push(`${choice === 'one' ? '所选技能' : matches.join('、')}${amount > 0 ? ' +' : ' '}${amount}`);
  if (choice || trained) effects.push(`${choice ? '所选一项' : trained.replaceAll(' ', '、')}视为本职`);
  const skills = { matches, amount, trained: trained ? split(trained) : [], ...(choice !== undefined && { choice }) };
  trait(names, effects.join('，') + '。', {
    skill: skills,
    ...(choice && { select: 'classSkill', options: matches }),
    ...options,
  });
}
for (const [names, key, partial] of [
  ['急性子', '特技'],
  ['医护师', '医疗'],
  ['变通者', '交涉'],
  ['学院派', '法术辨识'],
  ['好奇猫 奥秘管理者', '使用魔法装置'],
  ['小霸王 看家狗', '威吓'],
  ['小孤儿 寒门子 边缘人', '生存'],
  ['多疑者 私生子 举报人 察言观色', '察言观色'],
  ['小扒手', '巧手'],
  ['大话王 脱线儿', '唬骗'],
  ['追寻者 城壁使', '察觉'],
  ['爱八卦', '知识（地方）', true],
  ['宗教交流', '知识（宗教）'],
  ['五形拳 原始人', '知识（自然）', true],
  ['预言师 双重身', '威吓', true],
  ['第六感', '察言观色', true],
  ['值得信赖', '交涉', true],
  ['山脉民', '隐匿', true],
  ['夜泳者', '游泳', true],
])
  skills(names, key, { trained: key, ...(partial && assisted) });

for (const [names, list, trained = '', extra] of [
  ['本地通', '知识（贵族） 知识（地方）', '知识（地方）'],
  ['风霜客', '语言学 生存', '语言学'],
  ['通缉犯', '脱逃'],
  ['拓荒者', '察觉 生存'],
  ['不好骗', '察言观色'],
  ['特技师 滚木人', '特技', '', assisted],
  ['铸魔师', '估价', '', assisted],
  ['笑面虎', '唬骗', '', assisted],
  ['掘法者', '知识（历史）'],
  ['警备兵', '察言观色', '', assisted],
  ['威风客', '威吓', '', assisted],
  ['拾荒者', '察觉', '', assisted],
  ['海之魂', '游泳', '', assisted],
  ['影吟者', '知识（地方）', '', assisted],
  ['自由战士', '隐匿', '', assisted],
  ['乐理通', '表演', '', assisted],
  ['智医师', '医疗', '', { substitute: 'int' }],
  ['混饭生', '知识（奥秘）', '', { allowUntrained: true }],
  ['配药师', '工艺（炼金术）', '', { amount: 2 }],
  ['护枪匠', '工艺（炼金术） 工艺（武器）', '', assisted],
  ['剥皮匠', '专业（制革） 专业（陷阱）', '', { amount: 2, allowUntrained: true, ...assisted }],
])
  skills(names, list, { trained, ...extra });

for (const [name, list] of [
  ['庙之子', '知识（贵族） 知识（宗教）'],
  ['绿信众', '知识（地理） 知识（自然）'],
  ['静思者', '知识（历史） 知识（位面）'],
  ['数理通', '知识（奥秘） 知识（工程）'],
  ['驯兽师', '驯养动物 骑术'],
  ['自来熟', '知识（地方） 交涉'],
  ['金手', '解除装置 巧手'],
  ['正直', '交涉 察言观色'],
  ['古墓丽影', '察觉 知识（地下城）'],
  ['考古师', '知识（地理） 知识（地下城）'],
  ['熔炉卫', '知识（工程） 知识（历史）'],
  ['图书馆员', '语言学 专业（图书馆员）'],
])
  skills(name, list, { choice: 'training', ...(name === '图书馆员' && assisted) });

for (const [name, list] of [
  ['犯罪者', '解除装置 威吓 巧手'],
  ['流浪儿', '解除装置 脱逃 巧手'],
  ['影响力', '交涉 威吓 察言观色'],
  ['内部知识', '交涉 知识（地方）'],
  ['机敏', '察觉 察言观色'],
  ['训练得当', '知识（地理） 知识（历史）'],
  ['旅行家', '交涉 知识（地方） 察言观色'],
  ['魔血裔', '唬骗 威吓 知识（位面）'],
  ['护卫兵', '专业（士兵） 骑术 生存'],
  ['游牧民', '驯养动物 知识（自然） 骑术'],
])
  skills(name, list, { choice: 'one' });
skills('修道贤', '知识（地方） 知识（历史）', { choice: 'one', ...assisted });

for (const [name, list] of [
  ['自学者', '语言学'],
  ['交涉家', '交涉'],
  ['从商者', '估价'],
  ['自然敌', '威吓'],
  ['走私者', '巧手'],
  ['友善', '交涉 知识（地方）'],
  ['动物使', '驯养动物'],
  ['完全人', '易容'],
  ['解放军', '脱逃'],
])
  skills(name, list, { amount: 0, trained: list, ...assisted });
for (const [name, list] of [
  ['罪犯之子', '交涉 威吓'],
  ['深藏不露', '唬骗 易容'],
  ['船长之刃', '特技 攀爬'],
  ['超时尚', '唬骗 交涉 威吓'],
  ['时尚达人', '唬骗 交涉 察言观色'],
])
  skills(name, list, { amount: 0, choice: 'training', ...assisted });
for (const [name, skill, options] of [
  ['消息通', '知识（地方）', '交涉 知识（地方）'],
  ['郊野客', '知识（自然）', '生存 知识（自然）'],
  ['圣娼姬', '察言观色', '察言观色 交涉'],
])
  skills(name, skill, { choice: 'training', options: split(options), ...assisted });

trait('实用者', '使用魔法装置可改用智力。', { skill: { matches: ['使用魔法装置'] }, substitute: 'int' });
trait('域学者', '知识（位面）可改用魅力。', { skill: { matches: ['知识（位面）'] }, substitute: 'cha' });
trait('学霸爷', '威吓视为本职并可改用智力。', { skill: { matches: ['威吓'], trained: ['威吓'] }, substitute: 'int' });
trait('巧机锋', '所选魅力技能可改用智力。', { select: 'skill', ability: ['cha'], substitute: 'int' });
trait('心御体', '所选身体属性技能视为本职，可改用感知。', {
  select: 'skill',
  ability: ['str', 'dex', 'con'],
  makeClass: true,
  substitute: 'wis',
});
trait('名巧匠', '一项工艺 +2。', { select: 'skill', families: ['工艺'], skill: { amount: 2 } });
trait('单纯心', '一项工艺或专业 +1。', { select: 'skill', families: ['工艺', '专业'], skill: { amount: 1 } });
trait('指导师', '一项工艺、表演或专业 +1。协助另计。', {
  select: 'skill',
  families: ['工艺', '专业', '表演'],
  skill: { amount: 1 },
  ...assisted,
});
trait('表演家', '一项表演 +1，表演视为本职。', {
  select: 'skill',
  families: ['表演'],
  skill: { amount: 1, trained: ['表演'] },
});
trait('斯芬克斯之谜', '所选知识视为本职。每日额外奖励另计。', {
  select: 'skill',
  families: ['知识'],
  makeClass: true,
  ...assisted,
});

skills('严信徒 鬼话连篇', '唬骗', { amount: -2 });
skills('不注意周围', '察言观色', { amount: -2, ...assisted });
skills('信息超载', '知识', { amount: -2, ...assisted });
trait('疤痕', '易容 −5，唬骗 −2。', { skill: { values: { 易容: -5, 唬骗: -2 } } });
trait('谨小慎微', '未受训技能 −2。', { skill: { untrained: true, amount: -2 } });
trait('畸形', '敏捷技能和先攻 −2。其他敏捷检定另计。', {
  skill: { ability: 'dex', amount: -2 },
  modifiers: [mod('combat.initiative', -2, 'penalty')],
  ...assisted,
});

feat('技能专攻', '所选技能 +3，投入 10 级时提高到 +6。', { select: 'skill', skill: { amount: 3, expert: 6 } });

const schools = ['防护', '咒法', '预言', '惑控', '塑能', '幻术', '死灵', '变化'];
feat('法术专攻 高等法术专攻', '所选学派的豁免 DC +1。', { select: 'school', options: schools, cast: { dc: 1 } });
feat('元素法术', '选定一种能量。施放时可替换全部或一半伤害，分段结算免疫和抗性。加 1 环。', {
  select: 'element',
  options: ['强酸', '寒冷', '闪电', '火焰'],
  convertEnergy: true,
});
feat('元素专攻 高等元素专攻', '所选能量的伤害法术豁免 DC +1。', {
  select: 'element',
  options: ['强酸', '寒冷', '闪电', '火焰'],
  cast: { dc: 1 },
});
feat('法术穿透 高等法术穿透', '克服法术抗力的施法者等级检定 +2。', { cast: { penetration: 2 } });
feat('法术专精', '所选法术的等级变量按施法者等级 +2 计算。', { select: 'spell', cast: { scaling: 2 } });
feat('偏好法术', '明确选择一份同环或更高环的普通准备位，自发施放指定法术。可叠加已启用的超魔。', {
  select: 'spell',
  cast: { sacrifice: true },
});
feat('高等法术专精', '与法术专精指定法术相同时，可牺牲一份同环或更高环的普通准备位施放。', {
  select: 'spell',
  cast: { specialize: true },
});
feat(
  '完全法术',
  '指定法术的一项超魔免费，按调整后最高九环选取。法术专攻、穿透和专精等专长的固定加值翻倍。施法时间与射线专攻另计。',
  { select: 'spell', cast: { perfect: true }, ...assisted }
);
trait('魔法裔', '所选法术的额外超魔费用减 1 环，最低使用本环。', { select: 'spell', cast: { discount: 1 } });
feat('战斗施法', '防御式施法或被擒抱时，专注 +4。', { concentration: 'combat' });
trait('心无尘', '专注检定 +2。', { concentration: 2 });
trait('背水阵', '专注 +1，擒抱、压制、恶劣天候或纠缠时提高到 +4。', { concentration: 'danger' });
trait('法理通', '所选施法职业的施法者等级 +2，最高为生命骰数。', { select: 'source', cast: { capped: 2 } });
trait('苦涩经历', '来自盟友的法术与职业能力治疗 −1 点，最低为 0。');
trait('爆破狂', '火焰炸弹直击每 2d6 追加 1 点火焰伤害，至少 1。溅射不追加。');
trait('持久身', '突变药剂持续时间每炼金术师等级增加 10 轮。');
trait('抗储法', '对抗法术完成和法术触发型物品时豁免 +1 背景加值。', {
  save: { tags: ['法术完成', '法术触发'], amount: 1 },
  ...assisted,
});
trait('天生咒', '指定法术的施法者等级 +1。', { select: 'spell', cast: { level: 1 } });
trait('转变者', '对自己施放的有时限变化系法术延长 2 轮。', { cast: { tag: '变化', rounds: 2 } });
trait('博术士', '预言系法术的施法者等级 +1。血统知识另计。', { cast: { tag: '预言', level: 1 }, ...assisted });
trait('掘法者', '传送子学派的施法者等级 +1。', { cast: { tag: '传送', level: 1 } });
trait('神受之力', '善良法术的施法者等级 +1。灵光强度另计。', { cast: { tag: '善良', level: 1 }, ...assisted });
trait('无伤者', '已有的每种能量抗力 +2。');
trait('天佑者', '正的幸运加值提高 1 点。');
trait('肌肉男', '负重按力量 +2 计算。破门另计。', assisted);

const weapon = { weapon: true };
feat('高等武器专攻', '所选武器的攻击 +1，可与武器专攻叠加。', { ...weapon, attack: 1 });
feat('武器专精 高等武器专精', '所选武器伤害 +2。', { ...weapon, damage: 2 });
feat('精通重击', '所选武器的基础重击威胁范围翻倍，同类效果不叠加。', { ...weapon, keen: true });
feat('重击专攻', '确认重击时获得 +4 环境加值。', { confirmation: 4 });
feat('盲斗', '近战因隐蔽失手时重掷一次，抵消隐形敌人的近战优势。移动速度另计。', assisted);
feat('精通精准射击', '远程攻击忽略朦胧等非全隐蔽的失手率。地图实体掩蔽另计。', assisted);
feat('多重射击', '使用弓全回合攻击时首击发射两支箭。只计算一次重击和精确伤害。');
feat('快速射击', '启用后远程全力攻击多射一次，该轮所有射击命中 −2。', { toggle: true });
feat('武器娴熟', '匹配已登记的轻型武器或细剑等时，可用敏捷替换力量命中，并计盾牌检定减值。', assisted);
feat('双重切割', '副手武器伤害计入完整力量加值。');
feat(
  '制造权杖 制造法杖 制造魔杖 制造奇物 抄写卷轴 调制药剂 锻造戒指 制造魔法武器和防具 制造构装体',
  '授予相应制作卡，计算材料成本、工时、检定 DC 与新制充能。可选技能检定，先决条件和入库由 GM 核对。',
  assisted
);
feat('领导力', '授予领导力计算卡，部属及随从分别考虑情境修正，部属等级不超过自身等级减 2。', assisted);
feat('工艺协作', '制作时勾选协作，提高相关检定 2 点，进度加倍。请核对搭档资格。', assisted);
feat('造物专家', '指定工艺或专业受训至少 5 级时获得 +2。用该技能等级替代施法者等级时请在制作卡核对。', {
  ...assisted,
  select: 'skill',
  families: ['工艺', '专业'],
  skill: { amount: 2, minRanks: 5 },
});
trait('铸魔师', '造物时的工艺检定 +1 背景加值。', assisted);
feat('施法免材', '施法时自动免除价值不超过 1 gp 的材料。贵重、变价材料和器材仍需核对。', assisted);
feat('自然施法', '在德鲁伊荒野变形中保留语言、姿势和原有施法材料、器材的使用能力。', assisted);
feat('骑乘战斗', '预先指定坐骑，每轮首次被命中时自动以骑术对抗攻击总值，严格大于才无效。请核实骑乘和直觉动作可用。', {
  ...assisted,
  skill: { matches: ['骑术'], amount: 0 },
});
feat(
  '跳跃攻击',
  '按实时速度核对攻击前至少 10 尺及全程移动上限。本轮移动不受指定对手借机，路线和单次近战攻击请确认。',
  assisted
);
trait('谨慎战士', '撤退动作开始时前两格不受可见敌人威胁。请在移动借机时指定格数。', assisted);
trait('警戒之眼', '指定敌人，用感知检定对抗其先攻结果。本场对该敌人免于措手不及，结束时请解除。', assisted);
feat(
  '狂暴猛击',
  '狂暴中使用猛力攻击时可额外消耗 3 轮狂暴。近战和投掷伤害加体质加值，双手持用取 1.5 倍，重击不翻倍。',
  assisted
);
feat('快速装填', '指定手弩或轻弩可自由装填并进行多次射击，重弩改为移动装填。仍会引发借机。', {
  select: 'reload',
  options: ['手弩', '轻弩', '重弩'],
  ...assisted,
});
const guard = { guard: true, mode: 'assisted' };
featureLibrary.set('pf1e-defense', {
  id: 'pf1e-defense',
  name: '防御式战斗与全防御',
  category: 'feat',
  modifiers: [],
  hint: '通用动作。按特技技能等级和已学专长结算本轮命中与闪避。',
  ...guard,
});
trait('剑豪之眼', '防御式战斗或全防御时额外获得 +1 闪避。', guard);
feat('谨慎战斗', '防御式战斗或全防御时额外获得 +2 闪避。', guard);
feat('白鹤拳', '启用流派后，防御式战斗命中减值变为 −2，两种防御额外 +1 闪避。', { ...guard, toggle: true });
feat('白鹤弹腿', '防御式战斗命中减值降至 −1。特殊借机时机请另行确认。', guard);
feat('本能防守', '防御时，反射和 CMD 额外加上全防御闪避加值的一半。', guard);
feat('双武器防御', '启用表示正使用双武器，AC 获得 +1 盾牌加值，防御时提高到 +2。', {
  ...guard,
  toggle: true,
  modifiers: [mod('defense.ac', 1, 'shield')],
});
feat('骑乘射击', '骑乘远程射击的命中减值减半。倍速移动 −2，奔跑 −4。');
feat('精通盾击', '用登记的盾牌猛击后仍保留盾牌 AC 加值。');
// Aid is also available as a stand-alone general action without a special trait.
featureLibrary.set('pf1e-aid', {
  id: 'pf1e-aid',
  name: '协助他人',
  category: 'feat',
  mode: 'assisted',
  aid: true,
  modifiers: [],
  hint: '通用动作。先选队友，再选敌人。通过近战攻击检定后协助下一次攻击或防御。',
});
const aiding = { aid: true, mode: 'assisted' };
trait('乐于助人', '协助他人成功时，普通协助加值改为 +3。', aiding);
trait('活雷锋', '协助他人成功时，普通协助加值改为 +4。', aiding);
trait('偏执', '他人协助自己时，检定难度由 10 提高至 15。');
trait('护家者', '选择协助家人防御时额外 +2，多人协助只取一次这项背景加值。', aiding);
trait('兄弟连', '急救检定获得 +2 背景加值，战斗中协助攻击时额外 +1。', {
  ...aiding,
  uses: [{ skills: ['heal'], id: 'firstAid', label: '急救', value: 2, bonusType: 'trait' }],
});
feat('保镖', '可选择对邻接队友用借机攻击协助其防御。请核对动作时机及剩余借机次数。', aiding);
feat('迅捷协助', '选择迅捷动作协助队友，下一次攻击或防御 +1。', aiding);
feat('掠阵搭档', '双方均持有时，战斗协助加值持续一轮，不限一次。', aiding);
feat('注意背后', '双方均持有且协助防御成功时，一轮内受援者不会被夹击或措手不及。', aiding);
feat('空门大开', '双方均持有且协助攻击成功时，忽略对应敌人的物理盾牌 AC。', aiding);
feat('海豚流', '启用后近战攻击忽略协助防御。目标邻接其两名盟友且未被夹击的额外命中待核对。', {
  ...assisted,
  toggle: true,
});
trait('灵感力', '每日一次，选取属性或技能检定，掷两次取高。');
trait('逻辑学', '每日一次，选取智力属性或智力技能检定，掷两次取高。');
trait('遍历者', '每日一次，选取未投入技能点的可用技能，掷两次取高。');
trait('凭依者', '每日一次，指定知识可未受训检定，已受训则获得 +2 背景加值。', {
  select: 'skill',
  families: ['知识'],
});
trait('调和师', '每日一次，工艺（炼金术）检定获得魅力加值，最低 0。检定后决定使用时请 GM 核对。', {
  ...assisted,
  skill: { matches: ['工艺（炼金术）'], amount: 0 },
});
trait('梦境暗示', '每日一次，情境符合梦境时选择豁免，展示双骰并默认取高。请 GM 核实梦境与最终选择。', assisted);
trait('被背叛', '评估气氛时使用专门的察言观色检定，双骰取低。请勿再次重掷。', assisted);
trait('谛听', '迅捷动作获得震颤感知 60 尺，持续 1 轮。每日 1 次，每 5 级多 1 次，上限 5 次。');
trait('游猎射程', '非投掷远程武器的射程增量延长 5 尺。');
trait('和平武器', '近战武器改为非致命伤害时，命中减值降为 −2。');
trait('慈悲之刃', '弯刀改为非致命伤害时免除命中减值。');
trait('血染双刀', '挥砍武器确认重击时造成每轮 1 点流血，魔法治疗可止血。');
trait('怒战狂', '受到确认的重击后，攻击检定获得 +1 背景加值，持续 1 轮。');
trait('晨花焰', '弯刀确认重击时额外造成 2 点火焰伤害。');
trait('嗜血徒', '确认重击或使目标生命降到 0 以下，伤害获得 +1 背景加值。重击时计入倍率。');
trait('决斗专家', '战斗情境中声明目标只邻接一个敌人时，其 AC +1。接触或失敏时无效。', assisted);
feat('远程射击', '远程攻击每超出一个射程增量仅 −1。');
feat('盾牌专攻 高等盾牌专攻', '使用已登记盾牌时盾牌加值提高 1。');
trait('好搭档 背刺者', '夹击时武器伤害 +1。', { flankDamage: 1 });
trait('杀人鬼', '确认重击后额外伤害等于武器重击倍率，不重复乘算。', { criticalDamage: true });
trait('僧院武术', '所选武僧武器伤害 +1。武器资格由 GM 确认。', { ...weapon, damage: 1, ...assisted });
trait('恭敬的使用者', '对抗缴械、盗取、击破时 CMD +1。装备豁免另计。', {
  ...assisted,
  cmd: { disarm: 1, steal: 1, sunder: 1 },
});
trait('滚木人', '对抗摔绊时 CMD +1。', { cmd: { trip: 1 }, mode: 'automatic' });
trait('天真', '对抗阴招时 CMD −2。随手武器的 AC 减值另计。', { cmd: { 'dirty-trick': -2 }, ...assisted });

// Qualifiers are consumed only from trusted profiles and explicit encounter
// context. One matching descriptor is enough, several do not multiply a bonus.
for (const [names, tags, amount, save, partial] of [
  ['无畏者', '恐惧', 2],
  ['勇抗者 镇定', '恐惧', 1, '', true],
  ['转生者', '恐惧 死亡', 2],
  ['追梦人', '死亡', 1, '', true],
  ['决意铳', '魅惑 胁迫', 1, '', true],
  ['接头人', '魅惑 胁迫', 1, '', true],
  ['严信徒', '魅惑 胁迫 情绪', 2],
  ['刻印使 专信徒', '魅惑 胁迫', 2],
  ['伤恸者', '情绪', 2],
  ['无信者', '幻术', 2],
  ['不好骗', '幻术', 1],
  ['忠诚', '惑控', 1, 'will'],
  ['不屈不挠', '惑控', 1],
  ['半瓶醋', '奥术', 1],
  ['沙之子', '火焰', 1, '', true],
  ['冻土儿', '寒冷', 1, '', true],
  ['食尸癖', '疾病', 2, 'fort', true],
  ['千杯不醉', '毒素 药物', 2, 'fort', true],
  ['空白面具', '胁迫', -1, 'will', true],
  ['忧心忡忡', '邪恶', -2],
  ['不得安宁', '影响心灵', -2, '', true],
  ['寂寞', '魅惑', -2, '', true],
  ['隐秘耻辱', '恐惧', -1, '', true],
  ['嗜睡', '睡眠', -2],
  ['鬼话连篇', '幻术', -2],
  ['黄昏舞者', '暗处', 2, 'ref'],
  ['怕黑', '暗处', -1],
  ['受虐狂', '半血以下', 1, 'fort will'],
])
  trait(
    names,
    `对抗${tags.replaceAll(' ', '、')}时${{ fort: '强韧', will: '意志', ref: '反射', 'fort will': '强韧和意志' }[save] || ''}豁免 ${amount > 0 ? '+' : ''}${amount}。`,
    { save: { tags: split(tags), amount, ...(save !== undefined && { types: save && split(save) }) }, ...(partial && assisted) }
  );
trait('不得安宁', '专注 −2。', { concentration: -2 });
trait('义愤填膺', '对抗非恐惧的情绪法术时意志 −1。', {
  save: { tags: ['情绪'], except: '恐惧', amount: -1, types: ['will'] },
});

trait('受眷者', '获得每日一次的主动卡，迅捷动作使所有豁免获得 +1 背景加值，持续 1 轮。', { power: 'favored' });

for (const [name, kind, hint] of [
  ['法术穿刺', 'piercing', '克服目标法术抗力时视其低 5 点，占用高 1 环法术位。'],
  ['强化法术', 'intensify', '按等级增加伤害骰的法术上限提高 5 个施法者等级，占用高 1 环法术位。'],
  ['顽强法术', 'persistent', '首次豁免成功后必须再次成功，占用高 2 环法术位。'],
  ['慈悯法术', 'merciful', '改为非致命伤害，保留原伤害类型，无环位附加消耗。'],
  ['晕眩法术', 'dazing', '伤害目标可能晕眩原始环级轮。原有豁免成功时避免，无豁免时增加一次意志。占用高 3 环法术位。'],
  ['霜冻法术', 'rime', '寒冷伤害造成纠缠，持续原始环级轮，占用高 1 环法术位。'],
  ['闪耀法术', 'flare', '火焰或电击伤害造成目眩，持续原始环级轮，占用高 1 环法术位。'],
  ['震荡法术', 'concussive', '音波伤害附加攻击、豁免和技能 −2，持续原始环级轮。占用高 2 环法术位。'],
  ['法术击倒', 'toppling', '力场法术生效时尝试摔绊，按施法等级和关键属性检定。占用高 1 环法术位。'],
  ['甄选法术', 'selective', '立即生效的范围法术可排除不超过施法关键属性调整值的生物。加 1 环。'],
  ['集中法术', 'focused', '需要豁免的多目标法术中，指定一个目标对该法术豁免的 DC +2。加 1 环。'],
  ['感染法术', 'sickening', '伤害附加恶心，持续原环级轮。原法术无豁免时另做强韧检定。加 2 环。'],
  ['暴雷法术', 'thundering', '伤害附加耳聋，持续原环级轮。原法术无豁免时另做强韧检定。加 2 环。'],
  ['骇人法术', 'fearsome', '伤害附加战栗，持续原环级轮。原法术无豁免时另做意志检定。加 2 环。'],
  ['燃烧法术', 'burning', '强酸或火焰伤害命中后，下个战斗轮追加原环级两倍的同类伤害。加 2 环。'],
  ['广域法术', 'vast', '多个目标间的 30 尺距离上限提高至 60 尺。加 1 环。'],
  ['轻快超魔', 'brisk', '飞行术等提供的移动方式速度 +10 尺。环位不变。'],
  ['激励法术', 'encouraging', '法术给予的士气加值提高 1。加 1 环。'],
  ['及远法术', ['reach', 'reach2', 'reach3'], '接触、近、中距法术逐级延远。每级加 1 环，近战接触改为远程接触攻击。'],
  ['法术延时', 'extend', '持续时间加倍，占用高 1 环法术位。'],
  ['法术增远', 'enlarge', '近、中、远距法术射程加倍，占用高 1 环法术位。'],
  ['法术强效', 'empower', '法术可变数值增加一半，占用高 2 环法术位。'],
  ['法术极效', 'maximize', '法术可变数值取最大值，占用高 3 环法术位。'],
  ['法术扩展', 'widen', '爆发、发散、扩散区域尺寸加倍，占用高 3 环法术位。'],
])
  feat(name, hint + '请在准备或施放时选择。', { metamagic: kind });

for (const [name, kind, hint] of [
  ['暴怒法术', 'furious', '每个目标首次造成生命伤害增加原环级两倍。愤怒中的专注与施法检定另计。加 1 环。'],
  ['本能法术', 'intuitive', '无需思维成分，加 1 环。'],
  ['逻辑法术', 'logical', '无需情绪成分，加 1 环。'],
  ['法术瞬发', 'quicken', '施法改用迅捷动作，加 4 环。每轮行动次数请确认。'],
  ['法术默发', 'silent', '无需语言成分，加 1 环。吟游诗人不可用。'],
  ['法术定发', 'still', '无需姿势成分，加 1 环。'],
])
  feat(name, hint, { metamagic: kind, ...assisted });

// Count paid ranks explicitly so re-importing the same card never increases its benefit.
const ranks = Array.from({ length: 20 }, (_, i) => String(i + 1));
for (const [name, ids, amount, label] of [
  ['额外斗气', 'monk unchained-monk ninja', 2, '气池'],
  ['额外圣疗', 'paladin', 2, '圣疗'],
  ['额外表演', 'bard', 6, '吟游表演轮数'],
  ['额外狂暴', 'barbarian unchained-barbarian bloodrager', 6, '狂暴或血怒轮数'],
  ['额外炼金炸弹', 'alchemist', 2, '炼金炸弹'],
  ['额外灵感', 'investigator', 3, '灵感'],
  ['额外魔源', 'arcanist', 3, '奥能源泉'],
  ['额外奥能', 'magus', 2, '奥能力池'],
  ['额外破敌', 'gunslinger', 2, '勇毅'],
])
  feat(name, `每次选取使${label}的每日额度 +${amount}。多职业共用同一专长时仅计入首个匹配资源。`, {
    capacity: { ids: split(ids), amount },
    select: 'investments',
    options: ranks,
  });
feat('额外奥能力池', '奥能力池 +2。', { capacity: { ids: ['magus'], amount: 2 } });
feat('额外心智点', '心智点上限和每日点数 +2。', { capacity: { ids: ['occultist'], amount: 2 } });
feat('额外引导', '牧师引导能量 +2 次。圣武士获得两次独立的额外正能量引导，不增加普通圣疗。', {
  capacity: { ids: ['cleric'], amount: 2 },
  ...assisted,
});
feat('精通导能', '引导能量造成伤害时豁免 DC +2。');

trait('骑士精神', '对不死生物借机攻击时命中和伤害 +1。持盾防御另计。', {
  undeadOpportunity: true,
  damage: 1,
  ...assisted,
});
trait('单挑客', '标明仅自己威胁目标时，伤害 +1 背景加值。', { duelDamage: 1 });
trait('击剑士', '已登记的匕首或刀剑借机攻击时，命中 +1 背景加值。', { opportunity: 'blade', ...assisted });
trait('受气包', '徒手借机攻击命中 +1 背景加值。', { opportunity: 'unarmed' });
trait('家传武器', '选择家传武器的借机攻击奖励，命中 +1 背景加值。其他传承选项由 GM 确认。', {
  ...weapon,
  opportunity: 'heirloom',
  ...assisted,
});
trait('隐刃手', '突袭轮使用轻型武器命中 +1 背景加值。隐藏武器检定另计。', { surprise: 'light', ...assisted });
trait('精锐军', '先攻 +1 背景加值。突袭轮拔武器动作由 GM 确认。', {
  modifiers: [mod('combat.initiative', 1, 'trait')],
  ...assisted,
});
trait('秘册使', '徒手或使用武僧武器时，确认重击 +2 背景加值。');

// Weapon declarations are sent with the attack. Having the feat is distinct
// from choosing to perform the special attack or to deal lethal damage.
feat('战斗反射', '每轮借机次数为 1 + 敏捷加值，措手不及时仍可借机。触发机会请确认。', assisted);
feat('灵活移动', '由移动引发借机攻击时获得 +4 闪避 AC，失去敏捷时一并失效。');
feat('精通徒手打击', '徒手攻击可选择致命伤害。是否引发借机和威胁范围请核对。', assisted);
feat('双武器防御', '启用表示正持两把武器，AC +1 盾牌。防御式战斗与全防御请核对。', {
  ...assisted,
  toggle: true,
  modifiers: [mod('system.defense.ac', 1, 'shield')],
});
for (const [i, name] of ['要害打击', '精通要害打击', '高等要害打击'].entries()) {
  feat(name, '选择攻击动作时额外掷 ' + (i + 1) + ' 组武器基础伤害骰，不额外乘算重击和固定加值。', { vital: i + 1 });
}
feat('穿透打击', '武器专攻匹配时忽略 5 点有类别的伤害减免。', { penetration: 5 });
feat('高等穿透打击', '武器专攻匹配时忽略 10 点有类别或 5 点无类别的伤害减免。', { penetration: 10 });
feat('奥术打击', '授予迅捷动作。武器视为魔法武器且伤害按施法者等级 +1 至 +5，持续 1 轮。');

feat('双武器格斗', '双持全回合攻击时主手减值减少 2、副手减少 6。轻型副手两边另减 2。');
feat('精通双武器格斗', '双持全回合攻击时追加副手第二击，额外 −5。');
feat('高等双武器格斗', '双持全回合攻击时追加副手第三击，额外 −10。');
feat('双武器撕裂', '同轮主副手均命中时额外造成 1d10 + 1.5 倍力量调整值，每轮一次。');

feat('重击熟稔', '每次重击最多选两项重击专长效果。');
for (const [name, hint] of [
  ['流血重击', '挥砍或穿刺重击造成每轮 2d6 出血，可叠加。法术治疗自动移除，医疗检定成功请手动移除。'],
  ['致聋重击', '耳聋至解除，强韧成功改 1 轮。'],
  ['致盲重击', '目盲至解除，强韧成功改目眩 1d4 轮。'],
  ['恍惚重击', '恍惚 1d4+1 轮，强韧成功改 1 轮。'],
  ['震慑重击', '震慑 1d4 轮，强韧成功改为恍惚。'],
  ['疲乏重击', '若尚未疲乏或力竭则疲乏至解除。'],
  ['力竭重击', '力竭直至解除。'],
  ['致跛重击', '地面速度减半 10 轮，强韧成功改 1d4 轮。'],
  ['恶心重击', '恶心 10 轮。重复重击延长效果。'],
  ['摔绊重击', '近战确认重击的总值超过目标 CMD 时使其倒地。'],
])
  feat(name, hint + '特殊免疫与触发条件请核对。', { critical: true, ...assisted });

feat('顺势斩', '依次选择两个相邻触及目标。命中才追击，使用后 AC −2 至下轮。');
feat('大顺势斩', '顺势斩可连续追击相邻目标。每个目标至多一次，失手停止。');
feat('终势斩', '近战将首名目标从正生命打到 0 或以下时，可对触及内另一敌人追加攻击，每轮一次。');
feat('精通终势斩', '连续将敌人打到 0 或以下时，每次均可向下一个触及目标追加攻击。');

registerConditionalSkills({ trait, feat, mod });
trait('猎魔师', '对抗恶魔的影响心灵效果时意志 +2。', { save: { tags: ['恶魔心灵'], amount: 2, types: ['will'] } });
trait('感情用事', '躲避陷阱或危险时反射 −2。', { save: { tags: ['陷阱', '危险'], amount: -2, types: ['ref'] } });
trait('圣能渠', '引导能量的豁免 DC +1 背景加值。');
trait('一视同仁', '对抗比自己至少大两级的对手时 CMB 和 CMD +2 背景加值。');
trait('屠亡使', '对不死生物的武器伤害 +1 背景加值。', { undeadDamage: true });
trait('恐虫', '对虫类攻击 −2。对集群的扰乱心神豁免 −2。', { save: { tags: ['集群扰乱'], amount: -2 }, ...assisted });
