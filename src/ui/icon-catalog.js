import {
  Activity, Anchor, Anvil, Axe, Backpack, BadgeAlert, Ban, Bandage, BatteryCharging,
  Beaker, Bell, Biohazard, Bolt, Bomb, Book, BookOpen, BowArrow, Brain, Bug,
  Calendar, Camera, Castle, Check, CircleAlert, CircleDashed, CircleDot, CircleSlash,
  Compass, Cpu, Crosshair, Crown, Dices, Droplet, Droplets, Ear, Eye, EyeOff,
  Feather, FileText, Fingerprint, Flame, FlaskConical, FlaskRound, Footprints,
  Gavel, Gem, Ghost, Globe, GraduationCap, Hammer, Hand, Heart, HeartHandshake,
  HeartPulse, HelpCircle, Hourglass, Key, Lamp, Leaf, Lightbulb, Lock, Magnet,
  Map as MapIcon, Moon, Mountain, Music, Orbit, Package, PawPrint, Pickaxe, Pill,
  Radio, RefreshCw, Scroll, ScrollText, Search, Shield, ShieldAlert, ShieldCheck,
  ShieldHalf, Shirt, Skull, Snowflake, Sparkle, Sparkles, Sprout, Star, Sun,
  Sword, Swords, Syringe, Target, Tent, Trees, TriangleAlert, Trophy, User,
  Users, VenetianMask, Wand, WandSparkles, Waves, Wind, Wrench, Zap, ZoomIn,
} from 'lucide';

/**
 * 114 个高频 RPG 语义内置矢量兜底图标（具名按需导入，归入 ui-icons chunk，严禁 import *）。
 */
export const BUILTIN_ICONS = Object.freeze({
  activity: Activity,
  anchor: Anchor,
  anvil: Anvil,
  axe: Axe,
  backpack: Backpack,
  'badge-alert': BadgeAlert,
  ban: Ban,
  bandage: Bandage,
  'battery-charging': BatteryCharging,
  beaker: Beaker,
  bell: Bell,
  biohazard: Biohazard,
  bolt: Bolt,
  bomb: Bomb,
  book: Book,
  'book-open': BookOpen,
  'bow-arrow': BowArrow,
  brain: Brain,
  bug: Bug,
  calendar: Calendar,
  camera: Camera,
  castle: Castle,
  check: Check,
  'circle-alert': CircleAlert,
  'circle-dashed': CircleDashed,
  'circle-dot': CircleDot,
  'circle-slash': CircleSlash,
  compass: Compass,
  cpu: Cpu,
  crossbow: [
    ['path', { d: 'M4 10c2-3.5 5.2-5 8-5s6 1.5 8 5' }],
    ['path', { d: 'M4 10l8 2 8-2' }],
    ['path', { d: 'M12 3v18' }],
    ['path', { d: 'M10 5l2-2 2 2' }],
    ['path', { d: 'M9 17h6' }],
  ],
  crosshair: Crosshair,
  crown: Crown,
  dagger: [
    ['path', { d: 'M18 6l-1.2 4.2-4.8 4.8-3-3 4.8-4.8z' }],
    ['path', { d: 'M7.5 11.5l5 5' }],
    ['path', { d: 'M9.5 14.5l-4 4' }],
    ['circle', { cx: '4.5', cy: '19.5', r: '1' }],
  ],
  dices: Dices,
  droplet: Droplet,
  droplets: Droplets,
  ear: Ear,
  eye: Eye,
  'eye-off': EyeOff,
  feather: Feather,
  'file-text': FileText,
  fingerprint: Fingerprint,
  flame: Flame,
  'flask-conical': FlaskConical,
  'flask-round': FlaskRound,
  footprints: Footprints,
  gavel: Gavel,
  gem: Gem,
  ghost: Ghost,
  globe: Globe,
  'graduation-cap': GraduationCap,
  greatsword: [
    ['path', { d: 'M20 4l-1.5 5.5L9.5 18.5 5.5 14.5 14.5 5.5z' }],
    ['path', { d: 'M14 10l-4 4' }],
    ['path', { d: 'M4 13l7 7' }],
    ['path', { d: 'M7 17l-3.5 3.5' }],
    ['circle', { cx: '3', cy: '21', r: '1' }],
  ],
  hammer: Hammer,
  hand: Hand,
  heart: Heart,
  'heart-handshake': HeartHandshake,
  'heart-pulse': HeartPulse,
  'help-circle': HelpCircle,
  hourglass: Hourglass,
  katana: [
    ['path', { d: 'M20 3c-2.5 5.5-6.5 9.8-12 13l-1.5-1.5C11.5 11.2 15.8 7 20 3z' }],
    ['path', { d: 'M5.5 13.5l5 5' }],
    ['path', { d: 'M7.5 16l-4.5 4.5' }],
  ],
  key: Key,
  lamp: Lamp,
  leaf: Leaf,
  lightbulb: Lightbulb,
  lock: Lock,
  magnet: Magnet,
  map: MapIcon,
  moon: Moon,
  mountain: Mountain,
  music: Music,
  orbit: Orbit,
  package: Package,
  'paw-print': PawPrint,
  pickaxe: Pickaxe,
  pill: Pill,
  pistol: [
    ['path', { d: 'M3 9h16v3.5H11l-2.5 7H5l2-7H3z' }],
    ['path', { d: 'M10.5 12.5v2.5h-2.5' }],
    ['path', { d: 'M17 7.5v1.5' }],
  ],
  radio: Radio,
  'refresh-cw': RefreshCw,
  rifle: [
    ['path', { d: 'M2 14l4-3h10l1-1h5v2h-5l-1 1.5H12l-.5 4.5H9.5l.5-4.5H7.5L4 17l-2-1z' }],
    ['path', { d: 'M19 10V8.5' }],
    ['path', { d: 'M12 10V8.5h3V10' }],
  ],
  scroll: Scroll,
  'scroll-text': ScrollText,
  search: Search,
  shield: Shield,
  'shield-alert': ShieldAlert,
  'shield-check': ShieldCheck,
  'shield-half': ShieldHalf,
  shirt: Shirt,
  skull: Skull,
  snowflake: Snowflake,
  sparkle: Sparkle,
  sparkles: Sparkles,
  spear: [
    ['path', { d: 'M3 21L16 8' }],
    ['path', { d: 'M21 3l-6.5 2.5 4 4z' }],
    ['path', { d: 'M13.5 7.5l3 3' }],
  ],
  sprout: Sprout,
  staff: [
    ['path', { d: 'M4 21L15.5 9.5' }],
    ['path', { d: 'M14 7l3-3 3 3-3 3z' }],
    ['circle', { cx: '17', cy: '7', r: '1' }],
    ['path', { d: 'M12.5 9.5l2 2' }],
  ],
  star: Star,
  sun: Sun,
  sword: Sword,
  swords: Swords,
  syringe: Syringe,
  target: Target,
  tent: Tent,
  trees: Trees,
  'triangle-alert': TriangleAlert,
  trophy: Trophy,
  user: User,
  users: Users,
  'venetian-mask': VenetianMask,
  wand: Wand,
  'wand-sparkles': WandSparkles,
  waves: Waves,
  wind: Wind,
  wrench: Wrench,
  zap: Zap,
  'zoom-in': ZoomIn,
});

export const ICON_TONES = Object.freeze([
  'fire', 'frost', 'lightning', 'acid', 'holy', 'arcane',
  'martial', 'nature', 'shadow', 'tech', 'item', 'neutral',
]);

