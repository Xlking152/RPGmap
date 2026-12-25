import { skillKey, standardSkills } from './careers.js';

// Standard skill keys survive transfer between actors even if their sheet
// row identifiers and display aliases differ. Personal skill IDs stay local.
const uses = {
  acrobatics: { jump: '跳跃', balance: '保持平衡', avoid: '穿越威胁范围', city: '城市地形', fall: '减轻坠落' },
  appraise: { gems: '宝石与贵金属' },
  bluff: { lie: '说谎', innocence: '证明清白', feint: '虚招', secret: '传暗语', diversion: '转移注意' },
  climb: { city: '人造表面' },
  craft: { alchemy: '炼金术', armor: '制作防具', weapon: '制作武器' },
  diplomacy: { attitude: '改变态度', gather: '收集信息', request: '提出请求' },
  disableDevice: { traps: '解除陷阱', lock: '开锁' },
  disguise: { form: '改变外形', impersonate: '冒充他人' },
  escapeArtist: { grapple: '挣脱擒抱', bonds: '解除束缚' },
  heal: { firstAid: '急救', disease: '治疗疾病', poison: '解毒', wounds: '治疗致命伤' },
  intimidate: { demoralize: '挫败士气', attitude: '迫使友善' },
  linguistics: { forgery: '伪造文书', decipher: '解读文字' },
  perform: { song: '歌唱' },
  perception: {
    traps: '发现陷阱',
    scent: '气味',
    hearing: '听觉',
    sight: '视觉',
    secret: '暗门与暗格',
    search: '搜索',
    surprise: '突袭轮',
    hidden: '察觉隐匿生物',
  },
  ride: { stay: '保持骑乘', combat: '战斗骑乘' },
  senseMotive: { lie: '识破谎言', enchantment: '察觉附魔', hunch: '直觉' },
  sleightOfHand: { steal: '扒窃', hide: '藏匿物品' },
  spellcraft: { identify: '鉴定魔法物品', recognize: '辨识施法', craft: '制作魔法物品', learn: '抄录法术' },
  stealth: { still: '静止隐匿', moving: '移动隐匿', slow: '半速移动', sniping: '狙击', urban: '城镇' },
  survival: { track: '追踪', scent: '气味追踪', food: '觅食', weather: '应对天气', direction: '辨认方向' },
  useMagicDevice: { scroll: '卷轴', wand: '魔杖' },
};
const prefix = 'system.checks.skill.';
export const skillPaths = new Map();
const byName = new Map();
for (const [id, name] of Object.entries(standardSkills)) {
  byName.set(name, id);
  skillPaths.set(prefix + id, { id, name, label: '标准技能 · ' + name });
  for (const [purpose, title] of Object.entries(uses[id] || {})) {
    skillPaths.set(prefix + id + '.' + purpose, { id, name, purpose, title, label: name + ' · ' + title });
  }
}
export const skillTargets = [...skillPaths].map(([path, s]) => [path, s.label]);
export const skillLabel = (path) => skillPaths.get(path)?.label;
export function namedSkillId(skill) {
  const key = skillKey(skill.name || skill.id);
  return byName.get(key) || byName.get(key.split('（')[0]);
}
export function skillResult(checks, path) {
  const spec = skillPaths.get(path);
  if (!spec) return;
  const skill = checks.skills.find((s) => namedSkillId(s) === spec.id);
  return spec.purpose ? skill?.uses?.find((u) => u.id === spec.purpose) : skill;
}

export function indexSkillEffects(sources, form, previewPaths = [], features = []) {
  const named = new Map();
  function add(id, values, purpose, title) {
    if (!named.has(id)) named.set(id, { name: standardSkills[id], general: [], specific: new Map() });
    const item = named.get(id);
    if (!purpose) item.general.push(...values);
    else {
      if (!item.specific.has(purpose)) item.specific.set(purpose, { id: purpose, label: title, sources: [] });
      item.specific.get(purpose).sources.push(...values);
    }
  }
  for (const [path, rows] of sources) {
    const spec = skillPaths.get(path);
    if (spec && rows.some((r) => r.enabled !== false)) add(spec.id, rows, spec.purpose, spec.title);
  }
  for (const key of previewPaths) {
    const spec = skillPaths.get(key);
    if (spec) add(spec.id, [], spec.purpose, spec.title);
  }
  for (const { rule } of features) {
    for (const use of rule.uses || [])
      for (const key of use.skills) {
        add(
          key,
          [
            {
              sourceId: 'feature:' + rule.id,
              label: rule.name,
              value: use.value,
              mode: 'add',
              bonusType: use.bonusType,
              enabled: true,
            },
          ],
          use.id,
          use.label
        );
      }
  }
  if (form)
    add(
      'disguise',
      [{ sourceId: form.effect.id, label: '变形', mode: 'add', bonusType: 'untyped', value: 10 }],
      'form',
      uses.disguise.form
    );
  return named;
}
