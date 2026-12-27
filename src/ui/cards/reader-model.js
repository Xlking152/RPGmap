import { formatDistance, METERS_PER_5FT } from '../../measurement/units.js';
import { settlementLabels } from '../../rule-cards/presentation.js';

const saves = { ref:'反射', fort:'强韧', will:'意志' };
const outcomes = { half:'伤害减半', negates:'效果无效', partial:'部分生效' };
const shapes = { circle:'圆形范围', rect:'矩形范围', cone:'锥形范围', sector:'扇形范围', line:'直线范围',
  single:'单个目标', multi:'多个目标', self:'自身', point:'指定位置' };
const types = { skills:'技能', spells:'法术', features:'特性', actions:'动作', passives:'被动',
  classes:'职业', races:'种族', items:'物品', statuses:'状态' };

const present = value => value !== '' && value != null;
const cells = rows => rows.filter(([,value])=>present(value)).map(([title,value,glyph])=>
  [title,typeof value==='boolean' ? (value?'是':'否') : String(value),glyph]);
const combine = (...values) => [...new Set(values.filter(Boolean))].join(' · ');
const text = value => typeof value==='string' && value.trim() ? value : '';
const signed = n => (n>=0?'+':'')+n;

export function readerModel(view, context, record) {
  const { ruleset, collection, unit, actor } = context;
  const { item={}, card, info, instance } = view.reader;
  const definition = ruleset.catalogue?.compendium;
  // A looked-up source augments reading only. Never merge its action into
  // the character's definition or into a file saved by the reader.
  const meta = record?.item || item;
  const { action, spell, skill } = info;
  const category = record?.category || (spell?'spells':skill?'skills':collection);
  const type = types[category] || view.type;
  const name = view.name;
  const description = view.description === '来源未提供完整描述' ? '' : text(view.description);
  const rules = text(view.rules) || text(meta.rules);
  const excerpt = rules ? { text:rules, label:'规则原文' } : (record && definition?.excerpt?.(record));
  const notes = [...new Set([text(meta.description),description,text(view.summary)].filter(s=>s && s!==excerpt?.text))];
  const book = text(card?.source) || text(meta.source);
  const bookName = book && Object.hasOwn(definition?.books || {},book) ? definition.books[book] : book;
  const citation = combine(bookName, bookName!==book && book) || record?.packName || context.source || view.reader.pack?.title;
  const locator = [text(meta.sourceFile), text(meta.sourceAnchor)].filter(Boolean).join('#');
  const level = spell?.level ?? meta.spellLevel ?? meta.cost?.spellLevel;
  const school = text(meta.school).split(/[[【(（]/)[0].trim();
  const target = action?.targeting || spell?.target;
  const check = action?.check || spell?.check;
  const damage = action?.effects?.damage || [];
  const healing = action?.effects?.healing?.formula || action?.effects?.healing;
  const names=ids=>ids?.map(id=>ruleset.statuses?.definitions?.find?.(d=>d.id===id)?.name || id).join('、');
  const applies=names(spell?.applies || action?.effects?.applyStatuses?.map(s=>s.statusId));
  const removes=names(spell?.removes || action?.effects?.removeStatuses?.map(s=>s.statusId));
  const element = spell?.element || damage[0]?.damageType || meta.element;
  const scale = spell?.scale;
  const die = scale ? (scale.divisor===1?'每施法者等级':'每 '+scale.divisor+' 个施法者等级')+' 1d'+scale.die : '';
  const cap = scale ? scale.cap+'d'+scale.die : '';
  const save = check?.kind==='save' ? saves[check.saveAbility] || check.saveAbility : '';
  const outcome = save && outcomes[check.saveOutcome];
  const size = ['circle','rect','line','cone','sector'].includes(target?.mode) ? target.sizeMeters : 0;
  const distance = (n,style='zh')=>{
    const label=formatDistance(n,unit,{showKm:false});
    return style==='zh' ? label.replace(/ m$/,' 米').replace(/ ft$/,' 英尺') : label;
  };
  const area = size>0 && Number.isFinite(size) ? distance(size) : '';
  const radius = target?.mode==='circle';
  const spread = radius && /扩散/.test(meta.areaText);
  const extent = radius ? (spread?'扩散半径':'半径') : target?.mode==='rect'?'范围尺寸':'长度';
  const shape = spread ? '扩散范围' : shapes[target?.mode];
  const terrain = action?.terrain || spell?.terrain;
  const status = settlementLabels[view.mode] || settlementLabels.manual;
  const facts = category==='spells' ? cells([
    ['施法时间',meta.castingTime,'timer'],['施法成分',meta.components,'hand'],['距离',meta.rangeText,'telescope'],
    ['影响区域',meta.areaText,'scan'],['目标',meta.targetText,'crosshair'],['持续时间',meta.duration,'hourglass'],
    ['豁免',meta.saveText,'shield-half'],['法术抗力',meta.spellResistance,'shield-check'],
  ]) : [];
  const common = cells([['使用条件',view.requirements,'lock'],['消耗',view.resource,'hourglass'],
    ['距离',view.range,'telescope'],['目标',view.target,'crosshair'],['判定',view.check,'dices'],
    ['效果',view.effect,'wand']]);
  if (!facts.length) facts.push(...common);
  facts.push(...cells(view.fields));
  if (!facts.length) facts.push(...cells([['类别',type,'scroll'],['结算方式',status,'circle-check'],['来源',citation,'book-open']]));
  const model = { view, item, meta, card, instance, info, actor, token:context.token, ruleset, record, category, type, name, excerpt, notes,
    citation, locator, bookName, level, school, action, spell, skill, target, check, damage, element, die, cap,
    save, outcome, area, extent, shape, terrain, status, facts, common, distance, healing, applies, removes };
  return { ...model, steps:resolution(model), settings:configuration(model), ...application(model) };
}

function resolution(m) {
  const {view:v, meta, target, check, die, cap, element, damage, save, outcome, terrain, spell, shape, area, extent} = m;
  const steps = [];
  const step = (title,detail) => { if (title) steps.push([title,detail]); };
  if (!spell && v.requirements) step('核对使用条件',v.requirements);
  if (target?.mode) {
    const choose = {circle:'选择中心点',rect:'选择作用区域',cone:'选择锥形方向',line:'选择直线方向',
      single:'选择目标',multi:'选择多个目标',self:'作用于自身',point:'选择位置'};
    step(spell?.centered?'以施法者为中心':choose[target.mode] || '确定目标',
      combine(meta.rangeText || v.range, meta.areaText || meta.targetText ||
        (area ? extent+' '+area : shape), target.maxTargets && '最多 '+target.maxTargets+' 个目标',
      spell?.alliesOnly && '仅友方',spell?.enemiesOnly && '仅敌方'));
  } else if (v.range || v.target) step('确定作用范围',combine(v.range,v.target));
  if (save) step((area?'范围内目标':'目标')+'进行'+save+'豁免',outcome ? '通过则'+outcome+'。' : meta.saveText || v.check);
  else if (check?.kind==='attack' || v.check) step(check?.kind==='attack'?'进行攻击检定':'进行检定',v.check || meta.saveText);
  if (die) step('计算'+(element || '')+'伤害',die+'，最高 '+cap+'。');
  if (!die && spell?.damages && !damage.length) step('计算'+(element || '')+'伤害','选择施法来源后查看实际伤害骰。');
  if (spell?.healing && !m.healing) step('计算治疗量','选择施法来源后查看治疗数值。');
  if (m.applies) step('施加状态',m.applies);
  if (m.removes) step('解除状态',m.removes);
  if (spell?.choices?.length) step('可选效果',spell.choices.join('、'));
  const effect=v.effect?.replace(/(?: · )?挂状态×\d+/g,'');
  if (effect && (!die || damage.length>1 || v.reader.card?.modules?.passive || v.reader.card?.modules?.active))
    step('应用效果',effect);
  if (terrain?.enabled) step('处理场景效果',combine(terrain.affectsDoors && '门',terrain.affectsWalls && '墙体',
    terrain.affectsDestructible && '可破坏物')+'的受损情况按场景设置结算。');
  if (v.instructions) step('使用说明',v.instructions);
  if (v.notes) step('裁定提示',v.notes);
  if (!steps.length) step(v.mode==='manual'?'由主持人裁定':'核对规则',meta.effectText || v.rules || m.notes[0] || v.available);
  return steps;
}

function configuration(m) {
  const {view:v, name, meta, card, action, type, status, citation, locator, level, target, check,
    terrain, die, cap, element, damage, save, outcome, shape, extent, area, skill} = m;
  const groups=[];
  const group=(id,label,glyph,rows)=>{
    const fields=cells(rows);
    if (fields.length) groups.push({id,label,glyph,fields});
  };
  group('basic','基础资料','scroll',[['名称',name],['类型',type],['英文名',meta.englishName],['结算方式',status],
    ['学派',meta.school],['环级',level],['职业列表',meta.classLevels],['来源',citation],['原书定位',locator],
    ['模板',v.template?.name],['标签',v.tags.join(' · ')],['使用说明',v.instructions],...v.fields]);
  group('target','目标与范围','crosshair',[['目标类型',shape],['距离',meta.rangeText || v.range],
    ['影响区域',meta.areaText],['作用目标',meta.targetText || (!meta.areaText ? v.target : '')],
    [extent,area],['角度',target?.mode==='cone' ? target.angleDeg+'°' : ''],['目标上限',target?.maxTargets],
    ['可影响友方',target?.includeAllies],['可影响自身',target?.includeSelf]]);
  group('damage','伤害与豁免','flame',[['伤害类型',die?element:combine(...damage.map(row=>row.damageType))],
    ['伤害骰',die || damage.map(row=>row.formula).join(' · ')],['伤害上限',cap],['豁免类型',save],
    ['豁免成功',outcome],['法术抗力',meta.spellResistance],['豁免说明',!outcome?meta.saveText:''],
    ['攻击加值',check?.bonusFormula],['重击倍率',check?.kind==='attack' && check.critMultiplier ? '× '+check.critMultiplier : ''],
    ['治疗',m.healing || (m.spell?.healing?'按施法来源计算':'')]]);
  group('cost','消耗与时长','hourglass',[['施法时间',meta.castingTime],['施法成分',meta.components],
    ['持续时间',meta.duration],['资源',m.spell && level!=null ? (level ? level+' 环法术位' : '0 环戏法') : v.resource],
    ['材料费用',meta.materialGp?meta.materialGp+' gp':''],
    ['器材费用',meta.focusGp?meta.focusGp+' gp':'']]);
  if (terrain) group('scene','场景效果','trees',[['场景破坏',terrain.enabled],...(terrain.enabled ?
    [['伤害值',terrain.damageValue],['影响门',terrain.affectsDoors],['影响墙体',terrain.affectsWalls],
      ['影响可破坏物',terrain.affectsDestructible],['形成弹坑',terrain.craterEnabled]] : [])]);
  if (card || skill || m.applies || m.removes || m.spell?.choices?.length || (!die && (v.effect || v.check || v.requirements || v.notes))) {
    group('rule','规则与条件','sliders',[['使用条件',v.requirements],['检定',v.check],['效果',v.effect],
      ['施加状态',m.applies],['解除状态',m.removes],['可选效果',m.spell?.choices?.join('、')],
      ['裁定提示',v.notes],['技能引用',skill?.id],['绑定来源',v.reader.instance?.bindings?.castingSourceId],
      ...Object.entries(card?.modules || {}).filter(([,module])=>module?.ref).map(([id,module])=>
        [({spell:'法术',check:'技能',active:'主动',passive:'被动'}[id] || id)+'引用',module.ref])]);
  }
  return groups;
}

function application(m) {
  const {actor, spell:s, skill, check, save, damage, action, meta, target, area, extent, view:v} = m;
  const metrics=[], ledger=[];
  const metric=(icon,label,value,hint)=>{if(present(value)) metrics.push({icon,label,value,hint});};
  const row=(icon,label,value,hint)=>{if(present(value)) ledger.push({icon,label,value,hint});};
  if (!actor) return {metrics,ledger};
  if (damage.length) metric('flame', (damage[0].damageType || '')+'伤害', damage[0].formula,
    s ? '施法者等级 '+s.casterLevel : damage[0].label);
  if (m.healing) metric('wand','治疗',m.healing,s ? '施法者等级 '+s.casterLevel : '');
  if (save && check.dc != null) {
    const explain = s?.ability && 10+s.level+s.modifier===check.dc
      ? `10 + ${s.level} 环 ${s.modifier<0?'−':'+'} ${Math.abs(s.modifier)} ${s.ability}` : '按当前规则计算';
    metric('shield',save+'豁免','DC '+check.dc,explain);
  }
  if (area) {
    const squares=target.sizeMeters/METERS_PER_5FT;
    metric('scan',extent,area,Number.isInteger(squares)?squares+' 个标准格':m.shape);
  }
  else if (action?.rangeMeters>0) metric('telescope','距离',m.distance(action.rangeMeters),m.shape);
  if (s?.sourceId) {
    const {slot,prepared,known,needsPreparation,spontaneous,hybrid} = s;
    row('book-open','施法来源',s.name,known?'已登记':prepared?'已准备':'');
    const slotName=s.level===0?'0 环戏法':s.level+' 环法术位';
    row('orbit','法术位',combine(s.pool,slotName),slot && Number.isFinite(slot.current) ? '剩余 '+slot.current+' / '+slot.max : v.resource);
    if (needsPreparation) row('wand','准备情况',prepared?m.name+'已准备 '+prepared+' 次':'尚未准备', hybrid?'混合施法':'准备施法');
    else if (spontaneous) row('wand','已知法术',known?'已知':'尚未掌握','自发施法');
    row('hourglass','动作消耗',meta.castingTime,meta.duration && '持续时间 · '+meta.duration);
    if (s.payments?.length) row('orbit','其他支付',s.payments.join(' / '));
  }
  if (skill) {
    if (Number.isFinite(skill.value)) metric('dices',skill.label,skill.signed?signed(skill.value):skill.value,skill.detail);
    const plan=m.record && m.ruleset.catalogue?.compendium?.skillPlan?.(actor,m.record.id,{token:m.token});
    if (plan || !Number.isFinite(skill.value)) {
      row('info','登记情况',plan?.held?'已登记':'当前角色尚未登记这项技能');
      if (plan?.note || plan?.blocked) row('book-plus','登记预览',plan.note || plan.blocked);
    }
    for (const [title,value] of cells(skill.fields)) row('award',title,value);
  }
  if (m.info.feature) {
    const {held,enabled}=m.info.feature;
    row('award','被动特性',!held?'尚未获得':enabled?'已启用':'已停用');
  }
  if (!s) {
    for (const [label,value,icon] of m.common) row(icon,label,value);
    if (v.reader.instance) row('check','持有状态',v.reader.instance.enabled?'已启用':'已停用');
    else if (!ledger.length && !metrics.length) row('info','使用说明',v.instructions || v.available);
  }
  return { metrics, ledger };
}