export const ICON_TONE_PALETTE = Object.freeze({
  fire: { label: '烈焰', bg: '#3b1913', border: '#e26a3c', fg: '#ffd7b0', glow: 'rgba(226, 106, 60, 0.36)' },
  frost: { label: '冰霜', bg: '#112a3d', border: '#54b7e6', fg: '#d6f4ff', glow: 'rgba(84, 183, 230, 0.34)' },
  lightning: { label: '雷电', bg: '#1e2547', border: '#8da2fb', fg: '#eef2ff', glow: 'rgba(141, 162, 251, 0.36)' },
  acid: { label: '酸毒', bg: '#192e15', border: '#7ccf44', fg: '#e5ffc9', glow: 'rgba(124, 207, 68, 0.34)' },
  holy: { label: '神圣', bg: '#352b12', border: '#e8b948', fg: '#fff3c4', glow: 'rgba(232, 185, 72, 0.38)' },
  arcane: { label: '奥术', bg: '#251a40', border: '#a371f7', fg: '#efe4ff', glow: 'rgba(163, 113, 247, 0.38)' },
  martial: { label: '武技', bg: '#331d1d', border: '#cf6161', fg: '#ffe0e0', glow: 'rgba(207, 97, 97, 0.32)' },
  nature: { label: '自然', bg: '#132d21', border: '#3fbf7f', fg: '#d4f7e4', glow: 'rgba(63, 191, 127, 0.32)' },
  shadow: { label: '暗影', bg: '#1c1824', border: '#7b6b94', fg: '#ddd3ed', glow: 'rgba(123, 107, 148, 0.32)' },
  tech: { label: '科技', bg: '#102930', border: '#2ec4d6', fg: '#d2faff', glow: 'rgba(46, 196, 214, 0.34)' },
  item: { label: '物品', bg: '#2f2416', border: '#c9974a', fg: '#ffecc9', glow: 'rgba(201, 151, 74, 0.3)' },
  neutral: { label: '中性', bg: '#1f2830', border: '#6c7c89', fg: '#e2e9ef', glow: 'rgba(108, 124, 137, 0.28)' },
});

export const SEMANTIC_DOMAINS = Object.freeze([
  { id: 'spell', label: '法术与魔法', prefix: 'sem:spell.' },
  { id: 'combat', label: '战斗与武技', prefix: 'sem:combat.' },
  { id: 'item', label: '物品与装备', prefix: 'sem:item.' },
  { id: 'status', label: '状态与效果', prefix: 'sem:status.' },
  { id: 'class', label: '职业与特性', prefix: 'sem:class.' },
  { id: 'scifi', label: '科幻与现代', prefix: 'sem:scifi.' },
  { id: 'investigate', label: '调查与探索', prefix: 'sem:investigate.' },
]);

/**
 * 7 大域 sem:* 语义词典（120+ 细槽 + 通配前缀），默认映射至内置矢量 + 12 色板。
 */
