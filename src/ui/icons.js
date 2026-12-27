import {
  LibraryBig, Clock3, Star, Book, Globe, FolderHeart, LayoutGrid,
  List, ArrowDownWideNarrow, History, Pin, PanelsTopLeft, PanelLeftOpen, Import,
  ArrowLeft, ArrowRight, ChevronLeft, ChevronsUpDown, GripVertical, Footprints, Award,
  WandSparkles, UsersRound, Backpack, ShieldHalf, Gem, ScrollText, GitFork,
  PawPrint, Orbit, GraduationCap, BookPlus, ChevronUp,
  Wrench, PanelLeftClose, Menu, Ellipsis, Maximize2, Minimize2, Tags,
  ListFilter, ArrowUp, Flame, Hourglass, Scan, Link2, ScanEye, CircleCheck, Calculator,
  Timer, Telescope, Hand, Trees, Crosshair, LockKeyhole, ContactRound, TriangleAlert, CopyPlus,
  PanelBottomOpen, CheckCheck, ArrowUpRight, BookMarked, ShieldCheck,
  BookOpen, Check, ChevronDown, ChevronRight, Circle, CircleDashed, Dices, Download, Droplet, Eye,
  Folder, FolderPlus, Info, Layers, Lightbulb, Map,
  LocateFixed, MapPin, Minus, MoreHorizontal, MousePointer2, Move, PanelRightClose, PanelRightOpen,
  Pencil, Plus, RotateCcw, Ruler, Search, Settings, Shield, SlidersHorizontal, Sparkles, Swords, Trash2,
  Undo2, Upload, User, Users, X, ChevronsUp, HeartPulse, Zap, Repeat,
} from 'lucide';

const ICONS = Object.freeze({
  'up-level':ChevronsUp, pulse:HeartPulse, bolt:Zap, repeat:Repeat,
  'library': LibraryBig, 'clock': Clock3, 'star': Star, 'book': Book,
  'globe': Globe, 'creation': FolderHeart, 'grid': LayoutGrid, 'list': List,
  'order': ArrowDownWideNarrow, 'history': History, 'pin': Pin, 'panels': PanelsTopLeft,
  'sidebar': PanelLeftOpen, 'import': Import, 'left': ArrowLeft, 'right': ArrowRight,
  'prev': ChevronLeft, 'swap': ChevronsUpDown, 'grip': GripVertical, 'footprints': Footprints,
  'award': Award, 'wand': WandSparkles, 'users-round': UsersRound, 'backpack': Backpack,
  'shield-half': ShieldHalf, 'gem': Gem, 'scroll': ScrollText, 'fork': GitFork,
  'paw': PawPrint, 'orbit': Orbit, 'graduate': GraduationCap,
  'book-plus': BookPlus, 'chevron-up': ChevronUp, 'wrench': Wrench, 'panel-open': PanelLeftClose,
  'menu': Menu, 'more': Ellipsis, 'expand': Maximize2, 'shrink': Minimize2,
  'tag': Tags, 'filter': ListFilter, 'arrow-up': ArrowUp,
  flame:Flame, hourglass:Hourglass, scan:Scan, link:Link2, 'scan-eye':ScanEye, 'circle-check':CircleCheck,
  calculator:Calculator, timer:Timer, telescope:Telescope, hand:Hand, trees:Trees, crosshair:Crosshair,
  lock:LockKeyhole, contact:ContactRound, alert:TriangleAlert, 'copy-plus':CopyPlus, bottom:PanelBottomOpen,
  'check-check':CheckCheck, 'arrow-out':ArrowUpRight, 'book-marked':BookMarked, 'shield-check':ShieldCheck,
  'book-open': BookOpen,
  check: Check,
  'chevron-down': ChevronDown,
  'chevron-right': ChevronRight,
  circle: Circle,
  'circle-dashed': CircleDashed,
  dices: Dices,
  download: Download,
  droplet: Droplet,
  eye: Eye,
  folder: Folder,
  'folder-plus': FolderPlus,
  info: Info,
  layers: Layers,
  lightbulb: Lightbulb,
  'locate-fixed': LocateFixed,
  map: Map,
  'map-pin': MapPin,
  minus: Minus,
  'more-horizontal': MoreHorizontal,
  'mouse-pointer-2': MousePointer2,
  move: Move,
  'panel-right-close': PanelRightClose,
  'panel-right-open': PanelRightOpen,
  pencil: Pencil,
  plus: Plus,
  'rotate-ccw': RotateCcw,
  ruler: Ruler,
  search: Search,
  settings: Settings,
  shield: Shield,
  sparkles: Sparkles,
  swords: Swords,
  sliders: SlidersHorizontal,
  'sliders-horizontal': SlidersHorizontal,
  'trash-2': Trash2,
  'undo-2': Undo2,
  upload: Upload,
  user: User,
  users: Users,
  x: X,
});

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

function iconSize(value) {
  const size = Number(value);
  return Number.isFinite(size) ? Math.max(8, Math.min(96, size)) : 18;
}

function iconAttributes(size) {
  return {
    class: 'ui-icon', width: iconSize(size), height: iconSize(size),
    viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    'stroke-width': 1.75, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    'aria-hidden': 'true', focusable: 'false',
  };
}

function escapeAttribute(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function attributesMarkup(attributes) {
  return Object.entries(attributes).map(([name, value]) => `${name}="${escapeAttribute(value)}"`).join(' ');
}

export function renderUiIcon(name, { size = 18 } = {}) {
  const icon = Object.hasOwn(ICONS, name) ? ICONS[name] : Circle;
  const children = icon.map(([tag, attributes]) => `<${tag} ${attributesMarkup(attributes)}></${tag}>`).join('');
  return `<svg ${attributesMarkup(iconAttributes(size))}>${children}</svg>`;
}

export function createUiIcon(documentNode, name, { size = 18 } = {}) {
  const element = documentNode.createElementNS(SVG_NAMESPACE, 'svg');
  for (const [key, value] of Object.entries(iconAttributes(size))) element.setAttribute(key, String(value));
  const icon = Object.hasOwn(ICONS, name) ? ICONS[name] : Circle;
  for (const [tag, attributes] of icon) {
    const child = documentNode.createElementNS(SVG_NAMESPACE, tag);
    for (const [key, value] of Object.entries(attributes)) child.setAttribute(key, String(value));
    element.append(child);
  }
  return element;
}
