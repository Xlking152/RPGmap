// The reference book often prints only the fields changed by a variant.
// These are reviewed base -> variant links, never executable text from a book.
const families = [
  ['aggressive-thundercloud', 'aggressive-thundercloud-greater'],
  ['air-walk', 'air-walk-communal'],
  ['alarm', 'invisibility-alarm'],
  ['ancestral-regression', 'first-world-revisions'],
  ['animal-aspect', 'animal-aspect-greater'],
  ['animate-dead', 'animate-dead-lesser'],
  ['ant-haul', 'ant-haul-communal'],
  ['apport-object', 'apport-animal'],
  ['arcane-sight', 'arcane-sight-greater'],
  ['astral-projection', 'astral-projection-lesser'],
  ['atavism', 'atavism-mass'],
  ['audiovisual-hallucination', 'complex-hallucination scripted-hallucination triggered-hallucination'],
  ['auditory-hallucination', 'audiovisual-hallucination permanent-hallucination'],
  ['bears-endurance', 'bears-endurance-mass'],
  ['beast-shape-i', 'beast-shape-ii'],
  ['beast-shape-ii', 'share-shape beast-shape-iii'],
  ['beast-shape-iii', 'beast-shape-iv'],
  ['beast-shape-iv', 'magical-beast-shape'],
  ['bestow-planar-infusion-i', 'bestow-planar-infusion-ii bestow-planar-infusion-iii'],
  ['binding-earth', 'binding-earth-mass'],
  ['bladed-dash', 'bladed-dash-greater'],
  ['bleed-for-your-master', 'die-for-your-master'],
  ['bless', 'blessing-of-the-watch'],
  ['blessing-of-luck-and-resolve', 'blessing-of-luck-and-resolve-mass'],
  ['bulls-strength', 'bulls-strength-mass'],
  ['cacophonous-call', 'cacophonous-call-mass'],
  ['call-lightning', 'call-lightning-storm'],
  ['callback', 'callback-greater'],
  ['castigate', 'castigate-mass'],
  ['cats-grace', 'cats-grace-mass'],
  ['chameleon-stride', 'chameleon-stride-greater'],
  ['charm-monster', 'charm-monster-mass'],
  ['charm-person', 'charm-animal charm-monster charm-person-mass'],
  ['command', 'command-greater'],
  ['commune-with-nature', 'signs-of-the-land'],
  ['control-weather', 'wandering-weather'],
  ['create-demiplane', 'create-demiplane-greater'],
  ['create-demiplane-lesser', 'create-demiplane'],
  ['create-mindscape', 'create-mindscape-greater'],
  ['create-pit', 'hungry-pit spiked-pit'],
  ['create-undead', 'create-greater-undead'],
  ['cure-light-wounds', 'cure-critical-wounds cure-moderate-wounds cure-serious-wounds'],
  ['cure-light-wounds-mass', 'cure-critical-wounds-mass cure-moderate-wounds-mass cure-serious-wounds-mass'],
  ['dance-of-a-hundred-cuts', 'dance-of-a-thousand-cuts'],
  ['darkness', 'deeper-darkness'],
  ['darkvision', 'darkvision-communal darkvision-greater'],
  ['daylight', 'brightest-light'],
  ['daze', 'daze-monster'],
  ['death-knell', 'death-candle'],
  ['debilitating-pain', 'debilitating-pain-mass'],
  ['delay-poison', 'delay-poison-communal'],
  ['demanding-message', 'demanding-message-mass'],
  ['detect-evil', 'detect-chaos detect-good detect-law'],
  ['detect-thoughts', 'domination-link'],
  ['dimension-door', 'damnation-stride'],
  ['discharge', 'discharge-greater'],
  ['dispel-evil', 'dispel-chaos dispel-good dispel-law'],
  ['dispel-magic', 'dispel-magic-greater'],
  ['divination', 'prognostication true-prognostication'],
  ['dominate-person', 'dominate-monster'],
  ['dream-travel', 'dream-voyage'],
  ['eagles-splendor', 'eagles-splendor-mass'],
  ['ego-whip-i', 'ego-whip-ii ego-whip-iii ego-whip-iv ego-whip-v'],
  ['eldritch-conduit', 'eldritch-conduit-greater'],
  ['elemental-body-i', 'elemental-body-ii'],
  ['elemental-body-ii', 'elemental-body-iii'],
  ['elemental-body-iii', 'elemental-body-iv'],
  ['endure-elements', 'endure-elements-communal'],
  ['energy-siege-shot', 'energy-siege-shot-greater'],
  ['enervation', 'energy-drain'],
  ['enlarge-person', 'enlarge-person-mass'],
  ['entangle', 'thirsting-entanglement sickening-entanglement thorny-entanglement'],
  ['entice-fey-lesser', 'entice-fey entice-fey-greater'],
  ['ethereal-jaunt', 'etherealness'],
  ['evolution-surge-lesser', 'evolution-surge evolution-surge-greater'],
  ['false-life', 'false-life-greater'],
  ['false-resurrection', 'false-resurrection-greater'],
  ['feather-step', 'feather-step-mass'],
  ['fester', 'fester-mass'],
  ['fey-form-i', 'fey-form-ii'],
  ['fey-form-ii', 'fey-form-iii'],
  ['fey-form-iii', 'fey-form-iv'],
  ['fireball', 'delayed-blast-fireball'],
  ['flaming-sphere', 'flaming-sphere-greater'],
  ['forbid-action', 'forbid-action-greater'],
  ['form-of-the-dragon-i', 'form-of-the-dragon-ii'],
  ['form-of-the-dragon-ii', 'form-of-the-dragon-iii'],
  ['foxs-cunning', 'foxs-cunning-mass'],
  ['gaseous-form', 'scorching-ash-form cloud-shape miasmatic-form'],
  ['geas-lesser', 'geas-quest'],
  ['ghostbane-dirge', 'ghostbane-dirge-mass'],
  ['giant-form-i', 'giant-form-ii'],
  ['globe-of-invulnerability-lesser', 'globe-of-invulnerability'],
  ['glyph-of-warding', 'hex-glyph glyph-of-warding-greater'],
  ['hallucinatory-terrain', 'mirage-arcana'],
  ['heal', 'heal-mass'],
  ['heroism', 'heroism-greater'],
  ['hex-glyph', 'hex-glyph-greater'],
  ['hide-from-undead', 'hide-from-undead-greater'],
  ['hold-person', 'hold-animal hold-monster hold-monster-mass hold-person-mass'],
  ['holy-ice', 'unholy-ice'],
  ['holy-ice-weapon', 'unholy-ice-weapon'],
  ['hostile-juxtaposition', 'hostile-juxtaposition-greater'],
  ['icy-prison', 'icy-prison-mass'],
  ['id-insinuation-i', 'id-insinuation-ii'],
  ['id-insinuation-ii', 'id-insinuation-iii id-insinuation-iv'],
  ['illusion-of-treachery', 'illusion-of-treachery-greater'],
  ['imbue-with-spell-ability', 'imbue-with-elemental-might'],
  ['infernal-healing', 'infernal-healing-greater'],
  ['inflict-light-wounds', 'inflict-critical-wounds inflict-moderate-wounds inflict-serious-wounds'],
  [
    'inflict-light-wounds-mass',
    'inflict-critical-wounds-mass inflict-moderate-wounds-mass inflict-serious-wounds-mass',
  ],
  ['inflict-pain', 'inflict-pain-mass'],
  ['insect-spies', 'seed-spies insect-spies-greater'],
  ['intellect-fortress-i', 'intellect-fortress-ii'],
  ['intellect-fortress-ii', 'intellect-fortress-iii'],
  ['interposing-hand', 'clenched-fist crushing-hand forceful-hand grasping-hand'],
  ['interrogation', 'interrogation-greater'],
  ['inveigle-person', 'inveigle-monster'],
  ['invigorate', 'invigorate-mass'],
  ['invisibility', 'invisibility-sphere invisibility-greater invisibility-mass'],
  ['languid-venom', 'contingent-venom'],
  ['legend-lore', 'vision'],
  ['life-conduit', 'life-conduit-greater'],
  ['lighten-object', 'lighten-object-mass'],
  ['locate-object', 'locate-creature'],
  ['longstrider', 'longstrider-greater'],
  [
    'magic-circle-against-evil',
    'magic-circle-against-chaos magic-circle-against-good magic-circle-against-law thaumaturgic-circle',
  ],
  ['magic-fang', 'magic-fang-greater'],
  ['magic-jar', 'parasitic-soul possess-object'],
  ['magic-stone', 'magic-boulder'],
  ['major-creation', 'major-phantom-object'],
  ['mask-dweomer', 'mask-dweomer-communal'],
  ['mending', 'make-whole'],
  ['mental-barrier-i', 'mental-barrier-ii mental-barrier-iii'],
  ['mental-barrier-iii', 'mental-barrier-iv mental-barrier-v'],
  ['message', 'demanding-message'],
  ['mind-blank', 'mind-blank-communal'],
  ['mind-swap', 'mind-swap-major'],
  ['mind-thrust-i', 'mind-thrust-ii mind-thrust-iii mind-thrust-iv'],
  ['mind-thrust-iv', 'mind-thrust-v mind-thrust-vi'],
  ['minor-creation', 'major-creation'],
  ['minor-image', 'display-aversion'],
  ['monstrous-physique-i', 'monstrous-physique-ii'],
  ['monstrous-physique-ii', 'monstrous-physique-iii'],
  ['monstrous-physique-iii', 'monstrous-physique-iv'],
  ['named-bullet', 'named-bullet-greater'],
  ['nondetection', 'nondetection-communal'],
  ['object-possession', 'object-possession-greater'],
  ['object-possession-lesser', 'object-possession'],
  ['oneiric-horror', 'oneiric-horror-greater'],
  ['ooze-form-i', 'ooze-form-ii'],
  ['ooze-form-ii', 'ooze-form-iii'],
  ['owls-wisdom', 'owls-wisdom-mass'],
  ['pain-strike', 'pain-strike-mass'],
  ['path-of-glory', 'path-of-glory-greater'],
  ['phantasmal-killer', 'weird'],
  ['phantom-steed', 'phantom-steed-communal'],
  ['planar-ally-lesser', 'planar-ally planar-ally-greater'],
  ['planar-binding-lesser', 'planar-binding planar-binding-greater'],
  ['plant-shape-i', 'plant-shape-ii'],
  ['plant-shape-ii', 'plant-shape-iii'],
  ['polymorph', 'polymorph-greater'],
  ['positive-pulse', 'positive-pulse-greater'],
  ['project-image', 'familiar-double'],
  ['protection-from-arrows', 'protection-from-arrows-communal'],
  ['protection-from-chaos', 'protection-from-chaos-communal'],
  ['protection-from-energy', 'protection-from-energy-communal'],
  [
    'protection-from-evil',
    'protection-from-chaos protection-from-good protection-from-law protection-from-evil-communal',
  ],
  ['protection-from-good', 'protection-from-good-communal'],
  ['protection-from-law', 'protection-from-law-communal'],
  ['prying-eyes', 'prying-eyes-greater'],
  ['psychic-crush-i', 'psychic-crush-ii psychic-crush-iii psychic-crush-iv'],
  ['psychic-crush-iv', 'psychic-crush-v'],
  ['raise-dead', 'resurrection true-resurrection'],
  ['ray-of-exhaustion', 'ray-of-sickening'],
  ['reduce-person', 'reduce-person-mass'],
  ['reinforce-armaments', 'reinforce-armaments-communal'],
  ['rejuvenate-eidolon-lesser', 'rejuvenate-eidolon rejuvenate-eidolon-greater'],
  ['remove-radioactivity', 'greater-remove-radioactivity'],
  ['rend-body-i', 'rend-body-ii'],
  ['rend-body-ii', 'rend-body-iii'],
  ['rend-body-iii', 'rend-body-iv'],
  ['resist-energy', 'resist-energy-communal'],
  ['restoration-lesser', 'restoration-greater'],
  ['returning-weapon', 'returning-weapon-communal'],
  ['sea-steed', 'sea-stallion'],
  ['sealed-life', 'sealed-life-greater'],
  ['seeds-of-influence', 'seeds-of-influence-greater'],
  ['sending', 'demand'],
  ['sepia-snake-sigil', 'lissalan-snake-sigil'],
  ['shadow-conjuration', 'shades shadow-conjuration-greater'],
  ['shadow-evocation', 'shadow-evocation-greater'],
  ['shapechangers-gift', 'shapechangers-gift-greater'],
  ['share-language', 'share-language-communal'],
  ['shield-of-fortification', 'shield-of-fortification-greater'],
  ['siege-of-trees', 'siege-of-trees-greater'],
  ['silent-image', 'major-image minor-image permanent-image persistent-image programmed-image'],
  ['simulacrum', 'simulacrum-lesser'],
  ['sleep', 'deep-slumber'],
  ['spell-absorption', 'spell-absorption-greater'],
  ['spell-immunity', 'spell-immunity-greater spell-immunity-communal'],
  ['spell-immunity-greater', 'spell-immunity-greater-communal'],
  ['spellcrash-lesser', 'spellcrash spellcrash-greater'],
  ['spider-climb', 'spider-climb-communal'],
  ['steal-years', 'steal-years-greater'],
  ['stoneskin', 'stoneskin-communal'],
  ['stunning-barrier', 'stunning-barrier-greater'],
  ['suffocation', 'suffocation-mass'],
  ['suggestion', 'triggered-suggestion suggestion-mass'],
  [
    'summon-monster-i',
    'summon-monster-ii summon-monster-iii summon-monster-iv summon-monster-v summon-monster-vi summon-monster-vii summon-monster-viii summon-monster-ix',
  ],
  [
    'summon-natures-ally-i',
    'summon-natures-ally-ii summon-natures-ally-iii summon-natures-ally-iv summon-natures-ally-v summon-natures-ally-vi summon-natures-ally-vii summon-natures-ally-viii summon-natures-ally-ix',
  ],
  ['summon-swarm', 'rain-of-frogs'],
  [
    'symbol-of-death',
    'symbol-of-laughter symbol-of-insanity symbol-of-persuasion symbol-of-healing symbol-of-mirroring symbol-of-slowing',
  ],
  ['synesthesia', 'synesthesia-mass'],
  ['tailwind', 'tail-current'],
  ['teleport', 'teleport-object teleport-greater treacherous-teleport'],
  ['thought-shield-i', 'thought-shield-ii thought-shield-iii'],
  ['thought-shield-iii', 'thought-shield-iv'],
  ['thought-shield-iv', 'thought-shield-v'],
  ['thought-worm-i', 'thought-worm-ii'],
  ['thought-worm-ii', 'thought-worm-iii'],
  ['thought-worm-iii', 'thought-worm-iv'],
  ['tongues', 'tongues-communal'],
  ['tower-of-iron-will-i', 'tower-of-iron-will-ii tower-of-iron-will-iii tower-of-iron-will-iv tower-of-iron-will-v'],
  ['undead-anatomy-i', 'undead-anatomy-ii'],
  ['undead-anatomy-ii', 'undead-anatomy-iii'],
  ['undead-anatomy-iii', 'undead-anatomy-iv'],
  ['unhallowed-blows', 'unhallowed-blows-greater'],
  ['vermin-shape-i', 'vermin-shape-ii'],
  ['violent-misfire', 'violent-misfire-mass'],
  ['water-walk', 'water-walk-communal'],
  ['whip-of-spiders', 'whip-of-ants whip-of-centipedes'],
  ['wrath', 'shared-wrath'],
];
const canonical = (s) =>
  (s || '')
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
const inherited = new Map(families.flatMap(([base, keys]) => keys.split(' ').map((key) => [key, base])));
const spatial = ['targetText', 'areaText', 'effectText'];
const standard = ['castingTime', 'components', 'rangeText', 'duration', 'saveText', 'spellResistance'];