export const SEMANTIC_ICON_MAP = Object.freeze({
  // === 1. spell 法术域 ===
  'sem:spell.*': { builtin: 'sparkles', tone: 'arcane', label: '法术' },
  'sem:spell.fire.*': { builtin: 'flame', tone: 'fire', label: '火焰法术' },
  'sem:spell.fire.ball': { builtin: 'flame', tone: 'fire', label: '火球/爆炎' },
  'sem:spell.fire.ray': { builtin: 'bolt', tone: 'fire', label: '火焰射线' },
  'sem:spell.fire.wall': { builtin: 'flame', tone: 'fire', label: '火墙/灼烧' },
  'sem:spell.fire.breath': { builtin: 'wind', tone: 'fire', label: '龙息/烈焰吐息' },
  'sem:spell.frost.*': { builtin: 'snowflake', tone: 'frost', label: '冰霜法术' },
  'sem:spell.frost.ray': { builtin: 'snowflake', tone: 'frost', label: '霜冻射线' },
  'sem:spell.frost.storm': { builtin: 'snowflake', tone: 'frost', label: '暴风雪/冰暴' },
  'sem:spell.frost.cone': { builtin: 'wind', tone: 'frost', label: '寒冰锥' },
  'sem:spell.lightning.*': { builtin: 'zap', tone: 'lightning', label: '雷电法术' },
  'sem:spell.lightning.bolt': { builtin: 'zap', tone: 'lightning', label: '闪电束' },
  'sem:spell.lightning.chain': { builtin: 'bolt', tone: 'lightning', label: '连锁闪电' },
  'sem:spell.lightning.storm': { builtin: 'zap', tone: 'lightning', label: '雷暴' },
  'sem:spell.acid.*': { builtin: 'droplets', tone: 'acid', label: '强酸法术' },
  'sem:spell.acid.splash': { builtin: 'droplet', tone: 'acid', label: '酸液飞溅' },
  'sem:spell.acid.arrow': { builtin: 'droplets', tone: 'acid', label: '强酸箭' },
  'sem:spell.acid.cloud': { builtin: 'biohazard', tone: 'acid', label: '毒雾/酸云' },
  'sem:spell.sonic.*': { builtin: 'waves', tone: 'lightning', label: '音波法术' },
  'sem:spell.force.*': { builtin: 'orbit', tone: 'arcane', label: '力场法术' },
  'sem:spell.force.missile': { builtin: 'sparkle', tone: 'arcane', label: '魔法飞弹' },
  'sem:spell.force.shield': { builtin: 'shield', tone: 'arcane', label: '力场护盾' },
  'sem:spell.holy.*': { builtin: 'sun', tone: 'holy', label: '神圣法术' },
  'sem:spell.holy.heal': { builtin: 'heart-pulse', tone: 'holy', label: '治疗/愈合' },
  'sem:spell.holy.bless': { builtin: 'sun', tone: 'holy', label: '祝福/圣光' },
  'sem:spell.holy.smite': { builtin: 'sparkle', tone: 'holy', label: '制裁/光辉' },
  'sem:spell.holy.resurrect': { builtin: 'heart-handshake', tone: 'holy', label: '复活/复苏' },
  'sem:spell.holy.remove': { builtin: 'shield-check', tone: 'holy', label: '净化/驱除' },
  'sem:spell.shadow.*': { builtin: 'moon', tone: 'shadow', label: '暗影法术' },
  'sem:spell.necro.*': { builtin: 'skull', tone: 'shadow', label: '死灵法术' },
  'sem:spell.necro.curse': { builtin: 'skull', tone: 'shadow', label: '诅咒/凋零' },
  'sem:spell.necro.summon': { builtin: 'ghost', tone: 'shadow', label: '唤灵/亡灵' },
  'sem:spell.necro.fear': { builtin: 'badge-alert', tone: 'shadow', label: '恐惧' },
  'sem:spell.illusion.*': { builtin: 'eye-off', tone: 'arcane', label: '幻术' },
  'sem:spell.illusion.invis': { builtin: 'eye-off', tone: 'arcane', label: '隐形' },
  'sem:spell.illusion.mirror': { builtin: 'users', tone: 'arcane', label: '镜像/分身' },
  'sem:spell.enchant.*': { builtin: 'brain', tone: 'arcane', label: '附魔/心智' },
  'sem:spell.enchant.charm': { builtin: 'heart', tone: 'arcane', label: '魅惑' },
  'sem:spell.enchant.sleep': { builtin: 'moon', tone: 'shadow', label: '睡眠' },
  'sem:spell.enchant.hold': { builtin: 'lock', tone: 'arcane', label: '定身/禁锢' },
  'sem:spell.divination.*': { builtin: 'eye', tone: 'holy', label: '预言/侦测' },
  'sem:spell.divination.detect': { builtin: 'eye', tone: 'arcane', label: '侦测魔法/洞察' },
  'sem:spell.abjuration.*': { builtin: 'shield-check', tone: 'holy', label: '防护法术' },
  'sem:spell.abjuration.ward': { builtin: 'shield', tone: 'arcane', label: '结界/守护' },
  'sem:spell.abjuration.dispel': { builtin: 'ban', tone: 'arcane', label: '解除魔法' },
  'sem:spell.conjuration.*': { builtin: 'orbit', tone: 'arcane', label: '咒法/召唤' },
  'sem:spell.conjuration.summon': { builtin: 'paw-print', tone: 'nature', label: '召唤生物' },
  'sem:spell.conjuration.teleport': { builtin: 'orbit', tone: 'arcane', label: '传送/闪现' },
  'sem:spell.conjuration.grease': { builtin: 'droplet', tone: 'item', label: '油脂/雾气' },
  'sem:spell.transmutation.*': { builtin: 'refresh-cw', tone: 'arcane', label: '变化法术' },
  'sem:spell.transmutation.haste': { builtin: 'wind', tone: 'lightning', label: '加速' },
  'sem:spell.transmutation.fly': { builtin: 'feather', tone: 'frost', label: '飞行' },
  'sem:spell.transmutation.buff': { builtin: 'sparkles', tone: 'holy', label: '强化/变身' },
  'sem:spell.transmutation.nature': { builtin: 'sprout', tone: 'nature', label: '自然变形/植物' },
  'sem:spell.nature.*': { builtin: 'leaf', tone: 'nature', label: '自然法术' },
  'sem:spell.nature.entangle': { builtin: 'sprout', tone: 'nature', label: '纠缠/荆棘' },
  'sem:spell.water.*': { builtin: 'waves', tone: 'frost', label: '水系法术' },
  'sem:spell.earth.*': { builtin: 'mountain', tone: 'item', label: '土石法术' },
  'sem:spell.air.*': { builtin: 'wind', tone: 'frost', label: '气系/风系法术' },
  'sem:spell.time.*': { builtin: 'hourglass', tone: 'arcane', label: '时间法术' },
  'sem:spell.arcane.*': { builtin: 'wand-sparkles', tone: 'arcane', label: '奥术通用' },

  // === 2. combat 战斗域 ===
  'sem:combat.*': { builtin: 'swords', tone: 'martial', label: '战斗' },
  'sem:combat.melee.*': { builtin: 'sword', tone: 'martial', label: '近战攻击' },
  'sem:combat.melee.slash': { builtin: 'sword', tone: 'martial', label: '挥砍' },
  'sem:combat.melee.greatsword': { builtin: 'greatsword', tone: 'martial', label: '巨剑/双手剑' },
  'sem:combat.melee.katana': { builtin: 'katana', tone: 'martial', label: '太刀/武士刀' },
  'sem:combat.melee.dagger': { builtin: 'dagger', tone: 'martial', label: '匕首/短剑' },
  'sem:combat.melee.spear': { builtin: 'spear', tone: 'martial', label: '长枪/战戟' },
  'sem:combat.melee.staff': { builtin: 'staff', tone: 'arcane', label: '法杖/木杖' },
  'sem:combat.melee.twin': { builtin: 'swords', tone: 'martial', label: '双持连击' },
  'sem:combat.melee.axe': { builtin: 'axe', tone: 'martial', label: '斧击/重劈' },
  'sem:combat.melee.hammer': { builtin: 'hammer', tone: 'martial', label: '锤击/钝击' },
  'sem:combat.melee.pierce': { builtin: 'crosshair', tone: 'martial', label: '穿刺/突刺' },
  'sem:combat.melee.unarmed': { builtin: 'hand', tone: 'martial', label: '徒手/擒抱' },
  'sem:combat.melee.bite': { builtin: 'paw-print', tone: 'martial', label: '啃咬/爪击' },
  'sem:combat.ranged.*': { builtin: 'bow-arrow', tone: 'martial', label: '远程攻击' },
  'sem:combat.ranged.bow': { builtin: 'bow-arrow', tone: 'martial', label: '弓箭/射击' },
  'sem:combat.ranged.crossbow': { builtin: 'crossbow', tone: 'martial', label: '弩/重弩' },
  'sem:combat.ranged.throw': { builtin: 'target', tone: 'martial', label: '投掷' },
  'sem:combat.ranged.snipe': { builtin: 'crosshair', tone: 'martial', label: '瞄准/狙击' },
  'sem:combat.defense.*': { builtin: 'shield', tone: 'martial', label: '防御/格挡' },
  'sem:combat.defense.block': { builtin: 'shield-half', tone: 'martial', label: '举盾/招架' },
  'sem:combat.defense.dodge': { builtin: 'footprints', tone: 'nature', label: '闪避/撤步' },
  'sem:combat.defense.guard': { builtin: 'shield-check', tone: 'holy', label: '守护/戒备' },
  'sem:combat.maneuver.*': { builtin: 'swords', tone: 'martial', label: '战技' },
  'sem:combat.maneuver.trip': { builtin: 'anchor', tone: 'martial', label: '绊摔/缴械' },
  'sem:combat.maneuver.charge': { builtin: 'wind', tone: 'martial', label: '冲锋' },
  'sem:combat.explosion': { builtin: 'bomb', tone: 'fire', label: '爆炸/轰击' },

  // === 3. item 物品域 ===
  'sem:item.*': { builtin: 'package', tone: 'item', label: '物品' },
  'sem:item.weapon.*': { builtin: 'sword', tone: 'martial', label: '武器' },
  'sem:item.weapon.sword': { builtin: 'sword', tone: 'martial', label: '剑刃' },
  'sem:item.weapon.greatsword': { builtin: 'greatsword', tone: 'martial', label: '巨剑/双手剑' },
  'sem:item.weapon.katana': { builtin: 'katana', tone: 'martial', label: '太刀/武士刀' },
  'sem:item.weapon.dagger': { builtin: 'dagger', tone: 'martial', label: '匕首/短剑' },
  'sem:item.weapon.spear': { builtin: 'spear', tone: 'martial', label: '长枪/战戟' },
  'sem:item.weapon.axe': { builtin: 'axe', tone: 'martial', label: '战斧' },
  'sem:item.weapon.hammer': { builtin: 'hammer', tone: 'martial', label: '战锤/钝器' },
  'sem:item.weapon.bow': { builtin: 'bow-arrow', tone: 'martial', label: '弓箭' },
  'sem:item.weapon.crossbow': { builtin: 'crossbow', tone: 'martial', label: '弩/重弩' },
  'sem:item.weapon.staff': { builtin: 'staff', tone: 'arcane', label: '法杖/木杖' },
  'sem:item.ammo': { builtin: 'crosshair', tone: 'item', label: '弹药' },
  'sem:item.armor.*': { builtin: 'shirt', tone: 'item', label: '护甲' },
  'sem:item.armor.shield': { builtin: 'shield', tone: 'item', label: '盾牌' },
  'sem:item.armor.heavy': { builtin: 'shield-check', tone: 'martial', label: '重甲' },
  'sem:item.potion.*': { builtin: 'flask-conical', tone: 'nature', label: '药水' },
  'sem:item.potion.heal': { builtin: 'flask-round', tone: 'holy', label: '治疗药水' },
  'sem:item.potion.poison': { builtin: 'biohazard', tone: 'acid', label: '毒药/炼金' },
  'sem:item.potion.mana': { builtin: 'flask-conical', tone: 'arcane', label: '魔力/Buff药剂' },
  'sem:item.scroll.*': { builtin: 'scroll-text', tone: 'item', label: '卷轴' },
  'sem:item.book.*': { builtin: 'book-open', tone: 'arcane', label: '典籍/法术书' },
  'sem:item.magic.*': { builtin: 'gem', tone: 'arcane', label: '魔法奇物' },
  'sem:item.magic.ring': { builtin: 'circle-dot', tone: 'holy', label: '戒指' },
  'sem:item.magic.amulet': { builtin: 'crown', tone: 'holy', label: '护符/冠冕' },
  'sem:item.magic.wand': { builtin: 'wand-sparkles', tone: 'arcane', label: '魔杖/权杖' },
  'sem:item.tool.*': { builtin: 'wrench', tone: 'item', label: '工具' },
  'sem:item.tool.key': { builtin: 'key', tone: 'item', label: '钥匙/撬锁' },
  'sem:item.tool.lamp': { builtin: 'lamp', tone: 'holy', label: '提灯/照明' },
  'sem:item.tool.tent': { builtin: 'tent', tone: 'nature', label: '野营/补给' },
  'sem:item.tool.pick': { builtin: 'pickaxe', tone: 'item', label: '矿镐/器具' },
  'sem:item.gear.*': { builtin: 'backpack', tone: 'item', label: '行囊装备' },
  'sem:item.treasure.*': { builtin: 'gem', tone: 'holy', label: '宝石/财宝' },
  'sem:item.medical.*': { builtin: 'bandage', tone: 'holy', label: '急救/医疗包' },

  // === 4. status 状态域 ===
  'sem:status.*': { builtin: 'circle-dot', tone: 'neutral', label: '状态' },
  'sem:status.buff.*': { builtin: 'sparkles', tone: 'holy', label: '增益' },
  'sem:status.buff.haste': { builtin: 'wind', tone: 'lightning', label: '加速' },
  'sem:status.buff.shield': { builtin: 'shield-check', tone: 'arcane', label: '护盾/防护' },
  'sem:status.buff.bless': { builtin: 'sun', tone: 'holy', label: '祝福/鼓舞' },
  'sem:status.buff.regen': { builtin: 'heart-pulse', tone: 'nature', label: '再生/愈合' },
  'sem:status.buff.invisible': { builtin: 'eye-off', tone: 'arcane', label: '隐形' },
  'sem:status.debuff.*': { builtin: 'triangle-alert', tone: 'shadow', label: '减益' },
  'sem:status.debuff.burn': { builtin: 'flame', tone: 'fire', label: '燃烧/灼烧' },
  'sem:status.debuff.bleed': { builtin: 'droplet', tone: 'martial', label: '流血/创伤' },
  'sem:status.debuff.poison': { builtin: 'biohazard', tone: 'acid', label: '中毒/酸蚀' },
  'sem:status.debuff.freeze': { builtin: 'snowflake', tone: 'frost', label: '冰冻/迟缓' },
  'sem:status.debuff.stun': { builtin: 'zap', tone: 'lightning', label: '震慑/眩晕' },
  'sem:status.debuff.blind': { builtin: 'eye-off', tone: 'shadow', label: '目盲' },
  'sem:status.debuff.fear': { builtin: 'badge-alert', tone: 'shadow', label: '恐惧/战栗' },
  'sem:status.debuff.curse': { builtin: 'skull', tone: 'shadow', label: '诅咒/虚弱' },
  'sem:status.control.*': { builtin: 'anchor', tone: 'neutral', label: '控制' },
  'sem:status.control.root': { builtin: 'anchor', tone: 'nature', label: '定身/纠缠' },
  'sem:status.control.prone': { builtin: 'circle-slash', tone: 'neutral', label: '倒地' },
  'sem:status.control.sleep': { builtin: 'moon', tone: 'shadow', label: '昏睡/昏迷' },
  'sem:status.control.silence': { builtin: 'ban', tone: 'shadow', label: '沉默/封禁' },
  'sem:status.control.dead': { builtin: 'skull', tone: 'shadow', label: '死亡' },
  'sem:status.control.ghost': { builtin: 'ghost', tone: 'arcane', label: '灵体/虚化' },
  'sem:status.fatigue': { builtin: 'activity', tone: 'neutral', label: '疲乏/力竭' },
  'sem:status.alert': { builtin: 'circle-alert', tone: 'fire', label: '警戒/危险' },
  'sem:status.shield': { builtin: 'shield', tone: 'arcane', label: '防御/护甲' },
  'sem:status.speed': { builtin: 'zap', tone: 'lightning', label: '先攻/迅捷' },
  'sem:status.boot': { builtin: 'footprints', tone: 'nature', label: '移速/行动力' },
  'sem:status.hp': { builtin: 'heart-pulse', tone: 'martial', label: '生命值' },
  'sem:weapon.sword': { builtin: 'sword', tone: 'martial', label: '剑刃' },
  'sem:weapon.blade': { builtin: 'swords', tone: 'martial', label: '刀刃/武技' },
  'sem:class.fighter': { builtin: 'swords', tone: 'martial', label: '战士/战技' },
  'sem:class.blood': { builtin: 'droplet', tone: 'fire', label: '血统/强化' },

  // === 5. class 职业与特性域 ===
  'sem:class.*': { builtin: 'star', tone: 'holy', label: '职业/特性' },
  'sem:class.martial': { builtin: 'swords', tone: 'martial', label: '武者/战士' },
  'sem:class.barbarian': { builtin: 'axe', tone: 'fire', label: '狂战/蛮族' },
  'sem:class.paladin': { builtin: 'shield-check', tone: 'holy', label: '圣武/守卫' },
  'sem:class.ranger': { builtin: 'trees', tone: 'nature', label: '游侠/荒野' },
  'sem:class.rogue': { builtin: 'venetian-mask', tone: 'shadow', label: '游荡/潜行' },
  'sem:class.arcane': { builtin: 'wand-sparkles', tone: 'arcane', label: '奥术/法师' },
  'sem:class.divine': { builtin: 'sun', tone: 'holy', label: '神术/牧师' },
  'sem:class.druid': { builtin: 'leaf', tone: 'nature', label: '德鲁伊/自然' },
  'sem:class.bard': { builtin: 'music', tone: 'arcane', label: '诗人/律动' },
  'sem:class.monk': { builtin: 'hand', tone: 'holy', label: '武僧/禅修' },
  'sem:class.alchemist': { builtin: 'beaker', tone: 'acid', label: '炼金术师' },
  'sem:class.feat.*': { builtin: 'trophy', tone: 'item', label: '专长' },
  'sem:class.feat.combat': { builtin: 'swords', tone: 'martial', label: '战斗专长' },
  'sem:class.feat.magic': { builtin: 'sparkles', tone: 'arcane', label: '超魔/法术专长' },
  'sem:class.feat.item': { builtin: 'anvil', tone: 'item', label: '造物专长' },
  'sem:class.trait.*': { builtin: 'feather', tone: 'neutral', label: '背景特质' },
  'sem:class.flaw': { builtin: 'triangle-alert', tone: 'shadow', label: '缺陷' },
  'sem:class.monster.*': { builtin: 'bug', tone: 'shadow', label: '怪物/生物' },
  'sem:class.monster.undead': { builtin: 'skull', tone: 'shadow', label: '亡灵' },
  'sem:class.monster.beast': { builtin: 'paw-print', tone: 'nature', label: '野兽' },
  'sem:class.monster.dragon': { builtin: 'flame', tone: 'fire', label: '龙类' },
  'sem:class.npc': { builtin: 'user', tone: 'neutral', label: '角色/NPC' },
  'sem:class.squad': { builtin: 'users', tone: 'holy', label: '小队/阵营' },
  'sem:class.noble': { builtin: 'crown', tone: 'holy', label: '王权/领袖' },
  'sem:class.scholar': { builtin: 'graduation-cap', tone: 'arcane', label: '学者/学识' },

  // === 6. scifi 科幻与现代域 ===
  'sem:scifi.*': { builtin: 'cpu', tone: 'tech', label: '科技' },
  'sem:scifi.weapon.*': { builtin: 'crosshair', tone: 'tech', label: '热武器/枪械' },
  'sem:scifi.weapon.pistol': { builtin: 'pistol', tone: 'tech', label: '手枪/左轮' },
  'sem:scifi.weapon.rifle': { builtin: 'rifle', tone: 'tech', label: '步枪/自动武器' },
  'sem:scifi.weapon.energy': { builtin: 'zap', tone: 'tech', label: '能量武器/激光' },
  'sem:scifi.weapon.explosive': { builtin: 'bomb', tone: 'fire', label: '爆破/手雷' },
  'sem:scifi.cyber.*': { builtin: 'cpu', tone: 'tech', label: '义体/芯片' },
  'sem:scifi.bio.*': { builtin: 'syringe', tone: 'acid', label: '基因/注射剂' },
  'sem:scifi.bio.med': { builtin: 'pill', tone: 'holy', label: '医疗药剂' },
  'sem:scifi.bio.mutation': { builtin: 'biohazard', tone: 'acid', label: '变异/血统' },
  'sem:scifi.energy.*': { builtin: 'battery-charging', tone: 'tech', label: '能源/充能' },
  'sem:scifi.comms': { builtin: 'radio', tone: 'tech', label: '通讯/电台' },
  'sem:scifi.magnet': { builtin: 'magnet', tone: 'tech', label: '电磁/重力' },
  'sem:scifi.shield': { builtin: 'shield-alert', tone: 'tech', label: '力场护盾' },
  'sem:scifi.orbit': { builtin: 'orbit', tone: 'tech', label: '空间/轨道' },
  'sem:scifi.tool': { builtin: 'wrench', tone: 'tech', label: '工程工具' },

  // === 7. investigate 调查与探索域 ===
  'sem:investigate.*': { builtin: 'search', tone: 'neutral', label: '调查' },
  'sem:investigate.search': { builtin: 'zoom-in', tone: 'neutral', label: '搜寻/检视' },
  'sem:investigate.clue': { builtin: 'fingerprint', tone: 'tech', label: '线索/痕迹' },
  'sem:investigate.map': { builtin: 'map', tone: 'item', label: '地图/地形' },
  'sem:investigate.compass': { builtin: 'compass', tone: 'item', label: '导航/定向' },
  'sem:investigate.idea': { builtin: 'lightbulb', tone: 'holy', label: '灵感/推理' },
  'sem:investigate.doc': { builtin: 'file-text', tone: 'item', label: '档案/文书' },
  'sem:investigate.lock': { builtin: 'lock', tone: 'item', label: '开锁/陷阱' },
  'sem:investigate.camera': { builtin: 'camera', tone: 'tech', label: '取证/摄影' },
  'sem:investigate.listen': { builtin: 'ear', tone: 'neutral', label: '聆听/察觉' },
  'sem:investigate.time': { builtin: 'calendar', tone: 'neutral', label: '时间线/记录' },
  'sem:investigate.bell': { builtin: 'bell', tone: 'holy', label: '警报/信标' },
  'sem:investigate.law': { builtin: 'gavel', tone: 'item', label: '裁决/法规' },
  'sem:investigate.world': { builtin: 'globe', tone: 'tech', label: '世界/地理' },
  'sem:investigate.ruin': { builtin: 'castle', tone: 'neutral', label: '建筑/遗迹' },
  'sem:investigate.book': { builtin: 'book', tone: 'item', label: '档案典籍' },
  'sem:investigate.unknown': { builtin: 'help-circle', tone: 'neutral', label: '未知' },
});

