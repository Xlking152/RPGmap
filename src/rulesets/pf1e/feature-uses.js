// A situational bonus belongs to one use of a skill. The sheet exposes
// separate rolls instead of changing the ordinary bonus for every task.
export function registerConditionalSkills({ trait, feat, mod }) {
  const use = (skills, id, label, value, bonusType = value < 0 ? 'penalty' : 'trait') => ({
    skills: skills.split(' '),
    id,
    label,
    value,
    bonusType,
  });
  const bind = (name, hint, ...uses) => trait(name, hint, { uses, mode: 'assisted' });
  const business = 'diplomacy intimidate senseMotive';
  const social = 'bluff ' + business;
  bind('暗语通', '传递和识别暗语 +5。', use('bluff senseMotive', 'secret', '暗语', 5));
  bind('自信心', '影响生命骰高于自己至少 5 的目标时交涉 +4。', use('diplomacy', 'higherHD', '高出 5 HD', 4));
  bind('雇佣兵', '就报酬议价时交涉、威吓和察言观色 +2。', use(business, 'bargain', '报酬议价', 2));
  bind('大众脸', '在人群中隐匿 +4。', use('stealth', 'crowd', '混入人群', 4));
  bind(
    '上头有人',
    '交涉受靠山政府与对象关系影响。',
    use('diplomacy', 'official', '对政府至少冷淡', 2, 'untyped'),
    use('diplomacy', 'enemyAgent', '罪犯或敌国密探', -2)
  );
  bind('魔鬼印记', '面对邪恶亚种异界生物时四项社交技能 +2。', use(social, 'evilOutsider', '邪恶异界生物', 2));
  bind('战法新奇', '穿越威胁范围的特技检定 +2。', use('acrobatics', 'avoid', '穿越威胁范围', 2));
  bind(
    '极具影响力',
    '提出请求时交涉 +3。每日的语言法术增益请另计。',
    use('diplomacy', 'request', '提出请求', 3, 'untyped')
  );
  bind('炼化师', '工艺（炼金）+2。失败后材料损失请核对。', use('craft', 'alchemy', '炼金术', 2));
  bind(
    '酿酒师',
    '酿酒与炼金 +1。面对知道家族泄密的矮人改变态度 −1。',
    use('profession', 'brew', '酿酒', 1),
    use('craft', 'alchemy', '炼金术', 1),
    use('diplomacy', 'dwarfSecret', '家族泄密', -1)
  );
  bind('饱学', '解读不熟悉的语言时语言学 +1。', use('linguistics', 'decipher', '解读文字', 1, 'untyped'));
  bind('完美仆人', '面对有望族等级的生物交涉 +3。', use('diplomacy', 'aristocrat', '面对望族', 3));
  bind('淘金者', '察觉金属、首饰或宝石 +2。', use('perception', 'gems', '金属与宝石', 2));
  bind('好养活', '为生计寻求食物、饮水或庇护时唬骗 +3。', use('bluff', 'subsistence', '食宿', 3));
  bind(
    '乌合之众',
    '与至少三名盟友共同威胁时，虚招和巧手 +2。',
    use('bluff sleightOfHand', 'mob', '四人围攻', 2, 'untyped')
  );
  bind(
    '形式主义',
    '花双倍时间时，指定六种技能 +1。',
    use('acrobatics diplomacy handleAnimal intimidate perform ride', 'formal', '双倍时间', 1, 'untyped')
  );
  bind(
    '猎魔师',
    '辨识恶魔 +3。恶魔造成的影响心灵效果另有意志豁免加值。',
    use('knowledgePlanes', 'demon', '辨识恶魔', 3)
  );
  bind('乐天派', '对敌对或不友好目标交涉 +2。重试机会请核对。', use('diplomacy', 'hostile', '不友好或敌对', 2));
  bind('星之子', '避免迷路的生存检定 +4。', use('survival', 'direction', '辨认方向', 4));
  bind('强化伪装', '使用道具或配饰增强伪装时易容 +2。', use('disguise', 'props', '使用道具', 2));
  bind('悄然脱逃', '脱离束缚后假装仍被束缚时唬骗 +2。', use('bluff', 'fakeBonds', '假装受缚', 2));
  bind('兄弟连', '急救时医疗 +2，援助攻击的额外加值另计。', use('heal', 'firstAid', '急救', 2));
  bind('腹黑者', '同亚种唬骗 +1，突袭轮对其攻击 +1。', use('bluff', 'kin', '同亚种', 1));
  bind('创痕裔', '同亚种的追踪与重击确认 +1。', use('survival', 'kin', '追踪同亚种', 1));
  bind('雷牙之主', '持用双手武器时威吓 +2。', use('intimidate', 'twoHands', '持用双手武器', 2, 'untyped'));
  bind('惊魂炮', '射击后 1 轮内威吓听到枪声的敌人 +2。', use('intimidate', 'gunshot', '对方听见射击', 2));
  bind(
    '预兆使',
    '对熟悉自己或自己声望者交涉、威吓 +2。',
    use('diplomacy intimidate', 'reputation', '对方熟悉自己', 2)
  );
  bind(
    '审判师',
    '知识（位面、宗教）辨识生物能力与弱点 +2。',
    use('knowledgePlanes knowledgeReligion', 'identify', '辨识生物', 2)
  );
  bind(
    '感灵使',
    '避免突袭以及侦测隐形或虚体时察觉 +2。',
    use('perception', 'surprise', '避免突袭', 2),
    use('perception', 'spirit', '隐形或虚体', 2)
  );
  bind('秘密卷册', '启动不能正常使用的卷轴 +1，阅读魔法另计。', use('useMagicDevice', 'scroll', '卷轴', 1));
  trait('石像', '易容成为本职技能。扮作选定石材的雕像时 +2 种族。', {
    skill: { matches: ['易容'], trained: ['易容'], amount: 0 },
    uses: [use('disguise', 'statue', '伪装雕像', 2, 'racial')],
  });

  trait('忧虑', '交涉 −2，语速音量限制请另计。', {
    modifiers: [mod('checks.skill.diplomacy', -2, 'penalty')],
    mode: 'assisted',
  });
  bind('盛气凌人', '改变态度时，交涉与威吓 −5。', use('diplomacy intimidate', 'attitude', '改变态度', -5));
  bind('愧于诈骗', '对冷漠或更友好的角色唬骗 −4。', use('bluff', 'neutral', '至少冷漠', -4));
  bind('名声狼藉', '和守法公民交涉 −4，同伴和例外请核对。', use('diplomacy', 'lawful', '守法公民', -4));
  bind(
    '骄傲',
    '面对威胁、指责或挑战自己且尚未道歉的人时交涉与察言观色 −2。',
    use('diplomacy senseMotive', 'accused', '尚未道歉', -2)
  );
  bind(
    '小团体',
    '对阵营或信仰不同者交涉与察言观色 −2。',
    use('diplomacy senseMotive', 'outsider', '阵营或宗教不同', -2)
  );
  bind('感情用事', '避免突袭的察觉 −2。避免陷阱和危险的反射见条件。', use('perception', 'surprise', '避免突袭', -2));
  bind(
    '受污受辱',
    '改变态度或收集消息时交涉 −3。',
    use('diplomacy', 'attitude', '改变态度', -3),
    use('diplomacy', 'gather', '收集信息', -3)
  );
  bind(
    '排外',
    '对其他种族或不同文化者交涉与察言观色 −2。',
    use('diplomacy senseMotive', 'foreign', '异族或异文化', -2)
  );
  const recovery = { mode: 'assisted', select: 'recovery', options: ['保持清醒', '昏迷'] };
  feat('顽强', '负生命时自动稳定。可选择保持清醒并按瘫痪限制行动，剧烈行动损失由 GM 核对。', recovery);
  trait('不屈魂', '负生命保持清醒时仅能取用、装填或使用火器，动作请核对。已有顽强时可改用感知确定死亡阈值。', {
    ...recovery,
    options: ['保持清醒', '昏迷', '感知阈值'],
  });
  trait('难以杀死', '负生命的稳定检定仅计一半减值。阵营先决条件请核对。', { mode: 'assisted' });
  trait('法化命', '受法术作用时自动稳定并对抗死亡效果的豁免 +2。', { save: { tags: ['魔法中死亡'], amount: 2 } });
  trait('救死师', '获得标准动作「救死师」，触碰濒死生物使其稳定。');
}
