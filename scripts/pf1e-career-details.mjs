import { WEAPON_GROUP_LABELS } from '../src/rulesets/pf1e/weapon-training.js';
import corePack from '../packs/pf1e/classes.json' with {type:'json'};

const unique = values => [...new Set(values.filter(Boolean))];
export function blocks(html) {
  // Paragraphs in the compiled Word pages often wrap individual words in spans.
  // A table near the top is a cross-reference index, not an additional entry.
  return html.replace(/<table\b[\s\S]*?<\/table>/ig,'')
    .replace(/<\/?(?:p|div|br|h[1-6]|hr|li)\b[^>]*>/ig,'§').replace(/<[^>]*>/g,'')
    .replace(/&nbsp;|\s+/g,'').replace(/&#(\d{1,6});/g,(_,c)=>String.fromCodePoint(Number(c)))
    .replaceAll('：',':').split('§').filter(Boolean);
}
function heading(s) {
  return s.match(/^([\u3400-\u9fff·\-]{1,14})[（(]?[A-Za-z][A-Za-z\-'’,.&]{2,54}[）)]?(?:【.*?】)?$/)?.[1];
}
function option(s) {
  return s.match(/^([\u3400-\u9fff]{2,10})\*?(?:[（(]|[A-Z])[A-Za-z][^:。]{1,58}?:/)?.[1];
}
function optionNames(toc) {
  const titles = (i,match) => unique(blocks(toc[i].html).map(heading)).filter(s=>match.test(s));
  const options = i => unique(blocks(toc[i].html).map(option)).filter(s=>!/译者|出自|来源|选项|^(?:科研发现|高等天赋|高级天赋|忍术|盗贼天赋|巫术|先知诅咒|狂暴之力|催眠师诡计|精神增幅|杀手天赋|绝学|调查员天赋|奥能技艺)$/.test(s));
  const schools = '防护 咒法 预言 惑控 塑能 幻术 死灵 变化'.split(' ');
  const companions = '猿 獾 熊 野猪 鸟 猫科动物 鳄鱼 狗 恐龙 马 小马 蛇 狼'.split(' ');
  const familiars = '蝙蝠 猫 猎鹰 蜥蜴 猴子 猫头鹰 鼠 渡鸦 蛇 蟾蜍 黄鼠狼'.split(' ');
  const domains = titles(266,/.+领域$/).map(n=>n.replace('保护领域','防护领域'));
  return {
    domains, schools:titles(303,/.+学派$/),
    bloodlines:titles(299,/.+血(?:统|脉)$/).map(n=>n.replace('龙脉血统','龙族血脉').replace('奥秘血统','奥术血脉').replace('天界血统','天界血脉')),
    bloodrage:titles(362,/.+血脉$/).slice(1), orders:titles(318,/骑士团$|勇武道|浪人/),
    mysteries:titles(341,/.+秘示域$/).slice(1), curses:options(339), blessings:titles(391,/.+祝福$/),
    spirits:titles(375,/.+魂域$/), patrons:'动物 欺骗 元素 耐力 力量 暗影 智慧 变化 诡术 水 疫病 梦境 治疗 月亮'.split(' '),
    familiar:familiars, bond:['联结物品',...familiars.map(n=>'魔宠 · '+n)],
    druid:[...companions.map(n=>'伙伴 · '+n),...domains.filter(n=>/^(气|动物|土|火|植物|水|天气)领域$/.test(n))],
    companion:companions, eidolon:['双足','四足','蛇形','水生'], mount:['马','骆驼','小马','狼犬'],
    paladin:['武器','坐骑'], ranger:['同伴',...companions.map(n=>'动物伙伴 · '+n)],
    talents:options(296), rage:options(258), discoveries:options(310), arcana:titles(331,/./), tricks:options(335),
    hex:options(353), exploits:options(358), investigator:options(371), slayer:options(383), ki:options(401),
    element:['以太','气','土','火','水','木','虚空'], heroes:titles(421,/./).slice(1),
    implements:schools.map(n=>n+'灵器'), discipline:titles(434,/./).slice(1), amplifications:options(435),
    phantoms:titles(440,/.+灵$/), mesmerist:options(425), social:options(447), vigilante:options(449),
    specialization:['复仇者','潜伏者'], fighter:[...WEAPON_GROUP_LABELS],
    enemy:'异怪 动物 构装体 龙 精类 类人生物 魔法兽 人形怪物 泥怪 异界生物 植物 不死生物 虫类'.split(' '),
    terrain:'寒冷 沙漠 森林 丛林 山地 平原 位面 沼泽 地下 城市 水域'.split(' '),
    style:'箭术流派 双武器流派 剑盾流派 双手武器流派 弩流派 天生武器流派'.split(' '),
    feat:'猛力攻击 战斗反射 闪避 健壮 寓守于攻 精通先攻 顺势斩 武器专攻 近距射击 精准射击 双武器战斗'.split(' '),
  };
}

// Preserve stable identifiers and descriptions on upgraded starter cards. All
// level rows and any features beyond this subset come from the audited table.
const originalLabels = {
  barbarian:'快速移动 狂暴 狂暴之力 直觉闪避 陷阱感知 精通直觉闪避 伤害减免 大狂暴 不屈意志 不倦狂暴 强力狂暴',
  bard:'逸闻知识 吟游表演 触类旁通 通晓音律 博学 万事通 夺命表演',
  cleric:'灵氲 引导能量 领域', druid:'自然纽带 自然智识 穿林步 自然变身 毒素免疫 不老身躯',
  fighter:'奖励专长 奖励专长 英勇 盔甲训练 武器训练 盔甲宗师 武器宗师',
  monk:'疾风连击 徒手攻击 反射闪避 气运丹田 百病不侵 金刚魂 超凡入圣',
  paladin:'侦测邪恶 制裁邪恶 神恩 圣疗 勇气灵氲 神契 神圣代行者',
  ranger:'第一宿敌 追踪 战斗流派专长 第一偏好地形 猎手羁绊 反射闪避 狩猎大师',
  rogue:'偷袭 寻找陷阱 反射闪避 盗贼天赋 直觉闪避 大师之击',
  sorcerer:'血统力量 施法免材', wizard:'奥术联结 法术学派 抄写卷轴 奖励专长 奖励专长',
};
function preserveCore(def,base) {
  const labels = originalLabels[def.id].split(' ');
  const previous = base.classFeatures.filter(f=>!f.generated);
  if (previous.length!==labels.length) throw new Error('核心职业基准不符 '+def.id);
  for (const [n,feat] of previous.entries()) {
    // The first run changes row order; use the original ordinal after that.
    const expected = labels[feat.starterOrder ?? n];
    const j = def.classFeatures.findIndex(f=>f.level===feat.level && f.name.startsWith(expected));
    if (j<0) throw new Error('无法对应已有职业能力 '+feat.id);
    const prior = {...feat,starterOrder:feat.starterOrder ?? n};
    delete prior.choiceRef;
    const source = def.classFeatures[j];
    def.classFeatures[j] = {...prior, ruleKey:source.name};
  }
  def.icon = base.icon;
  def.summary = base.summary;
  def.tags = base.tags;
}

function attachOptions(def,all) {
  const refs = {
    barbarian:[[/^狂暴之力$/,'rage']], cleric:[[/^领域$/,'domains',2]],
    druid:[[/^自然纽带/,'druid']], fighter:[[/^奖励专长/,'feat'],[/^武器训练/,'fighter']],
    paladin:[[/^神契/,'paladin']], ranger:[[/宿敌$/,'enemy'],[/偏好地形$/,'terrain'],[/猎手羁绊/,'ranger'],[/战斗流派专长/,'style',1,2]],
    rogue:[[/^盗贼天赋/,'talents']], sorcerer:[[/血统力量/,'bloodlines',1,1]],
    wizard:[[/法术学派/,'schools'],[/奥术联结/,'bond',1,1,true]],
    alchemist:[[/^科研发现/,'discoveries']], cavalier:[[/^骑士道$/,'orders'],[/坐骑/,'mount']],
    inquisitor:[[/^领域/,'domains']], magus:[[/^魔战士奥能|^奥能$/,'arcana']],
    ninja:[[/^忍术$/,'tricks']], oracle:[[/^秘示域$/,'mysteries'],[/先知诅咒/,'curses']],
    samurai:[[/^武士团$/,'orders'],[/坐骑/,'mount']], summoner:[[/^幻灵$/,'eidolon']],
    witch:[[/^巫术$/,'hex'],[/女巫魔宠/,'familiar'],[/^庇护主$/,'patrons']],
    arcanist:[[/^奥能技艺$/,'exploits']], bloodrager:[[/^血脉$/,'bloodrage']],
    hunter:[[/^动物伙伴$/,'companion']], investigator:[[/^调查员天赋/,'investigator']],
    shaman:[[/^魂域$/,'spirits'],[/^魂兽$/,'familiar'],[/^巫术$/,'hex']],
    slayer:[[/^杀手天赋$/,'slayer']], skald:[[/^狂暴之力$/,'rage']],
    warpriest:[[/^祝福（次级/,'blessings',2]], monk:[[/^绝学$/,'ki']],
    kineticist:[[/^元素念力$/,'element']], medium:[[/^英灵$/,'heroes',1,1,true]],
    mesmerist:[[/^催眠师诡计$/,'mesmerist']], occultist:[[/^灵器x2$/,'implements',2],[/^灵器x[345678]$/,'implements']],
    psychic:[[/^精神境界$/,'discipline'],[/^精神增幅$/,'amplifications']],
    spiritualist:[[/^魅影$/,'phantoms']], vigilante:[[/^侠客之道/,'specialization'],[/^社交天赋/,'social'],[/^侠客天赋/,'vigilante']],
    adept:[[/召唤魔宠/,'familiar']],
  };
  const baseId = def.id.replace(/^unchained-/,'');
  if (def.id==='witch') def.classFeatures.unshift({id:'witch-patron',name:'庇护主',level:1,generated:true});
  if (def.id==='expert') {
    def.classFeatures.push({id:'expert-skills',name:'本职技能',level:1,generated:true,choiceRef:'skills',chooseCount:10});
    def.optionGroups = { skills:all.skills.map((name,n)=>({id:'expert-skill-'+n,name})) };
  }
  for (const f of def.classFeatures) {
    const link = refs[baseId]?.find(([re,,,level])=>(!level || f.level===level) && re.test(f.ruleKey||f.name));
    if (!link) continue;
    const [,key,count=1,,optional] = link;
    if (!all[key]?.length) continue;
    def.optionGroups ||= {};
    def.optionGroups[key] ||= all[key].map((name,n)=>({ id:def.id+'-'+key+'-'+(n+1),name }));
    f.choiceRef = key;
    f.chooseCount = count;
    if (optional) f.optional = true;
  }
}

export function prepareClasses(classes,toc) {
  const starters = corePack.items;
  const all = optionNames(toc);
  all.skills = unique(classes.flatMap(c=>c.classSkills));
  for (const def of classes) {
    if (def.kind==='core') {
      for (const f of def.classFeatures) f.generated = true;
      preserveCore(def,starters.find(c=>c.id===def.id));
    }
    attachOptions(def,all);
    def.icon ||= def.spellcasting?.ability?'sem:class.arcane':'sem:class.martial';
    def.summary ||= def.support==='reference' ? '仅查阅。待补充'+def.missing.join('、')+'。'
      : def.hitDie+' 生命骰，每级基础技能点 '+def.skillRanksPerLevel+'，最高 '+def.maxLevel+' 级。';
    if (def.kind==='npc' && !def.classFeatures.length && def.support!=='reference') def.support='automatic';
  }
}

function pathOptions(page,common=false) {
  let tier = 0;
  const names = new Set();
  const choices = [];
  for (const line of blocks(page.html)) {
    if (/任意阶层|任何阶层/.test(line) && line.length<46) tier=1;
    const min = line.match(/至少达到第?([36])阶/);
    if (min && line.length<46) tier=+min[1];
    if (!tier) continue;
    const label = option(line);
    if (!label || names.has(label) || /定位|职业|奖励生命|道途|阶层/.test(label)) continue;
    names.add(label);
    choices.push({name:label,id:'path-'+(common?'common':page.index)+'-'+choices.length,minTier:tier});
  }
  return choices;
}

export function parseMythic(toc,tables) {
  const common = pathOptions(toc[567],true);
  return ['archmage','champion','guardian','hierophant','marshal','trickster'].map((slug,n)=>{
    const page = toc[561+n], source = blocks(page.html);
    const hp = Number(source.find(line=>line.startsWith('奖励生命值'))?.match(/(\d)点奖励生命值/)?.[1]);
    const ranks = tables(page.html)[0]?.slice(1).map((row,i)=>({
      rank:i+1,abilityPoints:row[1]?.startsWith('第')?2:0,featSlots:row[2]?.startsWith('第')?1:0,power:5+2*i,
      surgeDie:6+2*Math.floor(i/3),features:row.slice(3).join('，').split('，').filter(s=>s && s!=='道途能力'),
    })) || [];
    const choices = pathOptions(page);
    const missing = [];
    if (ranks.length!==10 || !hp) missing.push('阶层表或生命值');
    if (!choices.length) missing.push('道途选项');
    return {
      id:'mythic-'+slug,name:page.name,kind:'mythic',category:'classes',sourceFile:page.file,
      icon:'sem:class.arcane',maxRank:10,hpPerRank:hp,ranks,choices:[...choices,...common],
      support:missing.length?'reference':'assisted',missing,tags:['mythic'],
      summary:'独立神话道途，最高十阶。每阶额外生命值 '+hp+'，不占用职业等级。',
    };
  });
}