const BUILTIN_ICON_ALIASES = Object.freeze({
  'alert-circle': 'circle-alert',
  'alert-triangle': 'triangle-alert',
  'help-circle': 'help-circle',
  sword: 'sword',
  swords: 'swords',
  magic: 'sparkles',
  heal: 'heart-pulse',
  poison: 'biohazard',
  buff: 'sparkles',
  debuff: 'triangle-alert',
});

function isValidTone(tone) {
  return typeof tone === 'string' && Object.hasOwn(ICON_TONE_PALETTE, tone);
}

/**
 * 规范化内置图标 ID（兼容无前缀旧名称如 "flame"、"circle-dot"）。
 */
export function normalizeBuiltinIconId(rawId) {
  const key = String(rawId || '').trim().toLowerCase().replace(/^builtin:/, '');
  if (!key) return '';
  if (Object.hasOwn(BUILTIN_ICONS, key)) return key;
  if (Object.hasOwn(BUILTIN_ICON_ALIASES, key)) return BUILTIN_ICON_ALIASES[key];
  return '';
}

/**
 * 生成 sem:a.b.c -> sem:a.b.* -> sem:a.* -> sem:* 逐级通配回退键列表。
 */
export function expandSemanticCandidates(semKey) {
  const raw = String(semKey || '').trim().toLowerCase();
  if (!raw.startsWith('sem:')) return [];
  const body = raw.slice(4).replace(/\.?\*+$/, '');
  const parts = body.split('.').filter(Boolean);
  if (!parts.length) return ['sem:*'];
  const candidates = [`sem:${parts.join('.')}`];
  for (let len = parts.length - 1; len >= 1; len -= 1) {
    candidates.push(`sem:${parts.slice(0, len).join('.')}.*`);
  }
  candidates.push('sem:*');
  return [...new Set(candidates)];
}

