import { tidePack } from './tide-ruleset.js';

// JSON supplied by the archive. No UI component imports this example.
const describe = ({ id, name, description }) => ({ id, name, description,
  icon: 'wave', cardId: id, packId: tidePack.packId });
export const tideUi = {
  layout: {
    tabs: [
      { id: 'overview', label: '航海概览' }, { id: 'checks', label: '潮技', icon: 'wave' },
      { id: 'features', label: '被动' }, { id: 'status', label: '状态' },
    ],
    fields: [
      { id: 'force', path: 'attributes.force', label: '力道' },
      { id: 'agility', path: 'attributes.agility', label: '灵巧' },
      { id: 'sense', path: 'attributes.sense', label: '感知' },
      { id: 'initiative', path: 'initiative.bonus', label: '先攻加值' },
    ],
    aliases: { skills: '潮技', forms: '水形', resources: '潮汐资源', cards: '潮汐手册', passives: '被动', use: '施展' },
    resources: [{ id: 'water', label: '潮能', icon: 'wave', color: '#17889f', editable: true }, { id: 'breath', label: '气息', color: '#647bcc', editable: true }],
    forms: [{ id: 'shore', label: '岸行' }, { id: 'deep', label: '深潜', icon: 'wave' }],
    formPath: 'form',
    skills: tidePack.cards.slice(0, 5).map(describe),
    passives: tidePack.cards.slice(5).map(describe),
  },
  hud: {
    primaryResources: [],
    leftBadges: [{ id: 'initiative', path: 'initiative.bonus', label: '先攻', icon: 'wave' }],
    commandMenus: [
      { id: 'waves', source: 'skills', icon: 'wave', label: '潮技' },
      { id: 'stances', source: 'forms', icon: 'wave', label: '水形' },
      { id: 'traits', source: 'passives', icon: 'wave', label: '被动' },
    ],
    targetModes: ['self'], checkKinds: ['none'],
  },
};

export const tideAssets = {
  files: {
    'assets/tide-ui.json': JSON.stringify(tideUi),
    'assets/wave.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path fill="#42c6df" d="M2 24Q6 5 26 5Q13 15 30 24Q18 31 2 24Z"/></svg>',
  },
  metadata: { ui: 'assets/tide-ui.json', resources: { wave: 'assets/wave.svg' } },
};