export function inheritSpellFields(items) {
  const byName = new Map(items.map((s) => [canonical(s.englishName), s]));
  const done = new Set();
  function fill(key) {
    const item = byName.get(key);
    if (!item || done.has(key)) return item;
    done.add(key);
    const base = fill(inherited.get(key));
    if (!base || item === base) return item;
    const keys = [...standard];
    if (!spatial.some((f) => item[f])) keys.push(...spatial);
    const missing = keys.filter((k) => !item[k] && base[k]);
    for (const k of missing) item[k] = base[k];
    if (missing.length) item.inheritedFields = { from: base.id, fields: missing };
    if (item.school === '参照原术') item.school = base.school;
    return item;
  }
  for (const key of byName.keys()) fill(key);
}

const chinese = { V: '语言', S: '姿势', M: '材料', F: '器材', DF: '法器', T: '思维', E: '情绪' };
export function spellComponents(text) {
  if (!text) return {};
  const raw = text
    .normalize('NFKC')
    .replace(/(\d+)枚金币/g, '$1gp')
    .replace(/材料,\s*法器\s*\(([^()]+)\)/g, '材料 ($1),法器')
    .replace(/言语|言語/g, '语言')
    .replace(/动作成分|手势/g, '姿势')
    .replace(/\b(DF|V|S|M|F|T|E)\b/g, (_, key) => chinese[key]);
  const plain = raw.replace(/\([^()]*\)/g, '').replace(/\([^()]*\)/g, '');
  const names = ['语言', '姿势', '材料', '器材', '法器', '神术器材', '思维', '情绪'].filter((c) => plain.includes(c));
  const result = names.length ? { components: names.join('、') } : {};
  const gp = (text) => {
    const numbers = [
      ...text.replace(/(\d),(?=\d{3}(?:\D|$))/g, '$1').matchAll(/(\d+(?:\.\d+)?)\s*(gp|sp|cp|pp|金币|银币|铜币)/gi),
    ];
    if (
      numbers.length !== 1 ||
      /至少|每|(?:CL|HD)\b|\/级|\/等级|另需|或|价格|价值不低于|相当于|见|依据|取决/.test(text)
    )
      return 'variable';
    const n =
      Number(numbers[0][1]) *
      ({ sp: 0.1, cp: 0.01, pp: 10, 银币: 0.1, 铜币: 0.01 }[numbers[0][2].toLowerCase()] || 1);
    return n > 0 && n <= 1e9 ? n : 'variable';
  };
  for (const [term, key] of [
    ['材料', 'materialGp'],
    ['器材', 'focusGp'],
  ]) {
    if (!names.includes(term)) continue;
    const tail = raw.slice(raw.indexOf(term) + 2).split(/(?:,|、)\s*(?:语言|姿势|材料|器材|法器)/)[0];
    if (term === '材料' && /^\s*\/\s*(?:法器|神术器材)/.test(tail)) result.materialOrDivine = true;
    if (/\d\s*(?:[gcsp]p|[金银铜]币)|价格|价值|见(?:下|后|本|文)|费用|供品/i.test(tail)) result[key] = gp(tail);
  }
  return result;
}