function lookupBuiltinBySemantic(semKey) {
  for (const candidate of expandSemanticCandidates(semKey)) {
    if (Object.hasOwn(SEMANTIC_ICON_MAP, candidate)) {
      return { ...SEMANTIC_ICON_MAP[candidate], matchedKey: candidate };
    }
  }
  return { builtin: 'circle-dot', tone: 'neutral', label: '默认', matchedKey: '' };
}

function inferGranularWeaponKey(titleText, isItem = false) {
  if (/手枪|左轮|pistol|revolver/i.test(titleText)) return 'sem:scifi.weapon.pistol';
  if (/步枪|冲锋枪|霰弹枪|狙击枪|机枪|rifle|shotgun|smg|carbine/i.test(titleText)) return 'sem:scifi.weapon.rifle';
  if (/巨剑|大剑|双手剑|重剑|greatsword|claymore/i.test(titleText)) return isItem ? 'sem:item.weapon.greatsword' : 'sem:combat.melee.greatsword';
  if (/太刀|武士刀|打刀|野太刀|长刀|katana|odachi|wakizashi/i.test(titleText)) return isItem ? 'sem:item.weapon.katana' : 'sem:combat.melee.katana';
  if (/匕首|短剑|小刀|刺刃|dagger|knife|dirk/i.test(titleText)) return isItem ? 'sem:item.weapon.dagger' : 'sem:combat.melee.dagger';
  if (/长枪|长矛|骑枪|战戟|长戟|标枪|spear|lance|pike|halberd|javelin/i.test(titleText)) return isItem ? 'sem:item.weapon.spear' : 'sem:combat.melee.spear';
  if (/弩|crossbow/i.test(titleText)) return isItem ? 'sem:item.weapon.crossbow' : 'sem:combat.ranged.crossbow';
  if (/法杖|木杖|长杖|魔杖|quarterstaff|staff/i.test(titleText)) return isItem ? 'sem:item.weapon.staff' : 'sem:combat.melee.staff';
  return '';
}

/**
 * 纯函数语义推导：根据条目类型、名称、伤害类型、描述与学派自动推断 sem:* 槽位键（100% 规则无关）。
 */
