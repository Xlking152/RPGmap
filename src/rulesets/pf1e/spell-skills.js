// Each path below is a reusable check, not a character's private row ID.
// Situational bonuses produce an additional roll on the skill sheet.
export function addSkillSpells({ timed, change, group }) {
  const skill = (id, n, type = 'untyped') => change('checks.skill.' + id, n, type);
  const grant = (id, range, rate, mods, note, extra) => timed(id, range, { perRound: rate }, mods, note, extra);
  const talent = (name, n) => skill(name, n, 'competence');
  const personal = (key, rate, list, note) => grant(key, 0, rate, list, note);
  const option = (id, name, modifiers) => ({ id, name, rule: { modifiers } });

  grant(
    'jump',
    1.5,
    10,
    [
      skill(
        'acrobatics.jump',
        {
          tiers: [
            [1, 10],
            [5, 20],
            [9, 30],
          ],
        },
        'enhancement'
      ),
    ],
    '在特技中使用跳跃检定。按施法者等级 1／5／9 分档，其他用途不增加。'
  );
  personal('glibness', 100, [skill('bluff.lie', 20)], '仅在使人相信谎言时使用。识破谎言的魔法对抗另计。');
  personal('innocence', 10, [talent('bluff.innocence', 10)], '仅在说服对方自己无辜时选择证明清白。');
  personal('disguise-self', 100, [skill('disguise.form', 10)], '用于改变外形的易容检定。幻觉互动与识破由 GM 裁定。');
  personal(
    'find-traps',
    10,
    [skill('perception.traps', { base: 0, divisor: 2, max: 10 }, 'insight')],
    '施法者等级的一半，最高 +10。进入 10 尺范围时可使用发现陷阱检定。'
  );
  personal(
    'heightened-awareness',
    100,
    [talent('perception', 2)],
    '察觉与已受训知识 +2。选择提前解除换取先攻 +4 时请由 GM 核实。'
  );
  grant('keen-senses', 1.5, 10, [talent('perception', 2)], '获得昏暗视觉，原本已有时请核对额外视距。');
  personal(
    'perceive-cues',
    100,
    [talent('perception', 5), talent('senseMotive', 5)],
    '识别线索时使用角色卡对应检定。'
  );
  personal(
    'aspect-of-the-falcon',
    10,
    [talent('perception', 3), change('combat.rangedAttack', 1, 'competence')],
    '登记的弓、弩按 19–20／×3。提高威胁范围的效果取优，不叠加。'
  );
  personal(
    'bloodhound',
    600,
    [talent('perception.scent', 8), talent('survival.scent', 4)],
    '气味相关豁免 −4。嗅觉定位目标请核对。'
  );
  personal('chameleon-stride', 10, [skill('stealth', 4)], '对 5 尺外敌人的隐蔽另按距离判定。');
  personal('deadeyes-lore', 600, [skill('survival', 4, 'sacred')], '穿越荒野与追踪的移动速度请核对。');
  personal(
    'blend',
    100,
    [skill('stealth.slow', 4, 'circumstance')],
    '仅半速以内移动时使用。攻击等提前结束条件请核对。'
  );
  grant('muffle-sound', 'close', 10, [skill('stealth', 4)], '选择盟友。语言成分的失败率与聆听检定请核对。', group);
  grant(
    'hidden-speech',
    'close',
    100,
    [talent('bluff.secret', 10)],
    '包含自己，传达暗语时使用。旁人解读暗语的减值另计。',
    { ...group, targetBase: 1 }
  );
  grant(
    'adoration',
    'close',
    10,
    [skill('diplomacy.attitude', 2, 'morale')],
    '影响生物态度时选择改变态度。演武检定另计。'
  );
  personal(
    'aspect-of-the-nightingale',
    10,
    [talent('perform.song', 2), talent('diplomacy', 2)],
    '歌唱与交涉获得加值。魅惑豁免重掷请核对次数。'
  );
  grant('whispering-lore', 0, 100, [], '根据环境选定知识分支。地形变化时请切换。', {
    effectOptions: [
      ['Nature', '荒野 · 自然'],
      ['Dungeons', '地下 · 地城'],
      ['Local', '城镇 · 地方'],
      ['Planes', '异位面 · 位面'],
    ].map(([field, title]) => option(field, title, [skill('knowledge' + field, 4, 'insight')])),
  });
  personal(
    'urban-grace',
    10,
    [skill('acrobatics.city', 4, 'circumstance'), skill('climb.city', 4, 'circumstance')],
    '城市崎岖地面和人造表面分别使用对应检定。助跑与困难地形请核对。'
  );
  personal(
    'identify',
    3,
    [skill('spellcraft.identify', 10, 'enhancement')],
    '限鉴定魔法物品。锥形区域、灵光和神器请核对。'
  );
  grant('spider-climb', 1.5, 100, [skill('climb', 8, 'racial')], '攀爬速度 20 尺。表面材质与免检定条件请核对。');
  grant('touch-of-the-sea', 1.5, 10, [skill('swim', 8, 'racial')], '游泳速度 30 尺，可取 10。呼吸与直线奔跑请核对。');
  personal('overland-flight', 600, [skill('fly', { base: 0, divisor: 2 })], '允许飞行。负重、旅程和高度请核对。');
  grant(
    'lullaby',
    'medium',
    1,
    [skill('perception', -5, 'penalty')],
    '睡眠效果豁免 −2。按专注结束时挂状态，提前中断时请移除。',
    {
      boost: false,
      mode: 'circle',
      size: 3,
      save: 'will',
      requires: 'living',
    }
  );
}