export function inferSemanticIconKey(entry = {}) {
  const item = entry && typeof entry === 'object' ? entry : { name: String(entry || '') };
  const category = String(item.category || item.kind || '').toLowerCase();
  const damageText = Array.isArray(item.effects?.damage)
    ? item.effects.damage.map(d => `${d?.damageType || ''} ${d?.label || ''}`).join(' ')
    : String(item.damageType || '');
  const name = String(item.name || item.label || item.id || '');
  const desc = String(item.description || item.summary || '');
  const text = `${name} ${damageText} ${item.school || ''} ${item.slot || ''} ${item.featureType || ''} ${desc}`.toLowerCase();
  const titleText = `${name} ${damageText} ${item.school || ''} ${item.slot || ''}`.toLowerCase();

  // Status entries
  if (category === 'status' || category === 'statuses' || category === 'buff' || category === 'debuff' || category === 'derived') {
    if (/死亡|dead|death|亡灵/i.test(titleText)) return 'sem:status.control.dead';
    if (/灵体|虚化|ghost|phase/i.test(titleText)) return 'sem:status.control.ghost';
    if (/倒地|prone/i.test(titleText)) return 'sem:status.control.prone';
    if (/定身|纠缠|束缚|root|entangl|immobil|paralyz/i.test(titleText)) return 'sem:status.control.root';
    if (/昏迷|昏睡|睡眠|unconscious|sleep/i.test(titleText)) return 'sem:status.control.sleep';
    if (/沉默|禁魔|silenc/i.test(titleText)) return 'sem:status.control.silence';
    if (/燃烧|灼烧|火焰|burn|fire/i.test(titleText)) return 'sem:status.debuff.burn';
    if (/流血|创伤|bleed/i.test(titleText)) return 'sem:status.debuff.bleed';
    if (/中毒|毒素|酸|poison|acid/i.test(titleText)) return 'sem:status.debuff.poison';
    if (/冰冻|寒冷|迟缓|frost|freeze|slow/i.test(titleText)) return 'sem:status.debuff.freeze';
    if (/震慑|眩晕|晕眩|stun|daze/i.test(titleText)) return 'sem:status.debuff.stun';
    if (/目盲|失明|blind/i.test(titleText)) return 'sem:status.debuff.blind';
    if (/恐惧|战栗|惊恐|fear|shaken|fright/i.test(titleText)) return 'sem:status.debuff.fear';
    if (/诅咒|虚弱|curse|weaken/i.test(titleText)) return 'sem:status.debuff.curse';
    if (/疲乏|力竭|fatigu|exhaust/i.test(titleText)) return 'sem:status.fatigue';
    if (/隐形|invisib/i.test(titleText)) return 'sem:status.buff.invisible';
    if (/加速|haste/i.test(titleText)) return 'sem:status.buff.haste';
    if (/护盾|防护|护甲|树肤|shield|armor|ward|barkskin/i.test(titleText)) return 'sem:status.buff.shield';
    if (/祝福|鼓舞|士气|bless|inspire/i.test(titleText)) return 'sem:status.buff.bless';
    if (/再生|愈合|治疗|regen|heal/i.test(titleText)) return 'sem:status.buff.regen';
    return category === 'buff' ? 'sem:status.buff.*' : (category === 'debuff' ? 'sem:status.debuff.*' : 'sem:status.*');
  }

  // Monsters / actors
  if (category === 'monster' || category === 'monsters' || category === 'actor' || category === 'actors' || item.type === 'monster' || item.type === 'npc') {
    if (/龙|dragon|wyrm|drake/i.test(titleText)) return 'sem:class.monster.dragon';
    if (/亡灵|丧尸|僵尸|骷髅|幽灵|吸血鬼|巫妖|undead|zombie|skeleton|ghoul|lich/i.test(titleText)) return 'sem:class.monster.undead';
    if (/野兽|狼|熊|虎|狮|蛇|蛛|兽|beast|wolf|bear/i.test(titleText)) return 'sem:class.monster.beast';
    if (/机器人|机械|生化|异形|cyber|mech|alien|drone/i.test(titleText)) return 'sem:scifi.*';
    return item.type === 'pc' ? 'sem:class.npc' : 'sem:class.monster.*';
  }

  // Items
  if (category === 'item' || category === 'items' || category === 'gear' || category === 'consumable' || category === 'magic' || category === 'valuable' || category === 'weapon' || category === 'ammo') {
    if (category === 'ammo') {
      if (/箭|矢|arrow|bolt/i.test(titleText)) return 'sem:item.weapon.bow';
      return 'sem:item.ammo';
    }
    if (/手雷|炸弹|爆破|grenade|bomb|c4/i.test(titleText)) return 'sem:scifi.weapon.explosive';
    if (/激光|高斯|能量|等离子|电浆|电磁|laser|plasma|energy|gauss/i.test(titleText)) return 'sem:scifi.weapon.energy';
    const granularItem = inferGranularWeaponKey(titleText, true);
    if (granularItem) return granularItem;
    if (/枪|gun/i.test(titleText)) return 'sem:scifi.weapon.*';
    if (/急救|绷带|医疗包|止血|bandage|medkit/i.test(titleText)) return 'sem:item.medical.*';
    if (/血清|基因|注射|针剂|药剂|t-病毒|serum|syringe/i.test(titleText)) return 'sem:scifi.bio.*';
    if (/药水|药剂|魔药|potion|elixir/i.test(titleText)) {
      if (/治疗|愈合|生命|heal|cure/i.test(titleText)) return 'sem:item.potion.heal';
      if (/毒|酸|poison|acid/i.test(titleText)) return 'sem:item.potion.poison';
      return 'sem:item.potion.*';
    }
    if (/卷轴|scroll/i.test(titleText)) return 'sem:item.scroll.*';
    if (/书|典籍|法典|book|tome|grimoire/i.test(titleText)) return 'sem:item.book.*';
    if (/戒指|ring/i.test(titleText)) return 'sem:item.magic.ring';
    if (/护符|项链|吊坠|头冠|头饰|冠|amulet|necklace|crown|headband/i.test(titleText)) return 'sem:item.magic.amulet';
    if (/权杖|wand|rod/i.test(titleText)) return 'sem:item.magic.wand';
    if (/盾|shield|buckler/i.test(titleText)) return 'sem:item.armor.shield';
    if (/甲|铠|皮衣|护胸|长袍|护腕|护肩|斗篷|腰带|靴|armor|mail|plate|cloak|robe|boots|belt/i.test(titleText)) return 'sem:item.armor.*';
    if (/斧|axe/i.test(titleText)) return 'sem:item.weapon.axe';
    if (/锤|钉头|棍|棒|hammer|mace|club|flail/i.test(titleText)) return 'sem:item.weapon.hammer';
    if (/弓|箭|bow/i.test(titleText)) return 'sem:item.weapon.bow';
    if (/剑|刀|刃|矛|戟|镰|sword|blade|glaive/i.test(titleText)) return 'sem:item.weapon.sword';
    if (/钥匙|撬锁|工具|key|lockpick|tool/i.test(titleText)) return 'sem:item.tool.key';
    if (/灯|火把|照明|lamp|lantern|torch/i.test(titleText)) return 'sem:item.tool.lamp';
    if (/艾恩石|宝石|宝玉|珍珠|水晶|gem|stone|pearl|crystal/i.test(titleText)) return 'sem:item.treasure.*';
    if (category === 'magic') return 'sem:item.magic.*';
    if (category === 'valuable') return 'sem:item.treasure.*';
    if (category === 'weapon') return 'sem:item.weapon.sword';
    return 'sem:item.gear.*';
  }

  // Features / feats / traits / flaws
  if (category === 'feature' || category === 'features' || category === 'feat' || category === 'trait' || category === 'classfeature' || category === 'background') {
    if (/缺陷|flaw|drawback/i.test(titleText)) return 'sem:class.flaw';
    if (/制造|制作|锻造|附魔|打造|craft|forge|scribe|brew/i.test(titleText)) return 'sem:class.feat.item';
    if (/超魔|法术|施法|奥术|spell|metamagic|arcane|channel/i.test(titleText)) return 'sem:class.feat.magic';
    if (/攻击|重击|猛力|顺劈|闪避|防御|双持|射击|射术|战技|盾|武器|combat|attack|crit|cleave|dodge|shot|weapon|shield/i.test(titleText)) return 'sem:class.feat.combat';
    if (/背景|特质|trait|background/i.test(category)) return 'sem:class.trait.*';
    return 'sem:class.feat.*';
  }

  // Spells (explicit category or has spellLevel)
  const isSpell = category === 'spell' || category === 'spells'
    || (item.cost && item.cost.spellLevel !== undefined && item.cost.spellLevel !== null);
  if (isSpell) {
    if (/火球|爆炎|烈焰|流星|燃烧|火|flame|fire|burn|scorching|meteor/i.test(titleText)) {
      if (/火球|爆|流星|ball|blast|meteor/i.test(titleText)) return 'sem:spell.fire.ball';
      if (/射线|束|ray|beam/i.test(titleText)) return 'sem:spell.fire.ray';
      if (/墙|wall/i.test(titleText)) return 'sem:spell.fire.wall';
      if (/息|breath/i.test(titleText)) return 'sem:spell.fire.breath';
      return 'sem:spell.fire.*';
    }
    if (/冰|寒|霜|雪|冻|frost|ice|cold|snow|chill/i.test(titleText)) {
      if (/锥|cone/i.test(titleText)) return 'sem:spell.frost.cone';
      if (/暴|风暴|storm/i.test(titleText)) return 'sem:spell.frost.storm';
      if (/射线|ray/i.test(titleText)) return 'sem:spell.frost.ray';
      return 'sem:spell.frost.*';
    }
    if (/雷|电|闪电|lightning|thunder|shock|electric/i.test(titleText)) {
      if (/连锁|chain/i.test(titleText)) return 'sem:spell.lightning.chain';
      if (/暴|storm/i.test(titleText)) return 'sem:spell.lightning.storm';
      return 'sem:spell.lightning.bolt';
    }
    if (/酸|腐|毒|acid|corros|poison|venom/i.test(titleText)) {
      if (/飞溅|splash/i.test(titleText)) return 'sem:spell.acid.splash';
      if (/箭|arrow/i.test(titleText)) return 'sem:spell.acid.arrow';
      if (/云|雾|cloud|fog/i.test(titleText)) return 'sem:spell.acid.cloud';
      return 'sem:spell.acid.*';
    }
    if (/音波|雷鸣|吼|尖啸|sonic|sound|shout/i.test(titleText)) return 'sem:spell.sonic.*';
    if (/力场|魔法飞弹|force|missile/i.test(titleText)) {
      return /飞弹|missile/i.test(titleText) ? 'sem:spell.force.missile' : 'sem:spell.force.shield';
    }
    if (/复活|复生|起死回生|resurrect|raise dead/i.test(titleText)) return 'sem:spell.holy.resurrect';
    if (/治疗|治愈|愈合|恢复|医疗|cure|heal|restoration/i.test(titleText)) return 'sem:spell.holy.heal';
    if (/祝福|祈祷|圣光|光辉|净化|驱邪|bless|holy|light|prayer|purify/i.test(titleText)) return 'sem:spell.holy.bless';
    if (/制裁|破邪|smite/i.test(titleText)) return 'sem:spell.holy.smite';
    if (/解除魔法|破除|驱散|dispel|remove/i.test(titleText)) return 'sem:spell.abjuration.dispel';
    if (/护盾|法师护甲|防护|结界|抵抗|shield|armor|protect|ward|resist/i.test(titleText)) return 'sem:spell.abjuration.ward';
    if (/隐形|invisib/i.test(titleText)) return 'sem:spell.illusion.invis';
    if (/镜像|幻影|幻象|mirror|image|illusion|phantom/i.test(titleText)) return 'sem:spell.illusion.*';
    if (/魅惑|支配|困惑|狂笑|charm|dominat|confus/i.test(titleText)) return 'sem:spell.enchant.charm';
    if (/睡眠|催眠|sleep/i.test(titleText)) return 'sem:spell.enchant.sleep';
    if (/定身|麻痹|禁锢|hold|paralyz/i.test(titleText)) return 'sem:spell.enchant.hold';
    if (/恐惧|战栗|恐慌|fear|scare|panic/i.test(titleText)) return 'sem:spell.necro.fear';
    if (/诅咒|虚弱|凋零|亡灵|唤起|死灵|curse|blight|undead|necro|animate dead/i.test(titleText)) return 'sem:spell.necro.*';
    if (/传送|闪现|任意门|瞬移|teleport|blink|dimension door/i.test(titleText)) return 'sem:spell.conjuration.teleport';
    if (/召唤|summon/i.test(titleText)) return 'sem:spell.conjuration.summon';
    if (/侦测|辨识|真实视域|预言|占卜|洞察|detect|identify|true seeing|divin|augury/i.test(titleText)) return 'sem:spell.divination.detect';
    if (/加速|迅捷|haste|expeditious/i.test(titleText)) return 'sem:spell.transmutation.haste';
    if (/飞行|羽落|fly|levitat|feather fall/i.test(titleText)) return 'sem:spell.transmutation.fly';
    if (/纠缠|藤蔓|植物|树|荆棘|entangl|plant|barkskin|vine/i.test(titleText)) return 'sem:spell.nature.entangle';
    if (/水|海|浪|雾|water|wave|fog|mist/i.test(titleText)) return 'sem:spell.water.*';
    if (/土|石|岩|地震|earth|stone|rock|quake/i.test(titleText)) return 'sem:spell.earth.*';
    if (/风|气|飓|air|wind|gust/i.test(titleText)) return 'sem:spell.air.*';
    if (/时间|时停|time|temporal/i.test(titleText)) return 'sem:spell.time.*';
    if (/暗影|黑暗|shadow|darkness/i.test(titleText)) return 'sem:spell.shadow.*';
    // School fallback
    if (/塑能|evoc/i.test(text)) return 'sem:spell.fire.*';
    if (/防护|abjur/i.test(text)) return 'sem:spell.abjuration.*';
    if (/咒法|conjur/i.test(text)) return 'sem:spell.conjuration.*';
    if (/预言|divin/i.test(text)) return 'sem:spell.divination.*';
    if (/附魔|enchant/i.test(text)) return 'sem:spell.enchant.*';
    if (/幻术|illus/i.test(text)) return 'sem:spell.illusion.*';
    if (/死灵|necro/i.test(text)) return 'sem:spell.necro.*';
    if (/变化|transmut/i.test(text)) return 'sem:spell.transmutation.*';
    return 'sem:spell.arcane.*';
  }

  // Sci-fi / modern attacks & abilities
  if (/激光|等离子|高斯|脉冲|电磁|黑客|义体|病毒|基因锁|laser|plasma|pulse|cyber|hack/i.test(titleText)) {
    if (/激光|高斯|等离子|脉冲|能量|电磁|laser|plasma|pulse|gauss/i.test(titleText)) return 'sem:scifi.weapon.energy';
    if (/基因|变异|血统|病毒|gene|mutat|virus/i.test(titleText)) return 'sem:scifi.bio.mutation';
    if (/护盾|力场|shield/i.test(titleText)) return 'sem:scifi.shield';
    return 'sem:scifi.*';
  }
  if (/手雷|榴弹|炸弹|爆破|爆炸|grenade|bomb|explos/i.test(titleText)) return 'sem:combat.explosion';
  const granularAction = inferGranularWeaponKey(titleText, false);
  if (granularAction) return granularAction;
  if (/射击|开火|gun|snipe/i.test(titleText)) return 'sem:scifi.weapon.*';

  // Combat attacks & abilities
  if (category === 'attack' || category === 'actions' || category === 'action' || category === 'ability') {
    if (/治疗|急救|包扎|heal|med/i.test(titleText)) return 'sem:item.medical.*';
    if (/冲锋|charge/i.test(titleText)) return 'sem:combat.maneuver.charge';
    if (/绊摔|缴械|擒抱|推撞|trip|disarm|grappl/i.test(titleText)) return 'sem:combat.maneuver.trip';
    if (/格挡|防御|招架|举盾|guard|block|parry/i.test(titleText)) return 'sem:combat.defense.block';
    if (/闪避|撤步|翻滚|dodge|evade/i.test(titleText)) return 'sem:combat.defense.dodge';
    if (/弓|射|箭|bow|arrow|shoot/i.test(titleText)) return 'sem:combat.ranged.bow';
    if (/投掷|飞刀|飞镖|throw/i.test(titleText)) return 'sem:combat.ranged.throw';
    if (/斧|劈|axe|cleave/i.test(titleText)) return 'sem:combat.melee.axe';
    if (/锤|砸|钝击|hammer|mace/i.test(titleText)) return 'sem:combat.melee.hammer';
    if (/咬|爪|扑|撕|bite|claw/i.test(titleText)) return 'sem:combat.melee.bite';
    if (/拳|掌|踢|徒手|fist|punch|kick|unarmed/i.test(titleText)) return 'sem:combat.melee.unarmed';
    if (/刺|枪|矛|pierce|thrust/i.test(titleText)) return 'sem:combat.melee.pierce';
    if (/火焰|火|fire/i.test(titleText)) return 'sem:spell.fire.*';
    if (/冰|寒|frost|ice/i.test(titleText)) return 'sem:spell.frost.*';
    if (/雷|电|lightning|shock/i.test(titleText)) return 'sem:spell.lightning.*';
    if (/调查|侦查|搜索|察觉|search|investigat|percept/i.test(titleText)) return 'sem:investigate.search';
    if (item.check?.attackType === 'ranged' || item.check?.attackType === 'ranged_touch') return 'sem:combat.ranged.*';
    return 'sem:combat.melee.slash';
  }

  return 'sem:spell.arcane.*' === 'sem:spell.arcane.*' && /魔法|法术|奥术/.test(titleText)
    ? 'sem:spell.arcane.*'
    : 'sem:combat.*';
}

/**
 * 构建当前启用的外置图标包索引（供 resolveIconSpec 快速查找）。
 */
export function buildActivePackIndex(packs = [], activePackIds = []) {
  const packMap = new Map();
  for (const pack of Array.isArray(packs) ? packs : []) {
    if (pack && pack.packId) packMap.set(pack.packId, pack);
  }
  const orderedPacks = [];
  const activeSet = new Set();
  for (const rawId of Array.isArray(activePackIds) ? activePackIds : []) {
    const id = String(rawId || '').trim();
    if (id && packMap.has(id) && !activeSet.has(id)) {
      activeSet.add(id);
      orderedPacks.push(packMap.get(id));
    }
  }
  return { packMap, orderedPacks, activePackIds: [...activeSet] };
}

function resolvePackAssetUrl(packMap, packId, relPath) {
  const pack = packMap?.get?.(packId);
  const baseUrl = pack?.assetBaseUrl || `/api/icon-packs/${encodeURIComponent(packId)}/`;
  const cleanRel = String(relPath || '').replace(/^\/+/, '');
  return `${baseUrl}${cleanRel.split('/').map(encodeURIComponent).join('/')}`;
}

function lookupSemanticInActivePacks(semKey, activePackIndex) {
  if (!activePackIndex) return null;
  const ordered = Array.isArray(activePackIndex.orderedPacks)
    ? activePackIndex.orderedPacks
    : (Array.isArray(activePackIndex) ? activePackIndex : []);
  if (!ordered.length) return null;
  const candidates = expandSemanticCandidates(semKey);
  for (const candidate of candidates) {
    for (const pack of ordered) {
      const map = pack?.semanticMap;
      if (map && typeof map === 'object' && Object.hasOwn(map, candidate)) {
        const relFile = map[candidate];
        if (typeof relFile === 'string' && relFile.trim()) {
          const baseUrl = pack.assetBaseUrl || `/api/icon-packs/${encodeURIComponent(pack.packId)}/`;
          const url = `${baseUrl}${relFile.replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/')}`;
          return { packId: pack.packId, matchedKey: candidate, file: relFile, url };
        }
      }
    }
  }
  return null;
}

/**
 * 三级语义图标解析器（纯函数）：
 * 1. 显式 pack:* 或 builtin:*（以及无前缀旧 Lucide 名称）优先；
 * 2. sem:a.b.c（或无 icon 时由 inferSemanticIconKey 自动推导）查 activePackIndex，按 sem:a.b.c -> sem:a.b.* -> sem:a.* 逐级通配回退；
 * 3. 未命中或无外置包时自动回退至内置矢量 + 12 色语义色板。
 */
export function resolveIconSpec(entryOrIcon, activePackIndex = null, options = {}) {
  const isObj = Boolean(entryOrIcon && typeof entryOrIcon === 'object');
  const rawIcon = String(
    isObj ? (entryOrIcon.icon ?? '') : (entryOrIcon ?? ''),
  ).trim();
  const explicitTone = String(
    options.tone || (isObj ? entryOrIcon.iconTone : '') || '',
  ).trim().toLowerCase();

  const packMap = activePackIndex?.packMap instanceof Map ? activePackIndex.packMap : null;

  // Tier 1a: explicit pack:<packId>/<relPath>
  if (rawIcon.startsWith('pack:')) {
    const rest = rawIcon.slice(5);
    const slashIdx = rest.indexOf('/');
    if (slashIdx > 0) {
      const packId = rest.slice(0, slashIdx).trim();
      const relPath = rest.slice(slashIdx + 1).trim();
      if (packId && relPath) {
        const fallbackSem = inferSemanticIconKey(isObj ? entryOrIcon : { name: relPath });
        const fallbackMeta = lookupBuiltinBySemantic(fallbackSem);
        const tone = isValidTone(explicitTone) ? explicitTone : fallbackMeta.tone;
        return {
          source: 'pack',
          protocol: 'pack',
          packId,
          file: relPath,
          url: resolvePackAssetUrl(packMap, packId, relPath),
          fallbackBuiltinId: fallbackMeta.builtin,
          semanticKey: fallbackSem,
          tone,
          palette: ICON_TONE_PALETTE[tone] || ICON_TONE_PALETTE.neutral,
          label: isObj ? String(entryOrIcon.name || entryOrIcon.label || '') : relPath,
        };
      }
    }
  }

  // Tier 1b: explicit builtin:<iconId> or legacy unprefixed Lucide name
  if (rawIcon.startsWith('builtin:') || (rawIcon && !rawIcon.startsWith('sem:'))) {
    const builtinId = normalizeBuiltinIconId(rawIcon);
    if (builtinId) {
      const tone = isValidTone(explicitTone)
        ? explicitTone
        : (isObj ? lookupBuiltinBySemantic(inferSemanticIconKey(entryOrIcon)).tone : 'neutral');
      return {
        source: 'builtin',
        protocol: rawIcon.startsWith('builtin:') ? 'builtin' : 'legacy-builtin',
        builtinId,
        fallbackBuiltinId: builtinId,
        url: null,
        semanticKey: null,
        tone,
        palette: ICON_TONE_PALETTE[tone] || ICON_TONE_PALETTE.neutral,
        label: isObj ? String(entryOrIcon.name || entryOrIcon.label || builtinId) : builtinId,
      };
    }
  }

  // Tier 2: semantic key (explicit sem:* or inferred)
  const semanticKey = rawIcon.startsWith('sem:')
    ? rawIcon.toLowerCase()
    : inferSemanticIconKey(isObj ? entryOrIcon : { name: rawIcon });
  const fallbackMeta = lookupBuiltinBySemantic(semanticKey);
  const tone = isValidTone(explicitTone) ? explicitTone : fallbackMeta.tone;
  const palette = ICON_TONE_PALETTE[tone] || ICON_TONE_PALETTE.neutral;

  const packHit = options.forceBuiltin ? null : lookupSemanticInActivePacks(semanticKey, activePackIndex);
  if (packHit) {
    return {
      source: 'pack',
      protocol: 'sem',
      packId: packHit.packId,
      file: packHit.file,
      matchedKey: packHit.matchedKey,
      url: packHit.url,
      fallbackBuiltinId: fallbackMeta.builtin,
      semanticKey,
      tone,
      palette,
      label: isObj ? String(entryOrIcon.name || entryOrIcon.label || fallbackMeta.label) : fallbackMeta.label,
    };
  }

  // Tier 3: builtin vector fallback + semantic tone palette
  return {
    source: 'builtin',
    protocol: 'sem',
    builtinId: fallbackMeta.builtin,
    fallbackBuiltinId: fallbackMeta.builtin,
    matchedKey: fallbackMeta.matchedKey,
    url: null,
    semanticKey,
    tone,
    palette,
    label: isObj ? String(entryOrIcon.name || entryOrIcon.label || fallbackMeta.label) : fallbackMeta.label,
  };
}

function escapeAttr(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[ch]);
}

/**
 * 渲染内置 Lucide SVG 图标字符串。
 */
export function renderBuiltinIconSvg(iconId, { size = 18, className = 'rpg-builtin-svg', strokeWidth = 1.9 } = {}) {
  const safeId = normalizeBuiltinIconId(iconId) || 'circle-dot';
  const nodes = BUILTIN_ICONS[safeId] || CircleDot;
  const safeSize = Number.isFinite(Number(size)) ? Math.max(8, Math.min(96, Number(size))) : 18;
  const children = nodes.map(([tag, attrs]) => `<${tag} ${Object.entries(attrs || {})
    .map(([k, v]) => `${k}="${escapeAttr(v)}"`).join(' ')}></${tag}>`).join('');
  return `<svg class="${escapeAttr(className)}" viewBox="0 0 24 24" width="${safeSize}" height="${safeSize}" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${children}</svg>`;
}

/**
 * 返回可供选图器检索的全部内置图标清单。
 */
export function listBuiltinIcons() {
  return Object.keys(BUILTIN_ICONS).sort().map(id => ({
    id,
    iconRef: `builtin:${id}`,
    label: id.replace(/-/g, ' '),
    source: 'builtin',
  }));
}
