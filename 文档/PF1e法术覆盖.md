# PF1e 法术覆盖表

当前合集含 1749 个法术。其中 39 个自动结算，943 个提供部分辅助，767 个需手动裁定。共使用 50 枚图标。

按卡片实际作用划分，389 个含数值或状态效果，593 个只辅助检定、范围、计时等步骤，767 个仅登记施法，自动效果待做。每个法术只计一次。有可用的效果仍可能需要 GM 判断目标资格或补充其他结果。

在「添加规则卡 → 卡片模板 → 法术」的结算方式中选择「数值或状态」，或用 MCP 的 `preview_rule_card` 按 `action=catalog, kind=spell, preset=effect` 查询。未内置的效果可导入[自定义技能卡](PF1e规则卡与战斗结算.md)。

先从合集把法术赋予角色，再选中施法棋子。预览模板和目标后确认施法。主持人可用 MCP 的 `cast_spell` 预览、释放和撤销。请勿为同一次施法再次手工扣费。

自动结算按施法来源计算环位、豁免与数值。辅助结算只处理已登记的部分，其余按表中说明裁定。手动法术登记目标、消耗与战报，生命和状态由主持人处理。

法术抗力按目标各检定一次。能量抗力按对应伤害段抵消。无害法术的自愿放弃抗力、特殊生物、材料与有条件的例外请由主持人核实。

合集和 MCP 的 `search_compendium` 均可按职业、环位、学派和结算类型筛选。本表只列随程序分发的法术。另行导入受支持的个人规则书后，通过校验的补充法术也可使用预设。普通外部包不能改写规则。

| 法术 | 施法 ID | 卡片作用 | 结算 | 主持人需处理的部分 |
| --- | --- | --- | --- | --- |
| 酸液飞溅（0环） | pf1e-acid-splash | 数值或状态 | 自动 | — |
| 冻结射线（0环） | pf1e-ray-of-frost | 数值或状态 | 自动 | — |
| 眩晕术（0环） | pf1e-daze | 数值或状态 | 辅助 | 请确认目标种类、生命骰与重复生效限制。 |
| 魔法飞弹（1环） | pf1e-magic-missile | 数值或状态 | 辅助 | 按选中顺序分配飞弹，护盾术会阻挡。完全掩蔽或隐蔽请核对。 |
| 燃烧之手（1环） | pf1e-burning-hands | 数值或状态 | 自动 | — |
| 油腻术（1环） | pf1e-grease | 数值或状态 | 辅助 | 地图施法铺设 3 米见方的油面，每级持续 10 轮。首次反射失败倒地，后续移入检定和物品脱手由 GM 处理。 |
| 法师护甲（1环） | pf1e-mage-armor | 数值或状态 | 自动 | — |
| 护盾术（1环） | pf1e-shield | 数值或状态 | 自动 | — |
| 侦测魔法 | chm-spell-侦测魔法 | 自动效果待做 | GM 裁定 | 由 GM 按专注轮数、遮挡物和灵光强度揭示结果。 |
| 光亮术 | chm-spell-光亮术 | 检定、范围或计时 | 辅助 | 记录发光状态。物品附着、实际照明和光暗抵消由 GM 处理。 |
| 稳定伤势 | chm-spell-稳定伤势 | 数值或状态 | 辅助 | 使濒死目标稳定，生命变化后重新判定。 |
| 治疗轻伤 | chm-spell-治疗轻伤 | 数值或状态 | 辅助 | 治疗活物，对登记的不死生物转为接触攻击和意志减半。特殊亲和请核对。 |
| 祝福术 | chm-spell-祝福术 | 数值或状态 | 自动 | — |
| 防护邪恶 | chm-spell-防护邪恶 | 数值或状态 | 辅助 | 请核对阵营与精神控制、召唤生物的限制。 |
| 灼热射线 | chm-spell-灼热射线 | 数值或状态 | 辅助 | 每道射线单独检定远程接触攻击，同一目标只检查一次法术抗力。 |
| 隐形术 | chm-spell-隐形术 | 数值或状态 | 辅助 | 攻击导致隐形提前结束时请移除状态。 |
| 镜影术 | chm-spell-镜影术 | 数值或状态 | 辅助 | 自动生成至多 8 个镜像。单体攻击命中或差 5 点以内时检定，特殊视觉由 GM 核对。 |
| 蛛网术 | chm-spell-蛛网术 | 数值或状态 | 辅助 | 首次反射失败附加纠缠。后续脱困、移动和燃烧由 GM 处理。 |
| 树肤术 | chm-spell-树肤术 | 数值或状态 | 自动 | — |
| 火球术 | chm-spell-火球术 | 数值或状态 | 自动 | — |
| 闪电束 | chm-spell-闪电束 | 数值或状态 | 自动 | — |
| 加速术 | chm-spell-加速术 | 数值或状态 | 自动 | — |
| 飞行术 | chm-spell-飞行术 | 数值或状态 | 辅助 | 允许飞行，按护甲和负重确定平飞速度并修正飞行检定。高度、爬升、俯冲和下降由 GM 处理。 |
| 解除魔法 | chm-spell-解除魔法 | 自动效果待做 | GM 裁定 | 请由 GM 逐项核对解除检定、目标效果与施法者等级。 |
| 任意门 | chm-spell-任意门 | 自动效果待做 | GM 裁定 | 请由 GM 核对终点和同行者，再移动棋子并裁定落点异常。 |
| 高等隐形术 | chm-spell-高等隐形术 | 数值或状态 | 辅助 | 攻击不会解除此隐形状态。 |
| 石肤术 | chm-spell-石肤术 | 数值或状态 | 辅助 | 自动跟踪 DR 10/精金及剩余额度。材料与未标记的武器材质由 GM 核对。 |
| 传送术 | chm-spell-传送术 | 自动效果待做 | GM 裁定 | 请由 GM 核对目的地熟悉度并裁定偏移、同行者与跨图移动。 |
| 寒冰锥 | chm-spell-寒冰锥 | 数值或状态 | 自动 | — |
| 解离术 | chm-spell-解离术 | 数值或状态 | 辅助 | 远程接触命中后进行强韧豁免。物体和化灰后果由 GM 裁定。 |
| 高等传送术 | chm-spell-高等传送术 | 自动效果待做 | GM 裁定 | 请由 GM 确认目的地描述、同行者与跨图移动。 |
| 虹光喷射 | chm-spell-虹光喷射 | 数值或状态 | 辅助 | 逐个目标掷 d8，结算目盲、各色伤害和豁免。毒素后续、异界落点与疯狂行为请 GM 核对。 |
| 阳炎爆 | chm-spell-阳炎爆 | 数值或状态 | 辅助 | 按类型与亚种区分不死生物、胶质、真菌与阳光易伤，摧毁及驱散黑暗由 GM 裁定。 |
| 心灵屏障 | chm-spell-心灵屏障 | 数值或状态 | 辅助 | 影响心灵豁免自动获得 +8 抗力加值。预言系探知阻断由 GM 核对。 |
| 真言术：死 | chm-spell-真言术-死 | 数值或状态 | 辅助 | 自动核对活物、当前生命与死亡免疫。防死结界下按强韧豁免，死亡记录为可移除状态。 |
| 凝胶之血 | pf1e-spell-adhesive-blood | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 黏性唾液 | pf1e-spell-adhesive-spittle | 检定、范围或计时 | 辅助 | 按反射豁免部分生效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 可调易容术 | pf1e-spell-adjustable-disguise | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 可调变身术 | pf1e-spell-adjustable-polymorph | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 雷云侵袭 | pf1e-spell-aggressive-thundercloud | 数值或状态 | 辅助 | 每轮选择球体碰到的生物，路径与障碍物请核对。 |
| 高等雷云侵袭 | pf1e-spell-aggressive-thundercloud-greater | 数值或状态 | 辅助 | 每轮选择球体碰到的生物，路径与障碍物请核对。第一个受伤者另作强韧，失败震慑 1 轮。 |
| 气泉喷升 | pf1e-spell-air-geyser | 数值或状态 | 辅助 | 仅计算气流冲击，请核对体型以及碰撞、飞行、坠落。 |
| 踏风而行 | pf1e-spell-air-step | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 共用阵营武器 | pf1e-spell-align-weapon-communal | 数值或状态 | 辅助 | 先选择持有者，再选择武器。单件武器按全部时长，分给多件时请核对时长。 |
| 乐器变音 | pf1e-spell-alter-musical-instrument | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 足底生根 | pf1e-spell-anchored-step | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 短期动物训练 | pf1e-spell-animal-purpose-training | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 无名路人 | pf1e-spell-anonymous-interaction | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录至手动解除。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 反虚体护罩 | pf1e-spell-anti-incorporeal-shell | 检定、范围或计时 | 辅助 | 辅助定位初始范围。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 阵营视域 | pf1e-spell-aura-sight | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 音爆哀鸣 | pf1e-spell-banshee-blast | 数值或状态 | 辅助 | 反射失败才进行抗恐惧意志豁免，逃离路线请核对。 |
| 坟冢黑雾 | pf1e-spell-barrow-haze | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 兽言术 | pf1e-spell-beastspeak | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 授予灵氲 | pf1e-spell-bestow-auras | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 剑刃鞭笞 | pf1e-spell-blade-lash | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 闪耀虹光 | pf1e-spell-blazing-rainbow | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 祝福之拳 | pf1e-spell-blessed-fist | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 腐尸爆弹 | pf1e-spell-bloatbomb | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 硬化血甲 | pf1e-spell-blood-armor | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 血之哨卫 | pf1e-spell-blood-sentinel | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 飘渺步伐 | pf1e-spell-blurred-movement | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 活体电容 | pf1e-spell-body-capacitance | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 弹丸结界 | pf1e-spell-bullet-ward | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 上浮术 | pf1e-spell-buoyancy | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 高等变色龙诡步 | pf1e-spell-chameleon-stride-greater | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 攀行豆茎 | pf1e-spell-climbing-beanstalk | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 宠伴生命链接 | pf1e-spell-companion-life-link | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 行动触发术 | pf1e-spell-contingent-action | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 卷轴触发术 | pf1e-spell-contingent-scroll | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 蠕行冰川 | pf1e-spell-creeping-ice | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 深红罪状 | pf1e-spell-crimson-confession | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 燃眠诅咒 | pf1e-spell-curse-of-burning-sleep | 检定、范围或计时 | 辅助 | 按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 次元弹跃 | pf1e-spell-dimensional-bounce | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 构装体残废术 | pf1e-spell-disable-construct | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间，非自愿目标需先接触命中。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 辨知亲族 | pf1e-spell-discern-next-of-kin | 检定、范围或计时 | 辅助 | 按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 武器伪装术 | pf1e-spell-disguise-weapon | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 迫退附魔 | pf1e-spell-enchantment-foil | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 洞悉仇敌 | pf1e-spell-enemy-insight | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 欢欣之云 | pf1e-spell-euphoric-cloud | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 极度柔韧 | pf1e-spell-extreme-flexibility | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 虚空之眼 | pf1e-spell-eyes-of-the-void | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 休养仙环 | pf1e-spell-fairy-ring-retreat | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 魔宠投影术 | pf1e-spell-familiar-double | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 恐惧饕宴 | pf1e-spell-feast-on-fear | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 高等炽焰法球 | pf1e-spell-flaming-sphere-greater | 数值或状态 | 辅助 | 每轮选择球体碰到的生物，路径与障碍物请核对。 |
| 灵活怒火 | pf1e-spell-flexible-fury | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 监察焦点 | pf1e-spell-focused-scrutiny | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 魂术圣泉 | pf1e-spell-font-of-spirit-magic | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 和风吹拂 | pf1e-spell-gentle-breeze | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 粘液封锁 | pf1e-spell-glue-seal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 信仰戍卫 | pf1e-spell-guardian-of-faith | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 金属核心 | pf1e-spell-heart-of-the-metal | 数值或状态 | 辅助 | 先选择持有者，再选择武器。按选定材质克服伤害减免。材料、其他武器和物体硬度请核对。 |
| 强化认知 | pf1e-spell-heightened-awareness | 数值或状态 | 辅助 | 察觉与已受训知识 +2。选择提前解除换取先攻 +4 时请由 GM 核实。 |
| 强化反应 | pf1e-spell-heightened-reflexes | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 巫术刻文 | pf1e-spell-hex-glyph | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 高等巫术刻文 | pf1e-spell-hex-glyph-greater | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 巫术易伤 | pf1e-spell-hex-vulnerability | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 圣冰武器 | pf1e-spell-holy-ice-weapon | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 探究精神 | pf1e-spell-investigative-mind | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 反隐警报 | pf1e-spell-invisibility-alarm | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 生命契约 | pf1e-spell-life-pact | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 警戒线 | pf1e-spell-line-in-the-sand | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 长臂咒 | pf1e-spell-long-arm | 数值或状态 | 辅助 | 自动计时。近战攻击触及增加 5 尺。特殊肢体请核对。 |
| 高等大步奔行 | pf1e-spell-longstrider-greater | 数值或状态 | 辅助 | 其他已有的移动方式按法术另计。 |
| 渐强钟鸣 | pf1e-spell-magnifying-chime | 数值或状态 | 辅助 | 从第一声开始结算，续用时每轮半径增加 5 尺、伤害增加 1d6。以被施法的物品为中心。 |
| 宁静斗篷 | pf1e-spell-mantle-of-calm | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 行军号子 | pf1e-spell-marching-chant | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 伦理印记 | pf1e-spell-mark-of-obvious-ethics | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间，非自愿目标需先接触命中。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 背书咒 | pf1e-spell-memorize-page | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 心锁信使 | pf1e-spell-mindlocked-messenger | 检定、范围或计时 | 辅助 | 记录至手动解除。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 镜中藏身处 | pf1e-spell-mirror-hideaway | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 镜面抛光 | pf1e-spell-mirror-polish | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 镜面传送术 | pf1e-spell-mirror-transport | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 熔融铁球 | pf1e-spell-molten-orb | 数值或状态 | 辅助 | 自动结算直击，溅射与落点请核对。 |
| 猴爪鱼鳍 | pf1e-spell-monkey-fish | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 消音术 | pf1e-spell-muffle-sound | 数值或状态 | 辅助 | 选择盟友。语言成分的失败率与聆听检定请核对。 |
| 毒针吹刺 | pf1e-spell-nauseating-dart | 数值或状态 | 辅助 | 毒刺对正常 AC，强韧仅免反胃。自动识别已登记的毒素免疫。 |
| 臭气四溢 | pf1e-spell-nauseating-trail | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 荣耀之路 | pf1e-spell-path-of-glory | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 高等荣耀之路 | pf1e-spell-path-of-glory-greater | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 恒久活力 | pf1e-spell-persistent-vigor | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 虚幻之血 | pf1e-spell-phantom-blood | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 洞见伪装 | pf1e-spell-pierce-disguise | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 异界杀手之念 | pf1e-spell-planeslayers-call | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 魔宠变形术 | pf1e-spell-polymorph-familiar | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 强固临时武器 | pf1e-spell-refine-improvised-weapon | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 修复死灵 | pf1e-spell-repair-undead | 数值或状态 | 辅助 | 请仅选择不死生物或可受负能量治疗的目标。 |
| 群体修复死灵 | pf1e-spell-repair-undead-mass | 数值或状态 | 辅助 | 请仅选择不死生物或可受负能量治疗的目标。 |
| 流水长鞭 | pf1e-spell-river-whip | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 感知魂术 | pf1e-spell-sense-spirit-magic | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 护卫宠伴 | pf1e-spell-shield-companion | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 护命屏障 | pf1e-spell-shield-of-fortification | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 高等护命屏障 | pf1e-spell-shield-of-fortification-greater | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 毒液纠缠术 | pf1e-spell-sickening-entanglement | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 隔音罩 | pf1e-spell-silent-table | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 银镖闪 | pf1e-spell-silver-darts | 数值或状态 | 辅助 | 护甲或天生护甲达到 +4 时伤害再减半。临时特例请核对。 |
| 碍事淤泥 | pf1e-spell-slowing-mud | 检定、范围或计时 | 辅助 | 按强韧豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 音波形态 | pf1e-spell-sonic-form | 数值或状态 | 辅助 | 按接触攻击结算，虚体、音波压制、移动与变形结束由 GM 确认。 |
| 音爆狂嚎 | pf1e-spell-sonic-scream | 数值或状态 | 辅助 | 三次分别掷 4、2、1 个伤害骰，需在持续期间逐次选择方向。 |
| 作祟灵交谈 | pf1e-spell-speak-with-haunt | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 碎法咒 | pf1e-spell-spellcrash | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 高等碎法咒 | pf1e-spell-spellcrash-greater | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 次等碎法咒 | pf1e-spell-spellcrash-lesser | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 猎物的气息 | pf1e-spell-stench-of-prey | 检定、范围或计时 | 辅助 | 按强韧豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 石盘术 | pf1e-spell-stone-discus | 数值或状态 | 辅助 | 默认钝击，可以逐枚改成挥砍。每枚石盘各自承受伤害减免。 |
| 剜心手 | pf1e-spell-stricken-heart | 数值或状态 | 辅助 | 免疫精确伤害者免疫恍惚，重击延长为 10 轮。 |
| 反震屏障 | pf1e-spell-stunning-barrier | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 高等反震屏障 | pf1e-spell-stunning-barrier-greater | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 击破反冲 | pf1e-spell-sunder-breaker | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 破片四溅 | pf1e-spell-sundering-shards | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 狂笑徽记 | pf1e-spell-symbol-of-laughter | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 荆刺标枪 | pf1e-spell-thorn-javelin | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 飞刺纠缠术 | pf1e-spell-thorny-entanglement | 检定、范围或计时 | 辅助 | 辅助定位初始范围，按反射豁免部分生效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 雷霆重踏 | pf1e-spell-thunderstomp | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 高等雷霆重踏 | pf1e-spell-thunderstomp-greater | 检定、范围或计时 | 辅助 | 辅助定位初始范围。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 时间乱流 | pf1e-spell-time-shudder | 检定、范围或计时 | 辅助 | 辅助定位初始范围。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 触发型暗示术 | pf1e-spell-triggered-suggestion | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 暮色烟云 | pf1e-spell-twilight-haze | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 刺目强光 | pf1e-spell-unbearable-brightness | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 邪冰武器 | pf1e-spell-unholy-ice-weapon | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 死灵狂暴术 | pf1e-spell-unliving-rage | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 吸血影障 | pf1e-spell-vampiric-shadow-shield | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 目盲/耳聋之墙 | pf1e-spell-wall-of-blindness-deafness | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 晕厥之墙 | pf1e-spell-wall-of-nausea | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 波涛护盾 | pf1e-spell-wave-shield | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 兵蚁长鞭 | pf1e-spell-whip-of-ants | 数值或状态 | 辅助 | 按中型生物长鞭触及范围结算。集群的毒素、扰乱心神与释放集群请参照相应生物。 |
| 蜈蚣长鞭 | pf1e-spell-whip-of-centipedes | 数值或状态 | 辅助 | 按中型生物长鞭触及范围结算。集群的毒素、扰乱心神与释放集群请参照相应生物。 |
| 蜘蛛长鞭 | pf1e-spell-whip-of-spiders | 数值或状态 | 辅助 | 按中型生物长鞭触及范围结算。集群的毒素、扰乱心神与释放集群请参照相应生物。 |
| 灵氲扩展 | pf1e-spell-widen-auras | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 吸纳之触 | pf1e-spell-absorbing-touch | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 加速毒发 | pf1e-spell-accelerate-poison | 检定、范围或计时 | 辅助 | 按强韧豁免无效检定，非自愿目标需先接触命中。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 酸池坑 | pf1e-spell-acid-pit | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 炼金反刍 | pf1e-spell-alchemical-allocation | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 万物化食 | pf1e-spell-allfood | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 风力变化 | pf1e-spell-alter-winds | 检定、范围或计时 | 辅助 | 辅助定位初始范围，按意志豁免无效检定，非自愿目标需先接触命中。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 增效灵药 | pf1e-spell-amplify-elixir | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 重负术 | pf1e-spell-ant-haul | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 水牢法球 | pf1e-spell-aqueous-orb | 数值或状态 | 辅助 | 首次失败的适格目标另作反射。吞没后续用时照常受伤并可豁免逃离。移动、容积和屏气请核对。 |
| 秘法调和 | pf1e-spell-arcane-concordance | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 箭雨喷发 | pf1e-spell-arrow-eruption | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 熊之型 | pf1e-spell-aspect-of-the-bear | 数值或状态 | 辅助 | 冲撞、擒抱、闯越不引发借机攻击。 |
| 隼之型 | pf1e-spell-aspect-of-the-falcon | 数值或状态 | 辅助 | 登记的弓、弩按 19–20／×3。提高威胁范围的效果取优，不叠加。 |
| 雄鹿之型 | pf1e-spell-aspect-of-the-stag | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 狼之型 | pf1e-spell-aspect-of-the-wolf | 数值或状态 | 辅助 | 嗅觉、迅捷摔绊及摔绊专属 +2 请另计。 |
| 顽勇灵氲 | pf1e-spell-aura-of-greater-courage | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 球形闪电 | pf1e-spell-ball-lightning | 数值或状态 | 辅助 | 每球分别选择目标和反射。金属盔甲的 −4、球体距离与移动受阻由 GM 核对。 |
| 表象祛除 | pf1e-spell-banish-seeming | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 诗人逃脱术 | pf1e-spell-bards-escape | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 诱人赠礼 | pf1e-spell-beguiling-gift | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 恩典 | pf1e-spell-bestow-grace | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 荣誉之辉 | pf1e-spell-blaze-of-glory | 检定、范围或计时 | 辅助 | 辅助定位初始范围，按意志豁免部分生效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 生存勇气祝福 | pf1e-spell-blessing-of-courage-and-life | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 热情祝福 | pf1e-spell-blessing-of-fervor | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 火蜥蜴之祝福 | pf1e-spell-blessing-of-the-salamander | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 血之讯息 | pf1e-spell-blood-biography | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 猎犬追踪 | pf1e-spell-bloodhound | 数值或状态 | 辅助 | 气味相关豁免 −4。嗅觉定位目标请核对。 |
| 血腥之爪 | pf1e-spell-bloody-claws | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 掷弹手之眼 | pf1e-spell-bombers-eye | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 透支幸运 | pf1e-spell-borrow-fortune | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 借技术 | pf1e-spell-borrow-skill | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 弓之精魂 | pf1e-spell-bow-spirit | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 烙印术 | pf1e-spell-brand | 数值或状态 | 辅助 | 接触命中后强韧失败才造成伤害并留下烙印。印记内容与特殊解除条件由 GM 核对。 |
| 高等烙印术 | pf1e-spell-brand-greater | 数值或状态 | 辅助 | 接触命中后强韧失败才造成伤害并留下烙印。印记内容与特殊解除条件由 GM 核对。 |
| 破坏术 | pf1e-spell-break | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 辉煌启言 | pf1e-spell-brilliant-inspiration | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 怒鬃术 | pf1e-spell-bristle | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 灼热凝视 | pf1e-spell-burning-gaze | 数值或状态 | 辅助 | 每轮凝视一名生物，受伤后的反射与点燃请核对。 |
| 束缚爆破 | pf1e-spell-burst-bonds | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 扰神唤音 | pf1e-spell-cacophonous-call | 数值或状态 | 辅助 | 请先核对影响心灵与音波免疫。 |
| 群体扰神唤音 | pf1e-spell-cacophonous-call-mass | 数值或状态 | 辅助 | 请先核对影响心灵与音波免疫。 |
| 石化之触 | pf1e-spell-calcific-touch | 数值或状态 | 辅助 | 每轮一次，强韧仅免缓慢。累计伤害达敏捷值时石化。 |
| 呼唤动物 | pf1e-spell-call-animal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 营火之墙 | pf1e-spell-campfire-wall | 数值或状态 | 辅助 | 选择从外部进入屏障的生物，轮廓光持续 1d6 分钟。火源、遮蔽和屏障位置请核对。 |
| 祓除 | pf1e-spell-cast-out | 数值或状态 | 辅助 | 自动结算接触与意志减半。控制效果解除逐项核对。 |
| 严加斥责 | pf1e-spell-castigate | 检定、范围或计时 | 辅助 | 按意志豁免部分生效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 群体严加斥责 | pf1e-spell-castigate-mass | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 挑战邪恶 | pf1e-spell-challenge-evil | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 变色龙诡步 | pf1e-spell-chameleon-stride | 数值或状态 | 辅助 | 对 5 尺外敌人的隐蔽另按距离判定。 |
| 巨石碾压 | pf1e-spell-clashing-rocks | 数值或状态 | 辅助 | 按主要目标结算。命中自动倒地，反射失败另掩埋；未命中则反射减半 10d6。其他生物、障碍和隐蔽请核对。 |
| 清洁术 | pf1e-spell-cleanse | 数值或状态 | 辅助 | 特殊毒素、疾病和指定破除的一项魔法请 GM 核对。 |
| 梦之衣 | pf1e-spell-cloak-of-dreams | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 遮阴披风 | pf1e-spell-cloak-of-shade | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 风之衣 | pf1e-spell-cloak-of-winds | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 告解 | pf1e-spell-confess | 数值或状态 | 辅助 | 仅在拒答、不能回答时使用伤害分支。自愿回答的问题内容由 GM 处理。 |
| 游荡烈焰 | pf1e-spell-contagious-flame | 数值或状态 | 辅助 | 分配首次射线。后两轮的发射源是实际受伤者，连锁目标和落点需另行裁定。 |
| 协调行动 | pf1e-spell-coordinated-effort | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 亵渎抵抗 | pf1e-spell-corruption-resistance | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 懦夫之悔恨 | pf1e-spell-cowards-lament | 检定、范围或计时 | 辅助 | 按意志豁免部分生效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 匠人诅咒 | pf1e-spell-crafters-curse | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 匠人祝福 | pf1e-spell-crafters-fortune | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 造坑术 | pf1e-spell-create-pit | 检定、范围或计时 | 辅助 | 地图施法造 3 米方坑，持续 1 轮加每级 1 轮。GM 确认反射豁免、避险者、坠伤和恢复占位。旧地形破坏仍须手动修复。 |
| 创造宝图 | pf1e-spell-create-treasure-map | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 尘埃之饮 | pf1e-spell-cup-of-dust | 检定、范围或计时 | 辅助 | 按强韧豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 舞灯术 | pf1e-spell-dancing-lantern | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 夺命谢幕曲 | pf1e-spell-deadly-finale | 数值或状态 | 辅助 | 必须结束吟游表演。强韧失败追加每轮 3d6 流血，持续 1d6 轮，治疗可结束。 |
| 爆音箭 | pf1e-spell-deafening-song-bolt | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 秽邪护甲 | pf1e-spell-defile-armor | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 偏转术 | pf1e-spell-deflection | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 效延迟剂 | pf1e-spell-delayed-consumption | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 谴责 | pf1e-spell-denounce | 检定、范围或计时 | 辅助 | 辅助定位初始范围，按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 侦测异怪 | pf1e-spell-detect-aberration | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 自爆术 | pf1e-spell-detonate | 数值或状态 | 辅助 | 在下一轮爆发时结算。施法者无豁免自动半伤，15 尺外另减半。物品损伤由 GM 处理。 |
| 变异退化 | pf1e-spell-devolution | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 噪音爆破 | pf1e-spell-discordant-blast | 数值或状态 | 辅助 | 爆发或锥形音波。冲撞与落点请按障碍物裁定。 |
| 赐能术 | pf1e-spell-divine-transfer | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 神圣化身 | pf1e-spell-divine-vessel | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 斗转星移 | pf1e-spell-draconic-reservoir | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 龙息术 | pf1e-spell-dragons-breath | 数值或状态 | 辅助 | 根据龙鳞选择能量和形状。请核对材料与地形。 |
| 暮光之尘 | pf1e-spell-dust-of-twilight | 数值或状态 | 辅助 | 光源的熄灭与驱散另判。休息恢复后解除疲乏。 |
| 鹰眼术 | pf1e-spell-eagle-eye | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 元素灵氲 | pf1e-spell-elemental-aura | 数值或状态 | 辅助 | 首次选择能量。酸液持续伤害、火焰点燃、寒冷疲乏或电击恍惚按所选能量结算。额外接触手段与环境请核对。 |
| 元素之语 | pf1e-spell-elemental-speech | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 元素之触 | pf1e-spell-elemental-touch | 数值或状态 | 辅助 | 首次选择能量。酸液持续伤害、火焰点燃、寒冷疲乏或电击恍惚按所选能量结算。额外接触手段与环境请核对。 |
| 假死 | pf1e-spell-elude-time | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 人肉炮弹 | pf1e-spell-enemy-hammer | 检定、范围或计时 | 辅助 | 按强韧豁免部分生效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 意识投影 | pf1e-spell-enter-image | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 爱与和平 | pf1e-spell-euphoric-tranquility | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 激励进化 | pf1e-spell-evolution-surge | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 高等激励进化 | pf1e-spell-evolution-surge-greater | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 次等激励进化 | pf1e-spell-evolution-surge-lesser | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 快速挖掘 | pf1e-spell-expeditious-excavation | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 耗费术 | pf1e-spell-expend | 检定、范围或计时 | 辅助 | 辅助定位初始范围，按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 尘埃之宴 | pf1e-spell-feast-of-ashes | 检定、范围或计时 | 辅助 | 按强韧豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 轻羽步 | pf1e-spell-feather-step | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 群体轻羽步 | pf1e-spell-feather-step-mass | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 死疽 | pf1e-spell-fester | 检定、范围或计时 | 辅助 | 按强韧豁免部分生效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 群体死疽 | pf1e-spell-fester-mass | 检定、范围或计时 | 辅助 | 按强韧豁免部分生效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 火焰之躯 | pf1e-spell-fiery-body | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 火焰吐息 | pf1e-spell-fire-breath | 数值或状态 | 辅助 | 三次分别掷 4、2、1 个伤害骰，需在持续期间逐次选择方向。 |
| 火蛇术 | pf1e-spell-fire-snake | 数值或状态 | 辅助 | 依次选择路径中的目标，请确认从自身出发、每级一格且连续相邻。 |
| 炽焰缠敌 | pf1e-spell-fire-of-entanglement | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 圣炎裁判 | pf1e-spell-fire-of-judgment | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 复仇圣炎 | pf1e-spell-fire-of-vengeance | 数值或状态 | 辅助 | 仅在受制裁者攻击其他目标时触发一次。请确认制裁对象和触发条件。 |
| 火焰纹章 | pf1e-spell-firebrand | 数值或状态 | 辅助 | 自动追加武器火伤。特殊射线、同源法术免疫和提前消耗由 GM 处理。 |
| 火焰之雨 | pf1e-spell-firefall | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 信仰之火 | pf1e-spell-flames-of-the-faithful | 数值或状态 | 辅助 | 先选择持有者，再选择武器。命中额外 1d6 火焰。审判中的特殊重击效果请核对。 |
| 闪光爆 | pf1e-spell-flare-burst | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 液体形态 | pf1e-spell-fluid-form | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 群体飞行术 | pf1e-spell-fly-mass | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 化敌为友 | pf1e-spell-foe-to-friend | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 追踪灵氲 | pf1e-spell-follow-aura | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 愚者禁令 | pf1e-spell-fools-forbiddance | 检定、范围或计时 | 辅助 | 辅助定位初始范围，按意志豁免部分生效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 强制忏悔 | pf1e-spell-forced-repentance | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 冻结音符 | pf1e-spell-frozen-note | 检定、范围或计时 | 辅助 | 辅助定位初始范围，按意志豁免部分生效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 英勇启言 | pf1e-spell-gallant-inspiration | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 回城术 | pf1e-spell-getaway | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 间歇泉 | pf1e-spell-geyser | 数值或状态 | 辅助 | 按被喷射或热雨覆盖者结算，摔落高度和专注后剩余轮数请核对。 |
| 镇魂曲 | pf1e-spell-ghostbane-dirge | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 群体镇魂歌 | pf1e-spell-ghostbane-dirge-mass | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 滑翔术 | pf1e-spell-glide | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 优雅步伐 | pf1e-spell-grace | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 重压之箭 | pf1e-spell-gravity-bow | 数值或状态 | 辅助 | 自动计时。已登记的弓与弩伤害骰提高一级。异型武器请核对。 |
| 喘息之林 | pf1e-spell-grove-of-respite | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 群星的引导 | pf1e-spell-guiding-star | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 英雄不屈 | pf1e-spell-heros-defiance | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 英勇谢幕曲 | pf1e-spell-heroic-finale | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 隐秘传信 | pf1e-spell-hidden-speech | 数值或状态 | 辅助 | 包含自己，传达暗语时使用。旁人解读暗语的减值另计。 |
| 隐藏营地 | pf1e-spell-hide-campsite | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 神圣低语 | pf1e-spell-holy-whisper | 数值或状态 | 辅助 | 按阵营结算邪恶生物的恶心、特定目标的 2d8 伤害，以及善良生物的命中和伤害。请核对未登记的阵营亚种。 |
| 甜言蜜语 | pf1e-spell-honeyed-tongue | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 饥饿坑 | pf1e-spell-hungry-pit | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 猎人印记 | pf1e-spell-hunters-eye | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 猎手怒嚎 | pf1e-spell-hunters-howl | 检定、范围或计时 | 辅助 | 辅助定位初始范围，按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 水流冲击 | pf1e-spell-hydraulic-push | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 水流爆发 | pf1e-spell-hydraulic-torrent | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 凶兆 | pf1e-spell-ill-omen | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 无罪术 | pf1e-spell-innocence | 数值或状态 | 辅助 | 仅在说服对方自己无辜时选择证明清白。 |
| 临时盔甲 | pf1e-spell-instant-armor | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 刻仇敌 | pf1e-spell-instant-enemy | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 战意鼓舞 | pf1e-spell-invigorate | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 群体战意鼓舞 | pf1e-spell-invigorate-mass | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 丑角之旅 | pf1e-spell-jesters-jaunt | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，非自愿目标需先接触命中。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 感官锐化 | pf1e-spell-keen-senses | 数值或状态 | 辅助 | 获得昏暗视觉，原本已有时请核对额外视距。 |
| 王车易位 | pf1e-spell-kings-castle | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 骑士的召唤 | pf1e-spell-knights-calling | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 重压之刃 | pf1e-spell-lead-blades | 数值或状态 | 辅助 | 自动计时。近战武器的伤害骰提高一级。非标准伤害骰请核对。 |
| 维生气泡 | pf1e-spell-life-bubble | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 光之枪 | pf1e-spell-light-lance | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 步步生莲 | pf1e-spell-lily-pad-stride | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 钳颚术 | pf1e-spell-lockjaw | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 禁令印记 | pf1e-spell-marks-of-forbiddance | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 掩饰魔力 | pf1e-spell-mask-dweomer | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 记忆空白 | pf1e-spell-memory-lapse | 检定、范围或计时 | 辅助 | 按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 精神错乱 | pf1e-spell-moonstruck | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 压缩睡眠 | pf1e-spell-nap-stack | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 野性节拍 | pf1e-spell-natural-rhythm | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 自然的流放 | pf1e-spell-natures-exile | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录至手动解除，非自愿目标需先接触命中。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 消除气味 | pf1e-spell-negate-aroma | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 和平誓言 | pf1e-spell-oath-of-peace | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 先知的负担 | pf1e-spell-oracles-burden | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 痛苦打击 | pf1e-spell-pain-strike | 数值或状态 | 辅助 | 自动结算恶心与每轮非致命伤害。请核实活物及威吓加值。 |
| 群体痛苦打击 | pf1e-spell-pain-strike-mass | 检定、范围或计时 | 辅助 | 按强韧豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 牺牲 | pf1e-spell-paladins-sacrifice | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 察觉细节 | pf1e-spell-perceive-cues | 数值或状态 | 辅助 | 识别线索时使用角色卡对应检定。 |
| 复仇鬼影 | pf1e-spell-phantasmal-revenge | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 魅影蛛网 | pf1e-spell-phantasmal-web | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 花衣魔幻曲 | pf1e-spell-pied-piping | 检定、范围或计时 | 辅助 | 辅助定位初始范围，按意志豁免部分生效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 光明之泉 | pf1e-spell-pillar-of-life | 数值或状态 | 辅助 | 触碰者每人一次，活物恢复生命，不死生物受伤。请核对光柱位置、动作与阳光易伤。 |
| 位面适应 | pf1e-spell-planar-adaptation | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 群体位面适应 | pf1e-spell-planar-adaptation-mass | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 疱疹咒 | pf1e-spell-pox-pustules | 检定、范围或计时 | 辅助 | 按强韧豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 守护之灵 | pf1e-spell-protective-spirit | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 净涤谢幕曲 | pf1e-spell-purging-finale | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 纯化唤回 | pf1e-spell-purified-calling | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 腐化食粮 | pf1e-spell-putrefy-food-and-drink | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 集结点 | pf1e-spell-rally-point | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 城墙术 | pf1e-spell-rampart | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 叱责 | pf1e-spell-rebuke | 数值或状态 | 辅助 | 按一般敌人结算。同信仰敌人的额外伤害和震慑请核对。 |
| 向导治愈术 | pf1e-spell-rejuvenate-eidolon | 数值或状态 | 辅助 | 请核对目标为施法者的精神向导。 |
| 高等向导治愈术 | pf1e-spell-rejuvenate-eidolon-greater | 数值或状态 | 辅助 | 请核对目标为施法者的精神向导。 |
| 次等向导治愈术 | pf1e-spell-rejuvenate-eidolon-lesser | 数值或状态 | 辅助 | 请核对目标为施法者的精神向导。 |
| 残痕显影术 | pf1e-spell-residual-tracking | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 轰鸣击 | pf1e-spell-resounding-blow | 数值或状态 | 辅助 | 近战攻击额外 1d6 音波。重击触发强韧。审判或制裁的附加效果请核对。 |
| 永恒安眠 | pf1e-spell-rest-eternal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 舒适沉眠 | pf1e-spell-restful-sleep | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 转灵强愈剂 | pf1e-spell-resurgent-transformation | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 惩戒 | pf1e-spell-retribution | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 复苏谢幕曲 | pf1e-spell-reviving-finale | 数值或状态 | 辅助 | 以一般活物盟友结算。施法前确认已启用吟游表演，并在结算后结束表演。 |
| 正义狂热 | pf1e-spell-righteous-vigor | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 风之河 | pf1e-spell-river-of-wind | 数值或状态 | 辅助 | 首次 4d6，续用 2d6，强韧成功减半且免倒地。击飞落点请核对。 |
| 神圣链接 | pf1e-spell-sacred-bond | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 牺牲誓言 | pf1e-spell-sacrificial-oath | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 彪勇骑冲 | pf1e-spell-saddle-surge | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 神圣护甲 | pf1e-spell-sanctify-armor | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 拯救谢幕曲 | pf1e-spell-saving-finale | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 气味之痕 | pf1e-spell-scent-trail | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 尖叫 | pf1e-spell-screech | 检定、范围或计时 | 辅助 | 辅助定位初始范围，按强韧豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 尸体重塑 | pf1e-spell-sculpt-corpse | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 水幕天华 | pf1e-spell-seamantle | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 探寻思想 | pf1e-spell-seek-thoughts | 检定、范围或计时 | 辅助 | 辅助定位初始范围，按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 幽影投射 | pf1e-spell-shadow-projection | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 共享语言 | pf1e-spell-share-language | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 感官共享 | pf1e-spell-share-senses | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 众怒 | pf1e-spell-shared-wrath | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 流沙术 | pf1e-spell-shifting-sand | 检定、范围或计时 | 辅助 | 辅助定位初始范围，按反射豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 搜寻术 | pf1e-spell-sift | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 燃烧之风 | pf1e-spell-sirocco | 检定、范围或计时 | 辅助 | 辅助定位初始范围，按强韧豁免部分生效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 梦游 | pf1e-spell-sleepwalk | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 水流术 | pf1e-spell-slipstream | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 灵蛇杖 | pf1e-spell-snake-staff | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 固化音符 | pf1e-spell-solid-note | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 火花术 | pf1e-spell-spark | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 刺坑 | pf1e-spell-spiked-pit | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 灵能盟友 | pf1e-spell-spiritual-ally | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 怨毒反击 | pf1e-spell-spite | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 止刃咒 | pf1e-spell-stay-the-hand | 检定、范围或计时 | 辅助 | 按意志豁免部分生效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 召岩术 | pf1e-spell-stone-call | 数值或状态 | 辅助 | 仅结算落石。困难地形每等级持续 1 轮，由 GM 标记。 |
| 石拳术 | pf1e-spell-stone-fist | 数值或状态 | 辅助 | 徒手攻击可造成致命伤害。物体硬度与特殊反制由 GM 核对。 |
| 雷暴箭雨 | pf1e-spell-stormbolts | 数值或状态 | 辅助 | 默认排除施法者，确认前请核对免受影响的目标。 |
| 铁碎颚 | pf1e-spell-strong-jaw | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 绊脚沟坎 | pf1e-spell-stumble-gap | 数值或状态 | 辅助 | 选择踩入陷坑者。成功仍有 1 轮失衡。移动和攻击以外的特殊投骰请核对。 |
| 惊叹谢幕曲 | pf1e-spell-stunning-finale | 检定、范围或计时 | 辅助 | 按强韧豁免部分生效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 绞杀 | pf1e-spell-suffocation | 检定、范围或计时 | 辅助 | 按强韧豁免部分生效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 群体绞杀 | pf1e-spell-suffocation-mass | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 向导召唤术 | pf1e-spell-summon-eidolon | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 血肉虫群 | pf1e-spell-swarm-skin | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 荆刺之躯 | pf1e-spell-thorn-body | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 三相 | pf1e-spell-threefold-aspect | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 雷鸣鼓击 | pf1e-spell-thundering-drums | 数值或状态 | 自动 | — |
| 适时启言 | pf1e-spell-timely-inspiration | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 群追不舍 | pf1e-spell-tireless-pursuers | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 追人不倦 | pf1e-spell-tireless-pursuit | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 笨拙之触 | pf1e-spell-touch-of-gracelessness | 检定、范围或计时 | 辅助 | 按强韧豁免部分生效检定，非自愿目标需先接触命中。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 海洋之触 | pf1e-spell-touch-of-the-sea | 数值或状态 | 辅助 | 游泳速度 30 尺，可取 10。呼吸与直线奔跑请核对。 |
| 向导重塑术 | pf1e-spell-transmogrify | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 化药为毒 | pf1e-spell-transmute-potion-to-poison | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 藏宝刺绣 | pf1e-spell-treasure-stitching | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 现形术 | pf1e-spell-true-form | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 津波 | pf1e-spell-tsunami | 数值或状态 | 辅助 | 按同一阶段分组。卷走判定、移动落点和逃脱由 GM 处理。 |
| 暮光之刃 | pf1e-spell-twilight-knife | 数值或状态 | 辅助 | 使用 BAB 加较高的智力或魅力修正。仅在你攻击单一生物时发生。夹击和偷袭条件请核对。 |
| 双子形态 | pf1e-spell-twin-form | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 无缚之灵 | pf1e-spell-unfetter | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 万用公式 | pf1e-spell-universal-formula | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 强迫护卫 | pf1e-spell-unwilling-shield | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 敌我不分 | pf1e-spell-unwitting-ally | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 渐隐术 | pf1e-spell-vanish | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 圣能面纱 | pf1e-spell-veil-of-positive-energy | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 毒矢咒 | pf1e-spell-venomous-bolt | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 武器幻化 | pf1e-spell-versatile-weapon | 数值或状态 | 辅助 | 先选择持有者，再选择武器。仅用于克服伤害减免。弹药按所选武器记录，耗尽或转交时请解除。 |
| 喷吐虫群 | pf1e-spell-vomit-swarm | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 漩涡之流 | pf1e-spell-vortex | 数值或状态 | 辅助 | 仅在足够深的水域中使用。卷入后续用时受 1d8，移动与甩出由 GM 处理。 |
| 光之尾迹 | pf1e-spell-wake-of-light | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 熔岩墙 | pf1e-spell-wall-of-lava | 数值或状态 | 辅助 | 按同一距离分组使用，续用时可切换。墙体规模、投掷熔岩与 DC 25 力量检定请核对。 |
| 抑制法墙 | pf1e-spell-wall-of-suppression | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 游荡星尘 | pf1e-spell-wandering-star-motes | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 信仰之卫 | pf1e-spell-ward-the-faithful | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 敬畏武器 | pf1e-spell-weapon-of-awe | 数值或状态 | 辅助 | 先选择持有者，再选择武器。伤害 +2 神圣，重击引发 1 轮战栗。请核对特殊恐惧免疫。 |
| 复仇之风 | pf1e-spell-winds-of-vengeance | 数值或状态 | 辅助 | 用于近战反击。默认地面，飞行中的生物、移动和风力请核对。 |
| 世界波 | pf1e-spell-world-wave | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 狂怒 | pf1e-spell-wrath | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 狂怒斗篷 | pf1e-spell-wrathful-mantle | 数值或状态 | 辅助 | 先赋予披风。续用时自动以当前受术者为中心爆发，解除披风，不再扣环位。请确认受术者愿意提前结束效果。 |
| 隆地术 | pf1e-spell-groundswell | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 铁须术 | pf1e-spell-ironbeard | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 劳苦颂唱 | pf1e-spell-toilsome-chant | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 融境迷彩 | pf1e-spell-blend | 数值或状态 | 辅助 | 仅半速以内移动时使用。攻击等提前结束条件请核对。 |
| 四季之守护 | pf1e-spell-ward-of-the-season | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 知识之耳语 | pf1e-spell-whispering-lore | 数值或状态 | 辅助 | 根据环境选定知识分支。地形变化时请切换。 |
| 矮处求生 | pf1e-spell-death-from-below | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 附体虫影 | pf1e-spell-jitterbugs | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 强效虚假物品 | pf1e-spell-major-phantom-object | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 弱效托梦术 | pf1e-spell-minor-dream | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 弱效虚假物品 | pf1e-spell-minor-phantom-object | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 自法充盈 | pf1e-spell-recharge-innate-magic | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 遗忘沉眠 | pf1e-spell-forgetful-slumber | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 完美半精灵 | pf1e-spell-paragon-surge | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 惩戒之池 | pf1e-spell-resilient-reservoir | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 城镇恩典 | pf1e-spell-urban-grace | 数值或状态 | 辅助 | 城市崎岖地面和人造表面分别使用对应检定。助跑与困难地形请核对。 |
| 祥瑞之祝 | pf1e-spell-blessing-of-luck-and-resolve | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 群体祥瑞之助 | pf1e-spell-blessing-of-luck-and-resolve-mass | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 逃之夭夭 | pf1e-spell-escaping-ward | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 虚假复制体 | pf1e-spell-fearsome-duplicate | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 幻想面纱 | pf1e-spell-village-veil | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 忘我争战 | pf1e-spell-battle-trance | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 幽灵狼 | pf1e-spell-ghost-wolf | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 半血化纯 | pf1e-spell-half-blood-extraction | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 冲破阵线 | pf1e-spell-linebreaker | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 野蛮大嘴 | pf1e-spell-savage-maw | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 赋予洞察力 | pf1e-spell-bestow-insight | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 黑色印记 | pf1e-spell-black-mark | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录至手动解除，非自愿目标需先接触命中。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 老水手的诅咒 | pf1e-spell-old-salts-curse | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录至手动解除，非自愿目标需先接触命中。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 神圣空间 | pf1e-spell-sacred-space | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 真实之语 | pf1e-spell-truespeak | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 天堂面纱 | pf1e-spell-veil-of-heaven | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 九命天猫 | pf1e-spell-nine-lives | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 窃取呼吸 | pf1e-spell-steal-breath | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 炫目射线 | pf1e-spell-blinding-ray | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 引导生命 | pf1e-spell-life-channel | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 防衍体结界 | pf1e-spell-spawn-ward | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 返祖术 | pf1e-spell-ancestral-regression | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 蛛丝球 | pf1e-spell-web-bolt | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 蛛网之云 | pf1e-spell-web-cloud | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 黑盲矢 | pf1e-spell-gloomblind-bolts | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 阴影庇护所 | pf1e-spell-shadowy-haven | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 火焰路径 | pf1e-spell-fire-trail | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 泥球糊脸 | pf1e-spell-mudball | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 吐个分身 | pf1e-spell-vomit-twin | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 苦痛责难 | pf1e-spell-agonizing-rebuke | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 连环炽焰 | pf1e-spell-chains-of-fire | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 死亡丧烛 | pf1e-spell-death-candle | 检定、范围或计时 | 辅助 | 按强韧豁免无效检定，非自愿目标需先接触命中。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 火焰之流 | pf1e-spell-firestream | 数值或状态 | 辅助 | 首次直线伤害自动结算。后续维持专注须重新选区，物品损害请核对。 |
| 日怒 | pf1e-spell-fury-of-the-sun | 检定、范围或计时 | 辅助 | 按强韧豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 宜人暖意 | pf1e-spell-healing-warmth | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 焚云形态 | pf1e-spell-scorching-ash-form | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 爆燃之触 | pf1e-spell-touch-of-combustion | 数值或状态 | 辅助 | 反射失败点燃，后续反射成功熄灭。相邻目标溅射请核对。 |
| 改善陷阱 | pf1e-spell-improve-trap | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 燃血术 | pf1e-spell-blood-blaze | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 嗅血术 | pf1e-spell-blood-scent | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 噬心术 | pf1e-spell-enemys-heart | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 头颅哨卫 | pf1e-spell-sentry-skull | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 地缚术 | pf1e-spell-binding-earth | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 群体地缚术 | pf1e-spell-binding-earth-mass | 检定、范围或计时 | 辅助 | 按强韧豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 御土击 | pf1e-spell-mighty-fist-of-the-earth | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 肆虐锐石 | pf1e-spell-raging-rubble | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 石盾术 | pf1e-spell-stone-shield | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 炼金物转化术 | pf1e-spell-alchemical-tinkering | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 暂缓病发 | pf1e-spell-delay-disease | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 恶心打击 | pf1e-spell-sickening-strikes | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 吸云术 | pf1e-spell-absorbing-inhalation | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 化云术 | pf1e-spell-cloud-shape | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 狂风法球 | pf1e-spell-gusting-sphere | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 瘴气形态 | pf1e-spell-miasmatic-form | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 风之通路 | pf1e-spell-path-of-the-winds | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 风刃术 | pf1e-spell-wind-blades | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间，非自愿目标需先接触命中。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 风闪术 | pf1e-spell-windy-escape | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 问询群鸟 | pf1e-spell-commune-with-birds | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 防盗结界 | pf1e-spell-theft-ward | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 冬之羽 | pf1e-spell-winter-feathers | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 降罚传送 | pf1e-spell-damnation-stride | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 地狱舌鞭 | pf1e-spell-hellmouth-lash | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 水灵掌控 | pf1e-spell-marids-mastery | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 海灵优雅 | pf1e-spell-nereids-grace | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 水妖诱惑 | pf1e-spell-nixies-lure | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 水裔诅咒 | pf1e-spell-undines-curse | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 播种思想 | pf1e-spell-sow-thought | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录至手动解除。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 底栖魔鱼之肺 | pf1e-spell-aboleths-lung | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间，非自愿目标需先接触命中。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 化鳍为趾 | pf1e-spell-fins-to-feet | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 因果祝福 | pf1e-spell-karmic-blessing | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 强翼术 | pf1e-spell-strong-wings | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 元素力量灌输 | pf1e-spell-imbue-with-elemental-might | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 潜地 | pf1e-spell-earth-glide | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 猴子偷桃 | pf1e-spell-prehensile-pilfer | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 柔体术 | pf1e-spell-squeeze | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 影锚术 | pf1e-spell-shadow-anchor | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间，非自愿目标需先接触命中。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 强酸箭 | pf1e-spell-acid-arrow | 数值或状态 | 辅助 | 每 3 个施法者等级多持续 1 轮，最多追加 6 轮。酸液中和后移除持续状态。 |
| 酸雾术 | pf1e-spell-acid-fog | 数值或状态 | 辅助 | 每轮续用，选择仍在酸雾中的生物。遮蔽、移动和物品腐蚀由 GM 核对。 |
| 援助术 | pf1e-spell-aid | 数值或状态 | 辅助 | 攻击与抗恐惧豁免 +1 士气。请核实活物。 |
| 凌空而行 | pf1e-spell-air-walk | 检定、范围或计时 | 辅助 | 自动计时。移动方式、高度和体型限制由 GM 处理。 |
| 魔法警报 | pf1e-spell-alarm | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 阵营武器 | pf1e-spell-align-weapon | 数值或状态 | 辅助 | 先选择持有者，再选择武器。仅用于克服伤害减免。原有阵营与施法限制请核对。 |
| 变身术 | pf1e-spell-alter-self | 数值或状态 | 辅助 | 选择新形态并确认受术者同意替换旧形态。自动换算体型、属性、天生护甲和装备。特殊肢体、天生武器和形态特有能力请核对。 |
| 解析咒文 | pf1e-spell-analyze-dweomer | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 动物异变 | pf1e-spell-animal-growth | 数值或状态 | 辅助 | 限巨型或更小动物。天生护甲增加 2，异形生物触及和空间请核对。 |
| 动物信使 | pf1e-spell-animal-messenger | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 动物形态 | pf1e-spell-animal-shapes | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 迷惑动物 | pf1e-spell-animal-trance | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 操纵死尸 | pf1e-spell-animate-dead | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 活化物体 | pf1e-spell-animate-objects | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 活化植物 | pf1e-spell-animate-plants | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 活化绳 | pf1e-spell-animate-rope | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 防活物护罩 | pf1e-spell-antilife-shell | 检定、范围或计时 | 辅助 | 辅助定位初始范围。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 反魔场 | pf1e-spell-antimagic-field | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 嫌恶术 | pf1e-spell-antipathy | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 反植物护罩 | pf1e-spell-antiplant-shell | 检定、范围或计时 | 辅助 | 辅助定位初始范围。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 秘法眼 | pf1e-spell-arcane-eye | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 秘法锁 | pf1e-spell-arcane-lock | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 秘法印记 | pf1e-spell-arcane-mark | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 秘法视力 | pf1e-spell-arcane-sight | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 高等秘法视力 | pf1e-spell-arcane-sight-greater | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 星界投射 | pf1e-spell-astral-projection | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 赎罪术 | pf1e-spell-atonement | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 占卜术 | pf1e-spell-augury | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 启蒙术 | pf1e-spell-awaken | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 恶意变形术 | pf1e-spell-baleful-polymorph | 检定、范围或计时 | 辅助 | 按强韧豁免无效检定，记录至手动解除。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 绝望术 | pf1e-spell-bane | 数值或状态 | 自动 | — |
| 放逐术 | pf1e-spell-banishment | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 熊之坚韧 | pf1e-spell-bears-endurance | 数值或状态 | 自动 | — |
| 群体熊之坚韧 | pf1e-spell-bears-endurance-mass | 数值或状态 | 自动 | — |
| 野兽形态 I | pf1e-spell-beast-shape-i | 数值或状态 | 辅助 | 选择新形态并确认受术者同意替换旧形态。自动换算体型、属性、天生护甲和装备。特殊肢体、天生武器和形态特有能力请核对。 |
| 野兽形态 II | pf1e-spell-beast-shape-ii | 数值或状态 | 辅助 | 选择新形态并确认受术者同意替换旧形态。自动换算体型、属性、天生护甲和装备。特殊肢体、天生武器和形态特有能力请核对。 |
| 野兽形态 III | pf1e-spell-beast-shape-iii | 数值或状态 | 辅助 | 选择新形态并确认受术者同意替换旧形态。自动换算体型、属性、天生护甲和装备。特殊肢体、天生武器和形态特有能力请核对。 |
| 野兽形态 IV | pf1e-spell-beast-shape-iv | 数值或状态 | 辅助 | 选择新形态并确认受术者同意替换旧形态。自动换算体型、属性、天生护甲和装备。特殊肢体、天生武器和形态特有能力请核对。 |
| 降咒 | pf1e-spell-bestow-curse | 数值或状态 | 辅助 | 选择数值诅咒，命中后意志失败持续至解除。单独属性检定和非数值诅咒由 GM 裁定。 |
| 束缚大法 | pf1e-spell-binding | 检定、范围或计时 | 辅助 | 按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 黑触手 | pf1e-spell-black-tentacles | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 剑刃护壁 | pf1e-spell-blade-barrier | 数值或状态 | 辅助 | 指定当轮与屏障接触的生物。边界、站位、掩护与同轮多次穿越请核对。 |
| 渎神之语 | pf1e-spell-blasphemy | 数值或状态 | 辅助 | 按已登记的阵营与生命骰累积效果，共用一次意志豁免。即死以独立状态记录。原属位面、驱逐和特殊免疫请核对。 |
| 出血术 | pf1e-spell-bleed | 检定、范围或计时 | 辅助 | 按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 祝福圣水 | pf1e-spell-bless-water | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 祝福武器 | pf1e-spell-bless-weapon | 数值或状态 | 辅助 | 先选择持有者，再选择武器。对邪恶敌人自动确认重击，武器视作善良与魔法。请核对已有魔法重击能力。 |
| 枯萎术 | pf1e-spell-blight | 数值或状态 | 辅助 | 对植物生物接触攻击，强韧减半。非生物植物与枯萎范围请核对。 |
| 目盲/耳聋术 | pf1e-spell-blindness-deafness | 数值或状态 | 辅助 | 仅限活物，强韧失败持续到解除。 |
| 闪现术 | pf1e-spell-blink | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 朦胧术 | pf1e-spell-blur | 数值或状态 | 辅助 | 自动计时。攻击时检定 20% 失手率，其他隐蔽环境请核对。 |
| 破除结界 | pf1e-spell-break-enchantment | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 生命之息 | pf1e-spell-breath-of-life | 数值或状态 | 辅助 | 自动治疗活物，刚死亡的目标请核对死亡时间、死因和负向等级。 |
| 牛之力量 | pf1e-spell-bulls-strength | 数值或状态 | 自动 | — |
| 群体牛之力量 | pf1e-spell-bulls-strength-mass | 数值或状态 | 自动 | — |
| 召雷术 | pf1e-spell-call-lightning | 数值或状态 | 辅助 | 选择垂直闪电击中的目标。天气、垂直路径与行动消耗请核对。 |
| 召唤雷暴 | pf1e-spell-call-lightning-storm | 数值或状态 | 辅助 | 选择垂直闪电击中的目标。天气、垂直路径与行动消耗请核对。 |
| 安抚动物 | pf1e-spell-calm-animals | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 安定心神 | pf1e-spell-calm-emotions | 检定、范围或计时 | 辅助 | 辅助定位初始范围，按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 猫之优雅 | pf1e-spell-cats-grace | 数值或状态 | 自动 | — |
| 群体猫之优雅 | pf1e-spell-cats-grace-mass | 数值或状态 | 自动 | — |
| 惊恐术 | pf1e-spell-cause-fear | 数值或状态 | 辅助 | 5 HD 以内的活物失败惊惧 1d4 轮，成功战栗 1 轮。逃离路线由 GM 处理。 |
| 连环闪电 | pf1e-spell-chain-lightning | 数值或状态 | 辅助 | 第一个目标为主目标。其余目标须在主目标 9 米内，共用伤害骰，反射 DC 低 2。 |
| 化棍法 | pf1e-spell-changestaff | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 混乱之锤 | pf1e-spell-chaos-hammer | 数值或状态 | 辅助 | 按阵营分别结算。对立阵营附加状态，对立异界生物每级 1d6。中立者伤害减半。阵营缺失时跳过。 |
| 魅惑动物 | pf1e-spell-charm-animal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 魅惑怪物 | pf1e-spell-charm-monster | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 群体魅惑怪物 | pf1e-spell-charm-monster-mass | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 魅惑人类 | pf1e-spell-charm-person | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 冻寒金属 | pf1e-spell-chill-metal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 寒冷之触 | pf1e-spell-chill-touch | 数值或状态 | 辅助 | 每级一次接触。不死生物改为意志对惊慌。释放其他法术或不再保留接触时请解除续用。 |
| 死亡法阵 | pf1e-spell-circle-of-death | 检定、范围或计时 | 辅助 | 辅助定位初始范围，按强韧豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 锐耳术/鹰眼术 | pf1e-spell-clairaudience-clairvoyance | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 金刚拳 | pf1e-spell-clenched-fist | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 混沌披风 | pf1e-spell-cloak-of-chaos | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 克隆术 | pf1e-spell-clone | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 死云术 | pf1e-spell-cloudkill | 数值或状态 | 辅助 | 只选活物。≤3 HD 即死，4–6 HD 强韧失败即死、成功受 1d4 体质伤害，更高 HD 成功减半。原文 6 HD 重叠，此处归前组。每轮按云雾新位置续用。 |
| 彩喷射 | pf1e-spell-color-spray | 数值或状态 | 辅助 | 按生命骰分段计算昏迷、倒地、目盲和震慑。无视觉和影响心灵免疫请核实。 |
| 命令术 | pf1e-spell-command | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 命令植物 | pf1e-spell-command-plants | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 命令死灵 | pf1e-spell-command-undead | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 高等命令术 | pf1e-spell-command-greater | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 通神术 | pf1e-spell-commune | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 问道自然 | pf1e-spell-commune-with-nature | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 通晓语言 | pf1e-spell-comprehend-languages | 检定、范围或计时 | 辅助 | 自动计时。观察与语言信息由 GM 揭示。 |
| 困惑术 | pf1e-spell-confusion | 数值或状态 | 辅助 | 标记困惑。回合开始时的具体行为、被攻击后的反应由 GM 判定。 |
| 次等困惑术 | pf1e-spell-confusion-lesser | 数值或状态 | 辅助 | 标记困惑。回合开始时的具体行为、被攻击后的反应由 GM 判定。 |
| 祝圣术 | pf1e-spell-consecrate | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 异界探知 | pf1e-spell-contact-other-plane | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 疫病术 | pf1e-spell-contagion | 检定、范围或计时 | 辅助 | 按强韧豁免无效检定，非自愿目标需先接触命中。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 触发术 | pf1e-spell-contingency | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 不灭明焰 | pf1e-spell-continual-flame | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 操控植物 | pf1e-spell-control-plants | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 操控死灵 | pf1e-spell-control-undead | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 操纵水位 | pf1e-spell-control-water | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 操控天气 | pf1e-spell-control-weather | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 操纵风相 | pf1e-spell-control-winds | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 造粮术 | pf1e-spell-create-food-and-water | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 唤起高等死灵 | pf1e-spell-create-greater-undead | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 唤起死灵 | pf1e-spell-create-undead | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 造水术 | pf1e-spell-create-water | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 漫天虫蚀 | pf1e-spell-creeping-doom | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 极度绝望 | pf1e-spell-crushing-despair | 数值或状态 | 辅助 | 自动扣除攻击、武器伤害、豁免和技能。属性检定另计。 |
| 粉碎掌 | pf1e-spell-crushing-hand | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 治疗致命伤 | pf1e-spell-cure-critical-wounds | 数值或状态 | 辅助 | 按生物类型判定正负能量。无类型默认活物，特殊亲和与豁免例外请核对。 |
| 群体治疗致命伤 | pf1e-spell-cure-critical-wounds-mass | 数值或状态 | 辅助 | 按生物类型判定正负能量。无类型默认活物，特殊亲和与豁免例外请核对。 |
| 群体治疗轻伤 | pf1e-spell-cure-light-wounds-mass | 数值或状态 | 辅助 | 按生物类型判定正负能量。无类型默认活物，特殊亲和与豁免例外请核对。 |
| 治疗中伤 | pf1e-spell-cure-moderate-wounds | 数值或状态 | 辅助 | 按生物类型判定正负能量。无类型默认活物，特殊亲和与豁免例外请核对。 |
| 群体治疗中伤 | pf1e-spell-cure-moderate-wounds-mass | 数值或状态 | 辅助 | 按生物类型判定正负能量。无类型默认活物，特殊亲和与豁免例外请核对。 |
| 治疗重伤 | pf1e-spell-cure-serious-wounds | 数值或状态 | 辅助 | 按生物类型判定正负能量。无类型默认活物，特殊亲和与豁免例外请核对。 |
| 群体治疗重伤 | pf1e-spell-cure-serious-wounds-mass | 数值或状态 | 辅助 | 按生物类型判定正负能量。无类型默认活物，特殊亲和与豁免例外请核对。 |
| 诅咒邪水 | pf1e-spell-curse-water | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 舞光术 | pf1e-spell-dancing-lights | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 黑暗术 | pf1e-spell-darkness | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 黑暗视觉 | pf1e-spell-darkvision | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 昼明术 | pf1e-spell-daylight | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 怪物晕眩术 | pf1e-spell-daze-monster | 数值或状态 | 辅助 | 请核实活物及重复生效限制。 |
| 死亡丧钟 | pf1e-spell-death-knell | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，非自愿目标需先接触命中。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 防死结界 | pf1e-spell-death-ward | 数值或状态 | 辅助 | 自动计时。自动免疫已标记的负能量，抵御死亡效果豁免 +4 士气。负向等级与原本无豁免的效果请核对。 |
| 观命术 | pf1e-spell-deathwatch | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 深度睡眠 | pf1e-spell-deep-slumber | 数值或状态 | 辅助 | 按生命骰从低到高、同骰优先靠近落点，最多 10 HD。受伤后自动唤醒，人为唤醒请移除睡眠。 |
| 深幽黑暗术 | pf1e-spell-deeper-darkness | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 减缓毒发 | pf1e-spell-delay-poison | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 延迟爆裂火球 | pf1e-spell-delayed-blast-fireball | 数值或状态 | 辅助 | 按立即引爆结算。选择延迟时请等到引爆轮再确认。 |
| 短讯暗示 | pf1e-spell-demand | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 亵渎术 | pf1e-spell-desecrate | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 灰飞烟灭 | pf1e-spell-destruction | 数值或状态 | 辅助 | 请先核对死亡效果免疫，目标死亡时由 GM 处理遗体。 |
| 侦测动植物 | pf1e-spell-detect-animals-or-plants | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 侦测混乱 | pf1e-spell-detect-chaos | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 侦测邪恶 | pf1e-spell-detect-evil | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 侦测善良 | pf1e-spell-detect-good | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 侦测秩序 | pf1e-spell-detect-law | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 侦测毒性 | pf1e-spell-detect-poison | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 侦测探知 | pf1e-spell-detect-scrying | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 侦测密门 | pf1e-spell-detect-secret-doors | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 侦测陷阱 | pf1e-spell-detect-snares-and-pits | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 侦测思想 | pf1e-spell-detect-thoughts | 检定、范围或计时 | 辅助 | 辅助定位初始范围，按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 侦测死灵 | pf1e-spell-detect-undead | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 律言 | pf1e-spell-dictum | 数值或状态 | 辅助 | 按已登记的阵营与生命骰累积效果，共用一次意志豁免。即死以独立状态记录。原属位面、驱逐和特殊免疫请核对。 |
| 次元锚 | pf1e-spell-dimensional-anchor | 检定、范围或计时 | 辅助 | 记录持续时间，远程接触检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 次元锁 | pf1e-spell-dimensional-lock | 检定、范围或计时 | 辅助 | 辅助定位初始范围。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 植物凋零 | pf1e-spell-diminish-plants | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 辨识谎言 | pf1e-spell-discern-lies | 检定、范围或计时 | 辅助 | 按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 感知位置 | pf1e-spell-discern-location | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 易容术 | pf1e-spell-disguise-self | 数值或状态 | 辅助 | 用于改变外形的易容检定。幻觉互动与识破由 GM 裁定。 |
| 驱逐术 | pf1e-spell-dismissal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 反制混乱 | pf1e-spell-dispel-chaos | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 反制邪恶 | pf1e-spell-dispel-evil | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 反制善良 | pf1e-spell-dispel-good | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 反制秩序 | pf1e-spell-dispel-law | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 高等解除魔法 | pf1e-spell-dispel-magic-greater | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 移位术 | pf1e-spell-displacement | 数值或状态 | 辅助 | 自动计时。自动检定 50% 失手率，特殊感官与叠加例外由 GM 核对。 |
| 打击死灵 | pf1e-spell-disrupt-undead | 数值或状态 | 辅助 | 请仅选择不死生物。 |
| 毁灭武器 | pf1e-spell-disrupting-weapon | 数值或状态 | 辅助 | 先选择持有者，再选择武器。命中不超过 CL 的不死生物后追加意志，失败即摧毁。 |
| 预言术 | pf1e-spell-divination | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 神恩 | pf1e-spell-divine-favor | 数值或状态 | 自动 | — |
| 神能 | pf1e-spell-divine-power | 数值或状态 | 辅助 | 自动处理命中、武器伤害、力量技能、临时生命与额外攻击。独立力量检定另计。 |
| 支配动物 | pf1e-spell-dominate-animal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 支配怪物 | pf1e-spell-dominate-monster | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 支配人类 | pf1e-spell-dominate-person | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 丧志术 | pf1e-spell-doom | 数值或状态 | 辅助 | 战栗的命中、技能和豁免减值自动生效。请确认目标为活物。 |
| 托梦术 | pf1e-spell-dream | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 鹰之威仪 | pf1e-spell-eagles-splendor | 数值或状态 | 自动 | — |
| 群体鹰之威仪 | pf1e-spell-eagles-splendor-mass | 数值或状态 | 自动 | — |
| 地震术 | pf1e-spell-earthquake | 数值或状态 | 辅助 | 选择地形。坍塌或落石可由 GM 启用地形破坏，范围内变为废墟。开阔地面另掷裂缝概率和反射。掩埋、溺水和逃出由 GM 处理。 |
| 元素形态 I | pf1e-spell-elemental-body-i | 数值或状态 | 辅助 | 选择新形态并确认受术者同意替换旧形态。自动换算体型、属性、天生护甲和装备。特殊肢体、天生武器和形态特有能力请核对。 |
| 元素形态 II | pf1e-spell-elemental-body-ii | 数值或状态 | 辅助 | 选择新形态并确认受术者同意替换旧形态。自动换算体型、属性、天生护甲和装备。特殊肢体、天生武器和形态特有能力请核对。 |
| 元素形态 III | pf1e-spell-elemental-body-iii | 数值或状态 | 辅助 | 选择新形态并确认受术者同意替换旧形态。自动换算体型、属性、天生护甲和装备。特殊肢体、天生武器和形态特有能力请核对。 |
| 元素形态 IV | pf1e-spell-elemental-body-iv | 数值或状态 | 辅助 | 选择新形态并确认受术者同意替换旧形态。自动换算体型、属性、天生护甲和装备。特殊肢体、天生武器和形态特有能力请核对。 |
| 元素集群 | pf1e-spell-elemental-swarm | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 忍受环境 | pf1e-spell-endure-elements | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 吸能术 | pf1e-spell-energy-drain | 数值或状态 | 辅助 | 不死生物改为每级 5 点临时 HP，持续 1 小时。24 小时后须逐级强韧判定，GM 决定经过一天时将失败的层数转为永久。 |
| 弱能术 | pf1e-spell-enervation | 数值或状态 | 辅助 | 不死生物改为每级 5 点临时 HP，持续 1 小时。暂时负向等级每施法等级持续 1 小时，至多 15 小时。 |
| 变巨术 | pf1e-spell-enlarge-person | 数值或状态 | 辅助 | 限类人生物。修正体型、属性、触及、武器骰、攻击、AC 与战技。请检查可用空间，必要时调整棋子占地。 |
| 群体变巨术 | pf1e-spell-enlarge-person-mass | 数值或状态 | 辅助 | 限类人生物。修正体型、属性、触及、武器骰、攻击、AC 与战技。请检查可用空间，必要时调整棋子占地。 |
| 纠缠术 | pf1e-spell-entangle | 数值或状态 | 辅助 | 请确认有植物。后续移动、再次豁免、脱困和困难地形由 GM 处理。 |
| 注目术 | pf1e-spell-enthrall | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 熵光护盾 | pf1e-spell-entropic-shield | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 抹消术 | pf1e-spell-erase | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 幻化灵体 | pf1e-spell-ethereal-jaunt | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 同游灵界 | pf1e-spell-etherealness | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 脚底抹油 | pf1e-spell-expeditious-retreat | 数值或状态 | 自动 | — |
| 爆裂符文 | pf1e-spell-explosive-runes | 数值或状态 | 辅助 | 触发时选择符文位置。按 5 尺内可阅读者无豁免，其他人反射减半。物体损伤及阅读权限请核对。 |
| 摄心目光 | pf1e-spell-eyebite | 检定、范围或计时 | 辅助 | 按强韧豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 鬼斧神工 | pf1e-spell-fabricate | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 妖火 | pf1e-spell-faerie-fire | 检定、范围或计时 | 辅助 | 辅助定位初始范围。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 虚假生命 | pf1e-spell-false-life | 数值或状态 | 自动 | — |
| 虚假景象 | pf1e-spell-false-vision | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 恐惧术 | pf1e-spell-fear | 数值或状态 | 辅助 | 失败恐慌，成功战栗 1 轮。请核对活物、逃离路线及掉落物品。 |
| 羽落术 | pf1e-spell-feather-fall | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 弱智术 | pf1e-spell-feeblemind | 检定、范围或计时 | 辅助 | 按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 寻找陷阱 | pf1e-spell-find-traps | 数值或状态 | 辅助 | 施法者等级的一半，最高 +10。进入 10 尺范围时可使用发现陷阱检定。 |
| 寻找捷径 | pf1e-spell-find-the-path | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 死亡一指 | pf1e-spell-finger-of-death | 数值或状态 | 辅助 | 请先核对死亡效果免疫。 |
| 火种术 | pf1e-spell-fire-seeds | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 火焰护盾 | pf1e-spell-fire-shield | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 火焰风暴 | pf1e-spell-fire-storm | 数值或状态 | 辅助 | 选出塑形区域中的生物，共用伤害骰。失败者每轮 4d6 火焰，整轮动作通过 DC 20 反射灭火后请移除状态。 |
| 火焰陷阱 | pf1e-spell-fire-trap | 数值或状态 | 辅助 | 在触发时以物体为中心结算，预先布置、排除和豁免条件请核对。 |
| 火焰箭 | pf1e-spell-flame-arrow | 数值或状态 | 辅助 | 先选择持有者，再选择武器。弹药按所选武器记录，耗尽或转交时请解除。 |
| 火焰刀 | pf1e-spell-flame-blade | 数值或状态 | 辅助 | 近战接触，不加力量伤害。每级 1 分钟内可反复攻击，行动次数和引燃物品由 GM 核对。 |
| 焰击术 | pf1e-spell-flame-strike | 数值或状态 | 辅助 | 按地面投影结算，半数伤害来自神力。请核对柱体内的高度。 |
| 炽焰法球 | pf1e-spell-flaming-sphere | 数值或状态 | 辅助 | 每轮选择球体碰到的生物，路径与障碍物请核对。 |
| 闪光术 | pf1e-spell-flare | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 石化术 | pf1e-spell-flesh-to-stone | 数值或状态 | 辅助 | 确认目标为血肉之躯。石像损伤与恢复另行裁定。 |
| 浮碟术 | pf1e-spell-floating-disk | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 云雾术 | pf1e-spell-fog-cloud | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 禁制术 | pf1e-spell-forbiddance | 数值或状态 | 辅助 | 选择此次进入结界者。按与施法者的阵营差异结算，口令、位面移动与区域边界请核对。 |
| 力场监牢 | pf1e-spell-forcecage | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 飞击掌 | pf1e-spell-forceful-hand | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 预警术 | pf1e-spell-foresight | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 巨龙形态 I | pf1e-spell-form-of-the-dragon-i | 数值或状态 | 辅助 | 选择新形态并确认受术者同意替换旧形态。自动换算体型、属性、天生护甲和装备。特殊肢体、天生武器和形态特有能力请核对。 |
| 巨龙形态 II | pf1e-spell-form-of-the-dragon-ii | 数值或状态 | 辅助 | 选择新形态并确认受术者同意替换旧形态。自动换算体型、属性、天生护甲和装备。特殊肢体、天生武器和形态特有能力请核对。 |
| 巨龙形态 III | pf1e-spell-form-of-the-dragon-iii | 数值或状态 | 辅助 | 选择新形态并确认受术者同意替换旧形态。自动换算体型、属性、天生护甲和装备。特殊肢体、天生武器和形态特有能力请核对。 |
| 狐之狡黠 | pf1e-spell-foxs-cunning | 数值或状态 | 自动 | — |
| 群体狐之狡黠 | pf1e-spell-foxs-cunning-mass | 数值或状态 | 自动 | — |
| 解锢术 | pf1e-spell-freedom | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 行动自如 | pf1e-spell-freedom-of-movement | 检定、范围或计时 | 辅助 | 自动计时。移动方式、高度和体型限制由 GM 处理。 |
| 冰封法球 | pf1e-spell-freezing-sphere | 数值或状态 | 辅助 | 结算立即爆发。水系亚种改用 d8 并恍惚 1d4 轮，延迟投掷与水面结冰请核对。 |
| 气化形体 | pf1e-spell-gaseous-form | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 异界之门 | pf1e-spell-gate | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 次等指使术 | pf1e-spell-geas-lesser | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 指使术 | pf1e-spell-geas-quest | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 遗体防腐 | pf1e-spell-gentle-repose | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 幻音术 | pf1e-spell-ghost-sound | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 食尸鬼之触 | pf1e-spell-ghoul-touch | 数值或状态 | 辅助 | 限活的类人生物。周围生物的恶臭豁免与恶心另判。 |
| 巨人形态 I | pf1e-spell-giant-form-i | 数值或状态 | 辅助 | 选择新形态并确认受术者同意替换旧形态。自动换算体型、属性、天生护甲和装备。特殊肢体、天生武器和形态特有能力请核对。 |
| 巨人形态 II | pf1e-spell-giant-form-ii | 数值或状态 | 辅助 | 选择新形态并确认受术者同意替换旧形态。自动换算体型、属性、天生护甲和装备。特殊肢体、天生武器和形态特有能力请核对。 |
| 巨虫术 | pf1e-spell-giant-vermin | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 花言巧语 | pf1e-spell-glibness | 数值或状态 | 辅助 | 仅在使人相信谎言时使用。识破谎言的魔法对抗另计。 |
| 闪光尘 | pf1e-spell-glitterdust | 数值或状态 | 辅助 | 意志失败目盲，每轮末可再豁免。显形和潜行惩罚由 GM 处理。 |
| 法术无效结界 | pf1e-spell-globe-of-invulnerability | 数值或状态 | 辅助 | 以施法时位置为固定中心，半径 10 尺内按法术有效环级阻挡新效果。跨层、区域边界和解除由 GM 核对。 |
| 次等法术无效结界 | pf1e-spell-globe-of-invulnerability-lesser | 数值或状态 | 辅助 | 以施法时位置为固定中心，半径 10 尺内按法术有效环级阻挡新效果。跨层、区域边界和解除由 GM 核对。 |
| 守卫刻文 | pf1e-spell-glyph-of-warding | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 高等守卫刻文 | pf1e-spell-glyph-of-warding-greater | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 强大希望 | pf1e-spell-good-hope | 数值或状态 | 辅助 | 仅影响活物。属性检定的 +2 士气加值由 GM 处理。 |
| 神莓 | pf1e-spell-goodberry | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 擒拿掌 | pf1e-spell-grasping-hand | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 铜墙铁壁 | pf1e-spell-guards-and-wards | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 神导术 | pf1e-spell-guidance | 数值或状态 | 辅助 | 自动计时。先选本次用途。攻击选项在下次攻击时自动消耗，选择豁免或技能时由 GM 在检定前套用 +1 表现并移除此标记。 |
| 造风术 | pf1e-spell-gust-of-wind | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 圣居 | pf1e-spell-hallow | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 幻景 | pf1e-spell-hallucinatory-terrain | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 死灵定身术 | pf1e-spell-halt-undead | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 重伤术 | pf1e-spell-harm | 数值或状态 | 辅助 | 伤害至少保留 1 点生命，意志成功减半。登记为不死生物时反转为医疗，特殊免疫请核对。 |
| 医疗术 | pf1e-spell-heal | 数值或状态 | 辅助 | 按生物类型判定正负能量。无类型默认活物，特殊亲和与豁免例外请核对。自动解除常见异常，同时恢复属性伤害。疾病与其他特殊效果由 GM 核对。 |
| 医疗坐骑 | pf1e-spell-heal-mount | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 群体医疗术 | pf1e-spell-heal-mass | 数值或状态 | 辅助 | 按生物类型判定正负能量。无类型默认活物，特殊亲和与豁免例外请核对。自动解除常见异常，同时恢复属性伤害。疾病与其他特殊效果由 GM 核对。 |
| 灼热金属 | pf1e-spell-heat-metal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 引导之手 | pf1e-spell-helping-hand | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 英雄宴 | pf1e-spell-heroes-feast | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 英雄气概 | pf1e-spell-heroism | 数值或状态 | 自动 | — |
| 高等英雄气概 | pf1e-spell-heroism-greater | 数值或状态 | 自动 | — |
| 动物无视术 | pf1e-spell-hide-from-animals | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 亡灵无视术 | pf1e-spell-hide-from-undead | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 狂笑术 | pf1e-spell-hideous-laughter | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 动物定身术 | pf1e-spell-hold-animal | 数值或状态 | 辅助 | 限动物。目标每轮可再豁免，成功后解除麻痹。 |
| 怪物定身术 | pf1e-spell-hold-monster | 数值或状态 | 辅助 | 请先确认目标为活物。目标每轮可重新豁免，成功后移除麻痹。 |
| 群体怪物定身术 | pf1e-spell-hold-monster-mass | 数值或状态 | 辅助 | 请先确认目标为活物。目标每轮可重新豁免，成功后移除麻痹。 |
| 人类定身术 | pf1e-spell-hold-person | 数值或状态 | 辅助 | 请先确认目标为类人生物。目标每轮可重新豁免，成功后移除麻痹。 |
| 群体人类定身术 | pf1e-spell-hold-person-mass | 数值或状态 | 辅助 | 请先确认目标为类人生物。目标每轮可重新豁免，成功后移除麻痹。 |
| 封门术 | pf1e-spell-hold-portal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 圣洁灵氲 | pf1e-spell-holy-aura | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 圣光击 | pf1e-spell-holy-smite | 数值或状态 | 辅助 | 按阵营分别结算。对立阵营附加状态，对立异界生物每级 1d6。中立者伤害减半。阵营缺失时跳过。 |
| 圣剑术 | pf1e-spell-holy-sword | 数值或状态 | 辅助 | 先选择持有者，再选择武器。按 +5 武器，对相反阵营额外 2d6。武器原属性、法阵与持有条件请核对。 |
| 圣言 | pf1e-spell-holy-word | 数值或状态 | 辅助 | 按已登记的阵营与生命骰累积效果，共用一次意志豁免。即死以独立状态记录。原属位面、驱逐和特殊免疫请核对。 |
| 凋死术 | pf1e-spell-horrid-wilting | 数值或状态 | 辅助 | 同组共用伤害骰，植物与登记水元素改用 d8。请核实特殊生物。 |
| 催眠图纹 | pf1e-spell-hypnotic-pattern | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 催眠术 | pf1e-spell-hypnotism | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 冰风暴 | pf1e-spell-ice-storm | 数值或状态 | 辅助 | 仅首次降雹造成伤害。视听与困难地形由 GM 跟踪，每等级 1 轮。 |
| 鉴定术 | pf1e-spell-identify | 数值或状态 | 辅助 | 限鉴定魔法物品。锥形区域、灵光和神器请核对。 |
| 迷幻手稿 | pf1e-spell-illusory-script | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 幻墙术 | pf1e-spell-illusory-wall | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 法术灌输 | pf1e-spell-imbue-with-spell-ability | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 内爆术 | pf1e-spell-implosion | 数值或状态 | 辅助 | 只选有实体的生物。每两级一轮，同一目标只能选择一次。专注中断请解除。 |
| 禁锢术 | pf1e-spell-imprisonment | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，非自愿目标需先接触命中。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 焚云术 | pf1e-spell-incendiary-cloud | 数值或状态 | 辅助 | 每轮按烟云移动后的位置续用，重新进行反射豁免。 |
| 造成致命伤 | pf1e-spell-inflict-critical-wounds | 数值或状态 | 辅助 | 按生物类型判定正负能量。无类型默认活物，特殊亲和与豁免例外请核对。 |
| 群体造成致命伤 | pf1e-spell-inflict-critical-wounds-mass | 数值或状态 | 辅助 | 按生物类型判定正负能量。无类型默认活物，特殊亲和与豁免例外请核对。 |
| 造成轻伤 | pf1e-spell-inflict-light-wounds | 数值或状态 | 辅助 | 按生物类型判定正负能量。无类型默认活物，特殊亲和与豁免例外请核对。 |
| 群体造成轻伤 | pf1e-spell-inflict-light-wounds-mass | 数值或状态 | 辅助 | 按生物类型判定正负能量。无类型默认活物，特殊亲和与豁免例外请核对。 |
| 造成中度伤 | pf1e-spell-inflict-moderate-wounds | 数值或状态 | 辅助 | 按生物类型判定正负能量。无类型默认活物，特殊亲和与豁免例外请核对。 |
| 群体造成中度伤 | pf1e-spell-inflict-moderate-wounds-mass | 数值或状态 | 辅助 | 按生物类型判定正负能量。无类型默认活物，特殊亲和与豁免例外请核对。 |
| 造成重伤 | pf1e-spell-inflict-serious-wounds | 数值或状态 | 辅助 | 按生物类型判定正负能量。无类型默认活物，特殊亲和与豁免例外请核对。 |
| 群体造成重伤 | pf1e-spell-inflict-serious-wounds-mass | 数值或状态 | 辅助 | 按生物类型判定正负能量。无类型默认活物，特殊亲和与豁免例外请核对。 |
| 精神错乱 | pf1e-spell-insanity | 数值或状态 | 辅助 | 标记困惑。回合开始时的具体行为、被攻击后的反应由 GM 判定。按法术要求解除。 |
| 疫病虫群 | pf1e-spell-insect-plague | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 即刻召唤 | pf1e-spell-instant-summons | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 护身掌 | pf1e-spell-interposing-hand | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 消除隐形 | pf1e-spell-invisibility-purge | 检定、范围或计时 | 辅助 | 自动计时。显形效果请另计。 |
| 隐形法球 | pf1e-spell-invisibility-sphere | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 群体隐形术 | pf1e-spell-invisibility-mass | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 钢筋铁骨 | pf1e-spell-iron-body | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 金刚木 | pf1e-spell-ironwood | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 迷舞 | pf1e-spell-irresistible-dance | 检定、范围或计时 | 辅助 | 按意志豁免部分生效检定，非自愿目标需先接触命中。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 跳跃术 | pf1e-spell-jump | 数值或状态 | 辅助 | 在特技中使用跳跃检定。按施法者等级 1／5／9 分档，其他用途不增加。 |
| 锐锋术 | pf1e-spell-keen-edge | 数值或状态 | 辅助 | 先选择持有者，再选择武器。重击威胁范围翻倍，与精通重击取一次。弹药按所选武器记录，耗尽或转交时请解除。 |
| 敲击术 | pf1e-spell-knock | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 指北术 | pf1e-spell-know-direction | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 通晓传奇 | pf1e-spell-legend-lore | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 浮空术 | pf1e-spell-levitate | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 有限祈愿术 | pf1e-spell-limited-wish | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 橡树守卫 | pf1e-spell-liveoak | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 生物定位术 | pf1e-spell-locate-creature | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 物品定位术 | pf1e-spell-locate-object | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 大步奔行 | pf1e-spell-longstrider | 数值或状态 | 自动 | — |
| 催眠曲 | pf1e-spell-lullaby | 数值或状态 | 辅助 | 睡眠效果豁免 −2。按专注结束时挂状态，提前中断时请移除。 |
| 法师之手 | pf1e-spell-mage-hand | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 法师裂解术 | pf1e-spell-mages-disjunction | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 法师忠犬 | pf1e-spell-mages-faithful-hound | 数值或状态 | 辅助 | 在第一次啮咬时结算。每轮一次。犬的位置、隐形优势与感知距离请核对。 |
| 法师回忆术 | pf1e-spell-mages-lucubration | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 法师豪宅 | pf1e-spell-mages-magnificent-mansion | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 法师密室 | pf1e-spell-mages-private-sanctum | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 法师之剑 | pf1e-spell-mages-sword | 数值或状态 | 辅助 | 每轮一次，CL ＋施法属性修正 ＋3 对 AC。请核实视线、指令及抗力成功时的消解。 |
| 魔法灵氲 | pf1e-spell-magic-aura | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 反混乱法阵 | pf1e-spell-magic-circle-against-chaos | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 反邪恶法阵 | pf1e-spell-magic-circle-against-evil | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 反善良法阵 | pf1e-spell-magic-circle-against-good | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 反秩序法阵 | pf1e-spell-magic-circle-against-law | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 魔牙术 | pf1e-spell-magic-fang | 数值或状态 | 辅助 | 先选择持有者，再选择武器。徒手和指定天生武器视为魔法。 |
| 高等魔牙术 | pf1e-spell-magic-fang-greater | 数值或状态 | 辅助 | 先选择持有者，再选择武器。徒手和指定天生武器视为魔法。也可选全部天生武器，每件只获得 +1。 |
| 魔魂壶 | pf1e-spell-magic-jar | 检定、范围或计时 | 辅助 | 按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 魔嘴 | pf1e-spell-magic-mouth | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 魔石术 | pf1e-spell-magic-stone | 数值或状态 | 辅助 | 按施法者投掷，计入 +1 增强；击中不死生物为 2d6+2。使用投石索或交给他人时请核对距离、攻击者和额外修正。 |
| 魔化防具 | pf1e-spell-magic-vestment | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 魔化武器 | pf1e-spell-magic-weapon | 数值或状态 | 辅助 | 先选择持有者，再选择武器。同类增强取高，武器视为魔法。精制品或武器面板已计入的加值请核对。 |
| 高等魔化武器 | pf1e-spell-magic-weapon-greater | 数值或状态 | 辅助 | 先选择持有者，再选择武器。同类增强取高，武器视为魔法。精制品或武器面板已计入的加值请核对。弹药按所选武器记录，耗尽或转交时请解除。 |
| 强效造物术 | pf1e-spell-major-creation | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 强效幻影 | pf1e-spell-major-image | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 完全修复术 | pf1e-spell-make-whole | 数值或状态 | 辅助 | 选择需要修理的构装生物。物品耐久、魔法属性与已摧毁物品是否可修复由 GM 处理。 |
| 审判烙印 | pf1e-spell-mark-of-justice | 检定、范围或计时 | 辅助 | 记录至手动解除。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 迷宫术 | pf1e-spell-maze | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 融身入石 | pf1e-spell-meld-into-stone | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 修复术 | pf1e-spell-mending | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 传讯术 | pf1e-spell-message | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 流星爆 | pf1e-spell-meteor-swarm | 数值或状态 | 辅助 | 默认四颗同一落点，也可分别固定坐标或选直击目标。直击未中按目标中心近似最近角。分别豁免，合计火焰伤害只扣一次抗力。GM 可启用地形破坏，各落点范围变为废墟。 |
| 心灵迷雾 | pf1e-spell-mind-fog | 数值或状态 | 辅助 | 意志失败时扣除意志豁免。雾中维持、离开后剩余 2d6 轮和感知检定请核对。 |
| 次级造物术 | pf1e-spell-minor-creation | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 弱效幻影 | pf1e-spell-minor-image | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 神迹术 | pf1e-spell-miracle | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 海市蜃楼 | pf1e-spell-mirage-arcana | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 误导术 | pf1e-spell-misdirection | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 假象术 | pf1e-spell-mislead | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 强记术 | pf1e-spell-mnemonic-enhancer | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 篡改记忆 | pf1e-spell-modify-memory | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录至手动解除。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 片刻预知 | pf1e-spell-moment-of-prescience | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 坐骑术 | pf1e-spell-mount | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 地动术 | pf1e-spell-move-earth | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 中和毒性 | pf1e-spell-neutralize-poison | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 梦魇 | pf1e-spell-nightmare | 数值或状态 | 辅助 | 同场景目标按普通难度结算。熟悉度与联系物修正、睡眠和次日恢复请核对。 |
| 回避侦测 | pf1e-spell-nondetection | 检定、范围或计时 | 辅助 | 自动计时。材料与对抗检定由 GM 处理。 |
| 遮蔽物品 | pf1e-spell-obscure-object | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 隐雾术 | pf1e-spell-obscuring-mist | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 开关术 | pf1e-spell-open-close | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 秩序之怒 | pf1e-spell-orders-wrath | 数值或状态 | 辅助 | 按阵营分别结算。对立阵营附加状态，对立异界生物每级 1d6。中立者伤害减半。阵营缺失时跳过。 |
| 翱翔天际 | pf1e-spell-overland-flight | 数值或状态 | 辅助 | 允许飞行。负重、旅程和高度请核对。 |
| 枭之睿智 | pf1e-spell-owls-wisdom | 数值或状态 | 自动 | — |
| 群体枭之睿智 | pf1e-spell-owls-wisdom-mass | 数值或状态 | 自动 | — |
| 行踪无迹 | pf1e-spell-pass-without-trace | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 穿墙术 | pf1e-spell-passwall | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 魔法恒定术 | pf1e-spell-permanency | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 永恒幻影 | pf1e-spell-permanent-image | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 长驻幻影 | pf1e-spell-persistent-image | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 魅影杀手 | pf1e-spell-phantasmal-killer | 数值或状态 | 辅助 | 意志失败再掷强韧。即死以独立状态记录。反射幻象、恐惧免疫及属性损伤恢复请核对。 |
| 魅影驹 | pf1e-spell-phantom-steed | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 魅影陷阱 | pf1e-spell-phantom-trap | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 相位门 | pf1e-spell-phase-door | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 异界盟友 | pf1e-spell-planar-ally | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 高等异界盟友 | pf1e-spell-planar-ally-greater | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 次等异界盟友 | pf1e-spell-planar-ally-lesser | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 异界誓缚 | pf1e-spell-planar-binding | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 高等异界誓缚 | pf1e-spell-planar-binding-greater | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 次等异界誓缚 | pf1e-spell-planar-binding-lesser | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 异界传送 | pf1e-spell-plane-shift | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 植物滋长 | pf1e-spell-plant-growth | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 植物形态 I | pf1e-spell-plant-shape-i | 数值或状态 | 辅助 | 选择新形态并确认受术者同意替换旧形态。自动换算体型、属性、天生护甲和装备。特殊肢体、天生武器和形态特有能力请核对。 |
| 植物形态 II | pf1e-spell-plant-shape-ii | 数值或状态 | 辅助 | 选择新形态并确认受术者同意替换旧形态。自动换算体型、属性、天生护甲和装备。特殊肢体、天生武器和形态特有能力请核对。 |
| 植物形态 III | pf1e-spell-plant-shape-iii | 数值或状态 | 辅助 | 选择新形态并确认受术者同意替换旧形态。自动换算体型、属性、天生护甲和装备。特殊肢体、天生武器和形态特有能力请核对。 |
| 毒击术 | pf1e-spell-poison | 数值或状态 | 辅助 | 首轮起最多六次体质伤害，每轮强韧成功即结束。特殊体质和中毒免疫请核对。 |
| 极冰射线 | pf1e-spell-polar-ray | 数值或状态 | 辅助 | 另吸取 1d4 敏捷。吸取不随休息恢复。 |
| 变形术 | pf1e-spell-polymorph | 数值或状态 | 辅助 | 选择新形态并确认受术者同意替换旧形态。自动换算体型、属性、天生护甲和装备。特殊肢体、天生武器和形态特有能力请核对。 |
| 变形万物 | pf1e-spell-polymorph-any-object | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 高等变形术 | pf1e-spell-polymorph-greater | 数值或状态 | 辅助 | 选择新形态并确认受术者同意替换旧形态。自动换算体型、属性、天生护甲和装备。特殊肢体、天生武器和形态特有能力请核对。 |
| 真言术:盲 | pf1e-spell-power-word-blind | 数值或状态 | 辅助 | 按当前生命分档，50 或更低持续至解除，51–100 为 1d4+1 分钟，101–200 为 1d4+1 轮。请核实心灵免疫。 |
| 真言术:震 | pf1e-spell-power-word-stun | 数值或状态 | 辅助 | 按当前生命分档，最多震慑 4d4 轮。请核实心灵免疫。 |
| 祈祷术 | pf1e-spell-prayer | 数值或状态 | 自动 | — |
| 魔法伎俩 | pf1e-spell-prestidigitation | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 虹光法球 | pf1e-spell-prismatic-sphere | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 虹光法墙 | pf1e-spell-prismatic-wall | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 燃火术 | pf1e-spell-produce-flame | 数值或状态 | 辅助 | 首次攻击时结算。每击缩短 1 分钟，续用时可切换攻击方式。 |
| 预置幻影 | pf1e-spell-programmed-image | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 投影术 | pf1e-spell-project-image | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 防护箭矢 | pf1e-spell-protection-from-arrows | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 防护混乱 | pf1e-spell-protection-from-chaos | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 防护能量伤害 | pf1e-spell-protection-from-energy | 数值或状态 | 辅助 | 选择能量。先消耗吸收额度，再适用抗力。手动扣血请填写减免后的数值。 |
| 防护善良 | pf1e-spell-protection-from-good | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 防护秩序 | pf1e-spell-protection-from-law | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 防护法术 | pf1e-spell-protection-from-spells | 数值或状态 | 辅助 | 自动计时。对抗法术时豁免 +8 抗力。类法术能力、材料与接触范围请核对。 |
| 窥视魔眼 | pf1e-spell-prying-eyes | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 高等窥视魔眼 | pf1e-spell-prying-eyes-greater | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 净化食粮 | pf1e-spell-purify-food-and-drink | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 烟火术 | pf1e-spell-pyrotechnics | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 灭火术 | pf1e-spell-quench | 数值或状态 | 辅助 | 只选火系亚种。扑灭火焰、解除检定和魔法物品请另行处理。 |
| 狂暴术 | pf1e-spell-rage | 数值或状态 | 辅助 | 限自愿活物。按每三级一个目标计时，结束专注后继续生效的时间与行动限制由 GM 核对。 |
| 虹彩图纹 | pf1e-spell-rainbow-pattern | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 死者复活 | pf1e-spell-raise-dead | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 衰弱射线 | pf1e-spell-ray-of-enfeeblement | 数值或状态 | 辅助 | 命中后力量减值 1d6 + 每两级 1（最多 +5），强韧减半。同法术只取最重减值，最低力量 1。 |
| 力竭射线 | pf1e-spell-ray-of-exhaustion | 数值或状态 | 辅助 | 命中后强韧成功改为疲乏。原已疲乏者仍力竭，免疫由 GM 核对。 |
| 阅读魔法 | pf1e-spell-read-magic | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 动物缩小术 | pf1e-spell-reduce-animal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 缩小术 | pf1e-spell-reduce-person | 数值或状态 | 辅助 | 限类人生物。修正体型、属性、触及、武器骰、攻击、AC 与战技。请检查可用空间，必要时调整棋子占地。 |
| 群体缩小术 | pf1e-spell-reduce-person-mass | 数值或状态 | 辅助 | 限类人生物。修正体型、属性、触及、武器骰、攻击、AC 与战技。请检查可用空间，必要时调整棋子占地。 |
| 脱身术 | pf1e-spell-refuge | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 再生术 | pf1e-spell-regenerate | 数值或状态 | 辅助 | 自动回复生命、非致命伤害、疲乏和力竭。肢体生长时间、目标资格请核对。 |
| 转生术 | pf1e-spell-reincarnate | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 移除目盲/耳聋 | pf1e-spell-remove-blindness-deafness | 数值或状态 | 辅助 | 目标同时目盲和耳聋时需选一项，默认先解除目盲。 |
| 移除诅咒 | pf1e-spell-remove-curse | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 移除疾病 | pf1e-spell-remove-disease | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 移除恐惧 | pf1e-spell-remove-fear | 数值或状态 | 辅助 | 压制恐惧减值，给予抗恐惧豁免 +4 士气加值。逃离和反制例外请核对。 |
| 移除麻痹 | pf1e-spell-remove-paralysis | 数值或状态 | 辅助 | 自动解除单个目标的麻痹。多目标时改由 GM 裁定额外豁免。 |
| 驱离金石 | pf1e-spell-repel-metal-or-stone | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 驱离害虫 | pf1e-spell-repel-vermin | 检定、范围或计时 | 辅助 | 辅助定位初始范围。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 驱离木材 | pf1e-spell-repel-wood | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 排斥术 | pf1e-spell-repulsion | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 弹力法球 | pf1e-spell-resilient-sphere | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 抵抗能量伤害 | pf1e-spell-resist-energy | 数值或状态 | 辅助 | 选择一种能量，自动计算角色抗力。先消耗防护能量伤害的额度，装备保护请核对。 |
| 提升抗力 | pf1e-spell-resistance | 数值或状态 | 自动 | — |
| 复原术 | pf1e-spell-restoration | 数值或状态 | 辅助 | 解除所有属性伤害和所选属性的吸取，默认解除暂时负向等级。改选永久负向 −1 时请核对每周限制和材料。 |
| 高等复原术 | pf1e-spell-restoration-greater | 数值或状态 | 辅助 | 解除属性伤害、吸取、法术减值、负向等级、困惑和疲劳。特殊精神效果和材料请核对。 |
| 次等复原术 | pf1e-spell-restoration-lesser | 数值或状态 | 辅助 | 选择一项属性，治疗 1d4 伤害或解除对应法术减值。另去除疲乏或使力竭降为疲乏。特殊诅咒请另行裁定。 |
| 复生术 | pf1e-spell-resurrection | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 反重力 | pf1e-spell-reverse-gravity | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 正气如虹 | pf1e-spell-righteous-might | 数值或状态 | 辅助 | 体型增大一级。按引导方向获得伤害减免 5，15 级起提高到 10。空间和实际占地请核对。 |
| 魔绳术 | pf1e-spell-rope-trick | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 锈蚀爪 | pf1e-spell-rusting-grasp | 数值或状态 | 辅助 | 仅在攻击铁质生物时使用。物品腐蚀和盔甲破坏请另计。 |
| 圣域术 | pf1e-spell-sanctuary | 检定、范围或计时 | 辅助 | 记录防护时间。由尝试攻击者进行意志豁免，成功者对本次效果免疫。 |
| 恐吓术 | pf1e-spell-scare | 数值或状态 | 辅助 | 每 3 级一名不超过 5 HD 的活物。成功仅战栗 1 轮，逃离路线由 GM 处理。 |
| 闪光图纹 | pf1e-spell-scintillating-pattern | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 障幕 | pf1e-spell-screen | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 探知 | pf1e-spell-scrying | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 高等探知 | pf1e-spell-scrying-greater | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 塑声术 | pf1e-spell-sculpt-sound | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 灼热光辉 | pf1e-spell-searing-light | 数值或状态 | 辅助 | 按目标类型和亚种区分普通、构装体、不死生物与阳光易伤的不死生物。物品另计。 |
| 秘藏箱 | pf1e-spell-secret-chest | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 秘密文页 | pf1e-spell-secret-page | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 庇护所 | pf1e-spell-secure-shelter | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 识破隐形 | pf1e-spell-see-invisibility | 数值或状态 | 辅助 | 自动计时。观察与语言信息由 GM 揭示。 |
| 伪装术 | pf1e-spell-seeming | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 短讯术 | pf1e-spell-sending | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 蛇纹法印 | pf1e-spell-sepia-snake-sigil | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 隔离术 | pf1e-spell-sequester | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 阴魂咒法术 | pf1e-spell-shades | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 幽影咒法术 | pf1e-spell-shadow-conjuration | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 高等幽影咒法术 | pf1e-spell-shadow-conjuration-greater | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 幽影塑能术 | pf1e-spell-shadow-evocation | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 高等幽影塑能术 | pf1e-spell-shadow-evocation-greater | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 行影术 | pf1e-spell-shadow-walk | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间，非自愿目标需先接触命中。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 蔓生术 | pf1e-spell-shambler | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 形体变化 | pf1e-spell-shapechange | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 粉碎音波 | pf1e-spell-shatter | 检定、范围或计时 | 辅助 | 辅助定位初始范围。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 护卫他人 | pf1e-spell-shield-other | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 虔诚护盾 | pf1e-spell-shield-of-faith | 数值或状态 | 自动 | — |
| 秩序护盾 | pf1e-spell-shield-of-law | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 橡棍术 | pf1e-spell-shillelagh | 数值或状态 | 辅助 | 先选择持有者，再选择武器。尺寸伤害提高两级。仅用于自己持用的非魔法橡木武器。 |
| 电爪 | pf1e-spell-shocking-grasp | 数值或状态 | 辅助 | 对金属目标的 +3 接触加值请另计。 |
| 咆哮术 | pf1e-spell-shout | 数值或状态 | 辅助 | 自动结算耳聋和持续时间。晶体生物和易碎物单独裁定。 |
| 高等咆哮术 | pf1e-spell-shout-greater | 数值或状态 | 辅助 | 自动结算震慑和耳聋，强韧成功耳聋时间减半。晶体生物和物品另计。 |
| 缩物术 | pf1e-spell-shrink-item | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 沉默术 | pf1e-spell-silence | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 无声幻影 | pf1e-spell-silent-image | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 拟象术 | pf1e-spell-simulacrum | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 杀生术 | pf1e-spell-slay-living | 数值或状态 | 辅助 | 请确认目标为活物且不免疫死亡效果。 |
| 睡眠术 | pf1e-spell-sleep | 数值或状态 | 辅助 | 按生命骰从低到高、同骰优先靠近落点，最多 4 HD。受伤后自动唤醒，人为唤醒请移除睡眠。 |
| 雪风暴 | pf1e-spell-sleet-storm | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 缓慢术 | pf1e-spell-slow | 数值或状态 | 辅助 | 自动限制全回合攻击。请核对本轮只用移动或标准动作之一。 |
| 圈套术 | pf1e-spell-snare | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 柔石术 | pf1e-spell-soften-earth-and-stone | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 重雾术 | pf1e-spell-solid-fog | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 挑拨曲 | pf1e-spell-song-of-discord | 检定、范围或计时 | 辅助 | 辅助定位初始范围，按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 缚魂术 | pf1e-spell-soul-bind | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 音鸣爆 | pf1e-spell-sound-burst | 数值或状态 | 辅助 | 强韧只抵消震慑。无听觉目标请移除震慑。 |
| 动物交谈 | pf1e-spell-speak-with-animals | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 死者交谈 | pf1e-spell-speak-with-dead | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 植物交谈 | pf1e-spell-speak-with-plants | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 幽灵手 | pf1e-spell-spectral-hand | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 法术免疫 | pf1e-spell-spell-immunity | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 高等法术免疫 | pf1e-spell-spell-immunity-greater | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 法术抗力 | pf1e-spell-spell-resistance | 数值或状态 | 自动 | — |
| 法术反转 | pf1e-spell-spell-turning | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 储法杖 | pf1e-spell-spellstaff | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 蛛行术 | pf1e-spell-spider-climb | 数值或状态 | 辅助 | 攀爬速度 20 尺。表面材质与免检定条件请核对。 |
| 荆棘丛生 | pf1e-spell-spike-growth | 数值或状态 | 辅助 | 每通过 5 尺结算一次。受到伤害且反射失败时移速减半，治疗或急救后解除。飞行、地形和实际行进距离请核对。 |
| 刺石术 | pf1e-spell-spike-stones | 数值或状态 | 辅助 | 每通过 5 尺结算一次。受到伤害且反射失败时移速减半，治疗或急救后解除。飞行、地形和实际行进距离请核对。 |
| 灵能武器 | pf1e-spell-spiritual-weapon | 数值或状态 | 辅助 | 首次选择武器重击范围。首次或换目标只攻击一次，在后续轮继续攻击同一目标时按 BAB 连击。抗力成功时请解除法术。 |
| 雕像术 | pf1e-spell-statue | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 关照术 | pf1e-spell-status | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 臭云术 | pf1e-spell-stinking-cloud | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 塑石术 | pf1e-spell-stone-shape | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 石言术 | pf1e-spell-stone-tell | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 解除石化 | pf1e-spell-stone-to-flesh | 数值或状态 | 辅助 | 为已石化且通过存活检定的自愿目标解除石化。请先核实强韧 DC 15 与特殊材质。 |
| 复仇风暴 | pf1e-spell-storm-of-vengeance | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 暗示术 | pf1e-spell-suggestion | 检定、范围或计时 | 辅助 | 按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 群体暗示术 | pf1e-spell-suggestion-mass | 检定、范围或计时 | 辅助 | 按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 召唤乐器 | pf1e-spell-summon-instrument | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 召唤怪物 I | pf1e-spell-summon-monster-i | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 召唤怪物 II | pf1e-spell-summon-monster-ii | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 召唤怪物 III | pf1e-spell-summon-monster-iii | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 召唤怪物 IV | pf1e-spell-summon-monster-iv | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 召唤怪物 V | pf1e-spell-summon-monster-v | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 召唤怪物 VI | pf1e-spell-summon-monster-vi | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 召唤怪物 VII | pf1e-spell-summon-monster-vii | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 召唤怪物 VIII | pf1e-spell-summon-monster-viii | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 召唤怪物 IX | pf1e-spell-summon-monster-ix | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 召唤自然盟友 I | pf1e-spell-summon-natures-ally-i | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 召唤自然盟友 II | pf1e-spell-summon-natures-ally-ii | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 召唤自然盟友 III | pf1e-spell-summon-natures-ally-iii | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 召唤自然盟友 IV | pf1e-spell-summon-natures-ally-iv | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 召唤自然盟友 V | pf1e-spell-summon-natures-ally-v | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 召唤自然盟友 VI | pf1e-spell-summon-natures-ally-vi | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 召唤自然盟友 VII | pf1e-spell-summon-natures-ally-vii | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 召唤自然盟友 VIII | pf1e-spell-summon-natures-ally-viii | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 召唤自然盟友 IX | pf1e-spell-summon-natures-ally-ix | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 飞虫走兽 | pf1e-spell-summon-swarm | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 阳炎射线 | pf1e-spell-sunbeam | 数值或状态 | 辅助 | 每轮可选择一道射线，阳光摧毁和特殊光敏请核对。 |
| 死亡徽记 | pf1e-spell-symbol-of-death | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 恐惧徽记 | pf1e-spell-symbol-of-fear | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 摄魂徽记 | pf1e-spell-symbol-of-insanity | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 痛苦徽记 | pf1e-spell-symbol-of-pain | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 说服徽记 | pf1e-spell-symbol-of-persuasion | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 睡眠徽记 | pf1e-spell-symbol-of-sleep | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 震慑徽记 | pf1e-spell-symbol-of-stunning | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 衰弱徽记 | pf1e-spell-symbol-of-weakness | 数值或状态 | 辅助 | 触发时以徽记为中心结算。触发条件、持续期间新进入者、同调者由 GM 核对。 |
| 共振术 | pf1e-spell-sympathetic-vibration | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 共鸣术 | pf1e-spell-sympathy | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 心灵遥控 | pf1e-spell-telekinesis | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 灵动法球 | pf1e-spell-telekinetic-sphere | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 心灵连线 | pf1e-spell-telepathic-bond | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 物品传送术 | pf1e-spell-teleport-object | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 传送法阵 | pf1e-spell-teleportation-circle | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 永恒静滞 | pf1e-spell-temporal-stasis | 检定、范围或计时 | 辅助 | 按强韧豁免无效检定，记录至手动解除，非自愿目标需先接触命中。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 时间静止 | pf1e-spell-time-stop | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 避难小屋 | pf1e-spell-tiny-hut | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 巧言术 | pf1e-spell-tongues | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 疲乏之触 | pf1e-spell-touch-of-fatigue | 数值或状态 | 辅助 | 触摸命中后强韧失败则疲乏，对已疲乏者无效。请核对负能量免疫。 |
| 愚者之触 | pf1e-spell-touch-of-idiocy | 数值或状态 | 辅助 | 对活物的智力、感知、魅力同时减 1d6，最低 1。法术资格变化请核对。 |
| 转变术 | pf1e-spell-transformation | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 化铁为木 | pf1e-spell-transmute-metal-to-wood | 检定、范围或计时 | 辅助 | 辅助定位初始范围。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 化泥为石 | pf1e-spell-transmute-mud-to-rock | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 化石为泥 | pf1e-spell-transmute-rock-to-mud | 数值或状态 | 辅助 | 仅针对岩石顶棚塌落下方的生物。地表陷落与泥地移动需 GM 核对。 |
| 木遁术 | pf1e-spell-transport-via-plants | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 锢魂术 | pf1e-spell-trap-the-soul | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 树化术 | pf1e-spell-tree-shape | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 融身入林 | pf1e-spell-tree-stride | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 完全复生术 | pf1e-spell-true-resurrection | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 真知术 | pf1e-spell-true-seeing | 数值或状态 | 辅助 | 自动计时。120 尺内攻击可看穿镜像、朦胧、隐形和移位。场景的信息揭示由 GM 决定。 |
| 克敌机先 | pf1e-spell-true-strike | 数值或状态 | 辅助 | 自动计时。下一次攻击获得 +20 洞察并忽略隐蔽失手率，命中或失手都会消耗。若已到下回合结束，请移除。 |
| 亡灵归亡 | pf1e-spell-undeath-to-death | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 隐匿阵营 | pf1e-spell-undetectable-alignment | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 邪居 | pf1e-spell-unhallow | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 邪恶灵氲 | pf1e-spell-unholy-aura | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 邪影击 | pf1e-spell-unholy-blight | 数值或状态 | 辅助 | 按阵营分别结算。对立阵营附加状态，对立异界生物每级 1d6。中立者伤害减半。阵营缺失时跳过。 |
| 隐形仆役 | pf1e-spell-unseen-servant | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 吸血鬼之触 | pf1e-spell-vampiric-touch | 数值或状态 | 辅助 | 命中活物后，实际伤害转为施法者临时生命，不超过目标当前生命与体质之和，持续 600 战斗轮。 |
| 隐匿之纱 | pf1e-spell-veil | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 腹语术 | pf1e-spell-ventriloquism | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 恩赐 | pf1e-spell-virtue | 数值或状态 | 自动 | — |
| 灵视 | pf1e-spell-vision | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 女妖之嚎 | pf1e-spell-wail-of-the-banshee | 数值或状态 | 辅助 | 按距中心从近到远每级一名活物，排除施法者和耳聋者。请核实隔音条件。 |
| 火墙术 | pf1e-spell-wall-of-fire | 数值或状态 | 辅助 | 直墙最长每级 6 米。穿越与热侧 3、6 米内分组结算，不死生物伤害翻倍。专注后每级另 1 轮。环形、特殊抗力由 GM 裁定。手选续用与地图施法分开。 |
| 力墙术 | pf1e-spell-wall-of-force | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 冰墙术 | pf1e-spell-wall-of-ice | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 铁墙术 | pf1e-spell-wall-of-iron | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 石墙术 | pf1e-spell-wall-of-stone | 检定、范围或计时 | 辅助 | 地图施法生成永久石墙，挡路并遮挡视线。GM 确认岩石支撑、占位及受困者豁免。直墙上限每级 2.25 平方米，异形与加厚另裁定。 |
| 棘墙术 | pf1e-spell-wall-of-thorns | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 曲木术 | pf1e-spell-warp-wood | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 水中呼吸 | pf1e-spell-water-breathing | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 水面行走 | pf1e-spell-water-walk | 检定、范围或计时 | 辅助 | 自动计时。移动和对非自愿目标的豁免由 GM 处理。 |
| 力竭波 | pf1e-spell-waves-of-exhaustion | 数值或状态 | 辅助 | 仅影响活物，力竭持续到解除。 |
| 疲乏波 | pf1e-spell-waves-of-fatigue | 数值或状态 | 辅助 | 仅影响活物，疲乏持续到解除。 |
| 怪影杀手 | pf1e-spell-weird | 数值或状态 | 辅助 | 意志失败再掷强韧。即死以独立状态记录。反射幻象、恐惧免疫及属性损伤恢复请核对。 |
| 旋风术 | pf1e-spell-whirlwind | 数值或状态 | 辅助 | 大型或更小者反射失败受伤，中型或更小者另作反射。卷入后续用时自动受 1d8。移动、甩出、失控和跌落由 GM 处理。 |
| 风讯术 | pf1e-spell-whispering-wind | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 御风而行 | pf1e-spell-wind-walk | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 风墙术 | pf1e-spell-wind-wall | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 祈愿术 | pf1e-spell-wish | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 塑木术 | pf1e-spell-wood-shape | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 混沌真言 | pf1e-spell-word-of-chaos | 数值或状态 | 辅助 | 按已登记的阵营与生命骰累积效果，共用一次意志豁免。即死以独立状态记录。原属位面、驱逐和特殊免疫请核对。 |
| 回返真言 | pf1e-spell-word-of-recall | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 静默之域 | pf1e-spell-zone-of-silence | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 诚实之域 | pf1e-spell-zone-of-truth | 检定、范围或计时 | 辅助 | 辅助定位初始范围，按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 阿卡西构形 | pf1e-spell-akashic-form | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 分析灵氲 | pf1e-spell-analyze-aura | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 思维预读 | pf1e-spell-anticipate-thoughts | 检定、范围或计时 | 辅助 | 按意志豁免部分生效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 动物召来 | pf1e-spell-apport-animal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 物体召来 | pf1e-spell-apport-object | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 改写灵氲 | pf1e-spell-aura-alteration | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 烦厌术 | pf1e-spell-aversion | 检定、范围或计时 | 辅助 | 按意志豁免部分生效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 构装启蒙术 | pf1e-spell-awaken-construct | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 狂语乱言 | pf1e-spell-babble | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 二重分身 | pf1e-spell-bilocation | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 肾上腺素激增 | pf1e-spell-burst-of-adrenaline | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 洞察力激增 | pf1e-spell-burst-of-insight | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 呼唤魂魄 | pf1e-spell-call-spirit | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 安抚魂魄 | pf1e-spell-calm-spirit | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 肉体僵直 | pf1e-spell-catatonia | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 填写异能 | pf1e-spell-charge-object | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 认知妨碍 | pf1e-spell-cognitive-block | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 以太凝聚场 | pf1e-spell-condensed-ether | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 热诚蔓延 | pf1e-spell-contagious-zeal | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 塑造心像结界 | pf1e-spell-create-mindscape | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 高等塑造心像结界 | pf1e-spell-create-mindscape-greater | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 破旧伪装 | pf1e-spell-decrepit-disguise | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 既视感 | pf1e-spell-deja-vu | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 强索赠礼 | pf1e-spell-demand-offering | 检定、范围或计时 | 辅助 | 按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 侦测心像结界 | pf1e-spell-detect-mindscape | 检定、范围或计时 | 辅助 | 辅助定位初始范围，按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 侦测异能存在 | pf1e-spell-detect-psychic-significance | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 思维分割 | pf1e-spell-divide-mind | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 梦境会议 | pf1e-spell-dream-council | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 窥视梦境 | pf1e-spell-dream-scan | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 梦境旅行 | pf1e-spell-dream-travel | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 梦境远航 | pf1e-spell-dream-voyage | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 灵质喷发 | pf1e-spell-ectoplasmic-eruption | 检定、范围或计时 | 辅助 | 辅助定位初始范围。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 灵质捕网 | pf1e-spell-ectoplasmic-snare | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 自性鞭笞 I | pf1e-spell-ego-whip-i | 检定、范围或计时 | 辅助 | 按意志豁免部分生效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 自性鞭笞 II | pf1e-spell-ego-whip-ii | 检定、范围或计时 | 辅助 | 按意志豁免部分生效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 自性鞭笞 III | pf1e-spell-ego-whip-iii | 检定、范围或计时 | 辅助 | 按意志豁免部分生效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 自性鞭笞 IV | pf1e-spell-ego-whip-iv | 检定、范围或计时 | 辅助 | 按意志豁免部分生效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 自性鞭笞 V | pf1e-spell-ego-whip-v | 检定、范围或计时 | 辅助 | 按意志豁免部分生效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 情感障碍 | pf1e-spell-emotive-block | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 遮盖思想 | pf1e-spell-enshroud-thoughts | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 囚困魂魄 | pf1e-spell-entrap-spirit | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 抹除异能 | pf1e-spell-erase-impressions | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 灵界睡茧 | pf1e-spell-ethereal-envelope | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 灵界封禁 | pf1e-spell-ethereal-envelopment | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 灵界拳 | pf1e-spell-ethereal-fists | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 灵质刺阵 | pf1e-spell-etheric-shards | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 爆头 | pf1e-spell-explode-head | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 煽动恨意 | pf1e-spell-foster-hatred | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 鬼冥长鞭 | pf1e-spell-ghost-whip | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 墓穴之语 | pf1e-spell-grave-words | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 极化认知 | pf1e-spell-hypercognition | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 本我暗示 I | pf1e-spell-id-insinuation-i | 检定、范围或计时 | 辅助 | 按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 本我暗示 II | pf1e-spell-id-insinuation-ii | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 本我暗示 III | pf1e-spell-id-insinuation-iii | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 本我暗示 IV | pf1e-spell-id-insinuation-iv | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 虚妄植入术 | pf1e-spell-implant-false-reading | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 虚魂锁链 | pf1e-spell-incorporeal-chains | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 苦痛刑罚 | pf1e-spell-inflict-pain | 检定、范围或计时 | 辅助 | 按意志豁免部分生效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 群体苦痛刑罚 | pf1e-spell-inflict-pain-mass | 检定、范围或计时 | 辅助 | 按意志豁免部分生效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 异能宣战 | pf1e-spell-instigate-psychic-duel | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 智能壁垒 I | pf1e-spell-intellect-fortress-i | 检定、范围或计时 | 辅助 | 辅助定位初始范围。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 智能壁垒 II | pf1e-spell-intellect-fortress-ii | 检定、范围或计时 | 辅助 | 辅助定位初始范围。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 智能壁垒 III | pf1e-spell-intellect-fortress-iii | 检定、范围或计时 | 辅助 | 辅助定位初始范围。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 精神屏障 I | pf1e-spell-mental-barrier-i | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 精神屏障 II | pf1e-spell-mental-barrier-ii | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 精神屏障 III | pf1e-spell-mental-barrier-iii | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 精神屏障 IV | pf1e-spell-mental-barrier-iv | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 精神屏障 V | pf1e-spell-mental-barrier-v | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 脑力屏蔽 | pf1e-spell-mental-block | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 心像囚笼 | pf1e-spell-microcosm | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 精神质询 | pf1e-spell-mind-probe | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 换身术 | pf1e-spell-mind-swap | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 强效换身术 | pf1e-spell-mind-swap-major | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 心灵戳刺 I | pf1e-spell-mind-thrust-i | 数值或状态 | 辅助 | 请核实智力属性和心灵免疫。按选定的法术版本结算。 |
| 心灵戳刺 II | pf1e-spell-mind-thrust-ii | 数值或状态 | 辅助 | 请核实智力属性和心灵免疫。按选定的法术版本结算。 |
| 心灵戳刺 III | pf1e-spell-mind-thrust-iii | 数值或状态 | 辅助 | 请核实智力属性和心灵免疫。按选定的法术版本结算。 |
| 心灵戳刺 IV | pf1e-spell-mind-thrust-iv | 数值或状态 | 辅助 | 请核实智力属性和心灵免疫。按选定的法术版本结算。 |
| 心灵戳刺 V | pf1e-spell-mind-thrust-v | 数值或状态 | 辅助 | 请核实智力属性和心灵免疫。按选定的法术版本结算。 |
| 心灵戳刺 VI | pf1e-spell-mind-thrust-vi | 数值或状态 | 辅助 | 请核实智力属性和心灵免疫。按选定的法术版本结算。 |
| 讯息传递 | pf1e-spell-mindlink | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 心像门 | pf1e-spell-mindscape-door | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 心智擦除 | pf1e-spell-mindwipe | 数值或状态 | 辅助 | 两个暂时负向等级，每级一天。遗忘的法术和恢复由 GM 核对。 |
| 结点冲击 | pf1e-spell-node-of-blasting | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 物体占据术 | pf1e-spell-object-possession | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 高等物体占据术 | pf1e-spell-object-possession-greater | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 次等物体占据术 | pf1e-spell-object-possession-lesser | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 读取物体 | pf1e-spell-object-reading | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 恐惧梦魇 | pf1e-spell-oneiric-horror | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 高等恐惧梦魇 | pf1e-spell-oneiric-horror-greater | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 狂乱偏执 | pf1e-spell-paranoia | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 纸卷狂袭 | pf1e-spell-parchment-swarm | 检定、范围或计时 | 辅助 | 按反射豁免减半检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 安慰效应 | pf1e-spell-placebo-effect | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 占据术 | pf1e-spell-possession | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 高等占据术 | pf1e-spell-possession-greater | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 原始退行 | pf1e-spell-primal-regression | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 精神庇护所 | pf1e-spell-psychic-asylum | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 心灵碾压 I | pf1e-spell-psychic-crush-i | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 心灵碾压 II | pf1e-spell-psychic-crush-ii | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 心灵碾压 III | pf1e-spell-psychic-crush-iii | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 心灵碾压 IV | pf1e-spell-psychic-crush-iv | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 心灵碾压 V | pf1e-spell-psychic-crush-v | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 精神投影 | pf1e-spell-psychic-image | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 读心阅人 | pf1e-spell-psychic-reading | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 心智手术 | pf1e-spell-psychic-surgery | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 净除精魂 | pf1e-spell-purge-spirit | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 完美假象 | pf1e-spell-quintessence | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 遥感术 | pf1e-spell-remote-viewing | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 压制记忆 | pf1e-spell-repress-memory | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 回溯过去 | pf1e-spell-retrocognition | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 驾行占据术 | pf1e-spell-riding-possession | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 命力封印 | pf1e-spell-sealed-life | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 高等命力封印 | pf1e-spell-sealed-life-greater | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 精魂静滞 | pf1e-spell-sessile-spirit | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 影之躯 | pf1e-spell-shadow-body | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 感心之刃 | pf1e-spell-spirit-bound-blade | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 神经过载 | pf1e-spell-synapse-overload | 数值或状态 | 辅助 | 仅活物。命中后强韧只抵消恍惚。 |
| 神经脉冲 | pf1e-spell-synaptic-pulse | 检定、范围或计时 | 辅助 | 辅助定位初始范围，按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 高等神经脉冲 | pf1e-spell-synaptic-pulse-greater | 检定、范围或计时 | 辅助 | 辅助定位初始范围，按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 神经乱流 | pf1e-spell-synaptic-scramble | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 通感超载 | pf1e-spell-synesthesia | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 群体通感超载 | pf1e-spell-synesthesia-mass | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 灵器触发术 | pf1e-spell-talismanic-implement | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 念动战技 | pf1e-spell-telekinetic-maneuver | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 念动射弹 | pf1e-spell-telekinetic-projectile | 数值或状态 | 辅助 | 按普通远程攻击检定。投掷物的选择及其受损请核对。 |
| 心灵风暴 | pf1e-spell-telekinetic-storm | 检定、范围或计时 | 辅助 | 辅助定位初始范围，按强韧豁免部分生效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 心绪投影 | pf1e-spell-telempathic-projection | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 心灵感应 | pf1e-spell-telepathy | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 反异界法阵 | pf1e-spell-thaumaturgic-circle | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 思维回音 | pf1e-spell-thought-echo | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 思维护盾 I | pf1e-spell-thought-shield-i | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 思维护盾 II | pf1e-spell-thought-shield-ii | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 思维护盾 III | pf1e-spell-thought-shield-iii | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 思维护盾 IV | pf1e-spell-thought-shield-iv | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 思维护盾 V | pf1e-spell-thought-shield-v | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 感知思维 | pf1e-spell-thoughtsense | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 意志钢塔 I | pf1e-spell-tower-of-iron-will-i | 检定、范围或计时 | 辅助 | 辅助定位初始范围。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 意志钢塔 II | pf1e-spell-tower-of-iron-will-ii | 检定、范围或计时 | 辅助 | 辅助定位初始范围。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 意志钢塔 III | pf1e-spell-tower-of-iron-will-iii | 检定、范围或计时 | 辅助 | 辅助定位初始范围。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 意志钢塔 IV | pf1e-spell-tower-of-iron-will-iv | 检定、范围或计时 | 辅助 | 辅助定位初始范围。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 意志钢塔 V | pf1e-spell-tower-of-iron-will-v | 检定、范围或计时 | 辅助 | 辅助定位初始范围。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 狂热执念 | pf1e-spell-unshakable-zeal | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 灵质墙 | pf1e-spell-wall-of-ectoplasm | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 提取苦难 | pf1e-spell-withdraw-affliction | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 穿越术 | pf1e-spell-interplanetary-teleport | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 精类形态 I | pf1e-spell-fey-form-i | 数值或状态 | 辅助 | 选择新形态并确认受术者同意替换旧形态。自动换算体型、属性、天生护甲和装备。特殊肢体、天生武器和形态特有能力请核对。 |
| 精类形态 II | pf1e-spell-fey-form-ii | 数值或状态 | 辅助 | 选择新形态并确认受术者同意替换旧形态。自动换算体型、属性、天生护甲和装备。特殊肢体、天生武器和形态特有能力请核对。 |
| 精类形态 III | pf1e-spell-fey-form-iii | 数值或状态 | 辅助 | 选择新形态并确认受术者同意替换旧形态。自动换算体型、属性、天生护甲和装备。特殊肢体、天生武器和形态特有能力请核对。 |
| 精类形态 IV | pf1e-spell-fey-form-iv | 数值或状态 | 辅助 | 选择新形态并确认受术者同意替换旧形态。自动换算体型、属性、天生护甲和装备。特殊肢体、天生武器和形态特有能力请核对。 |
| 皮肉成钢 | pf1e-spell-ironskin | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 反科技场 | pf1e-spell-antitech-field | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 机体破坏 | pf1e-spell-destroy-robot | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 侦测辐射 | pf1e-spell-detect-radiation | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 断接能源 | pf1e-spell-discharge | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 高等断接能源 | pf1e-spell-discharge-greater | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 魔化机体 | pf1e-spell-infuse-robot | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 辐射污染 | pf1e-spell-irradiate | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 反科技法阵 | pf1e-spell-magic-circle-against-technology | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 高等完全修复术 | pf1e-spell-greater-makewhole | 数值或状态 | 辅助 | 选择需要修理的构装生物。物品耐久、魔法属性与已摧毁物品是否可修复由 GM 处理。 |
| 功能记录 | pf1e-spell-memory-of-function | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 防护科技 | pf1e-spell-protection-from-technology | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 打击科技 | pf1e-spell-rebuke-technology | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 再充能 | pf1e-spell-recharge | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 移除放射性 | pf1e-spell-remove-radioactivity | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 高等移除放射性 | pf1e-spell-greater-remove-radioactivity | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 探知科技 | pf1e-spell-technomancy | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 超越之障 | pf1e-spell-ablative-barrier | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 汲取苦难 | pf1e-spell-absorb-toxicity | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 弹药补给 | pf1e-spell-abundant-ammunition | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 谨慎步伐 | pf1e-spell-abjuring-step | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 魅力四射 | pf1e-spell-adoration | 数值或状态 | 辅助 | 影响生物态度时选择改变态度。演武检定另计。 |
| 气泡术 | pf1e-spell-air-bubble | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 共用凌空而行 | pf1e-spell-air-walk-communal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 动物形态 | pf1e-spell-animal-aspect | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 高等动物形态 | pf1e-spell-animal-aspect-greater | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 共用重负术 | pf1e-spell-ant-haul-communal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 奥术大炮 | pf1e-spell-arcane-cannon | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 赋予武器熟练 | pf1e-spell-bestow-weapon-proficiency | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 酷烈苛责 | pf1e-spell-blistering-invective | 检定、范围或计时 | 辅助 | 辅助定位初始范围，按反射豁免部分生效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 弓杖 | pf1e-spell-bowstaff | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 血流满面 | pf1e-spell-brow-gasher | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 防弹护盾 | pf1e-spell-bullet-shield | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 速度爆发 | pf1e-spell-burst-of-speed | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 禁锢炸弹添加剂 | pf1e-spell-caging-bomb-admixture | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 稳固抓握 | pf1e-spell-certain-grip | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 星云锁链 | pf1e-spell-chain-of-perdition | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 友伴心桥 | pf1e-spell-companion-mind-link | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 强迫敌对 | pf1e-spell-compel-hostility | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 弹药受潮 | pf1e-spell-damp-powder | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 共用黑暗视觉 | pf1e-spell-darkvision-communal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 破晓之箭 | pf1e-spell-daybreak-arrow | 数值或状态 | 辅助 | 先选择持有者，再选择武器。不死与受日光伤害者额外 1d6。特殊日光惩罚请核对。弹药按所选武器记录，耗尽或转交时请解除。 |
| 神射手传奇 | pf1e-spell-deadeyes-lore | 数值或状态 | 辅助 | 穿越荒野与追踪的移动速度请核对。 |
| 死亡化身 | pf1e-spell-deadly-juggernaut | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 衰弱预兆 | pf1e-spell-debilitating-portent | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 共用延迟毒发 | pf1e-spell-delay-poison-communal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 失衡火药 | pf1e-spell-destabilize-powder | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 探索之触 | pf1e-spell-discovery-torch | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 神箭术 | pf1e-spell-divine-arrow | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 沙化形态 | pf1e-spell-dust-form | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 轻便盔甲 | pf1e-spell-effortless-armor | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 共用忍受环境 | pf1e-spell-endure-elements-communal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 能量炮击 | pf1e-spell-energy-siege-shot | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 高等能量炮击 | pf1e-spell-energy-siege-shot-greater | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 造弹术 | pf1e-spell-fabricate-bullets | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 爆炎手里剑 | pf1e-spell-fiery-shuriken | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 追寻猎物 | pf1e-spell-find-quarry | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 闪光弹 | pf1e-spell-flash-fire | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 丛林之友 | pf1e-spell-forest-friend | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 骇人外形 | pf1e-spell-frightful-aspect | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 冰河瀑布 | pf1e-spell-frost-fall | 数值或状态 | 辅助 | 只结算初次范围伤害和恍惚。后续进入、停留与离开请核对。 |
| 精怪之相 | pf1e-spell-haunted-fey-aspect | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 治疗窃取 | pf1e-spell-healing-thief | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 英雄祈祷 | pf1e-spell-heroic-invocation | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 恶意换位 | pf1e-spell-hostile-juxtaposition | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 高等恶意换位 | pf1e-spell-hostile-juxtaposition-greater | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 恶意浮空 | pf1e-spell-hostile-levitation | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 平静幻象 | pf1e-spell-illusion-of-calm | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 痛苦刑具 | pf1e-spell-instrument-of-agony | 数值或状态 | 辅助 | 按持续握持计算威吓 +2 士气。提前结束触发与松手时请解除。 |
| 动荡征兆 | pf1e-spell-jolting-portent | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 审判之光 | pf1e-spell-judgment-light | 检定、范围或计时 | 辅助 | 辅助定位初始范围。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 应急措施 | pf1e-spell-jury-rig | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 反作用力 | pf1e-spell-kinetic-reverberation | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 呆滞炸弹添加剂 | pf1e-spell-languid-bomb-admixture | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 脱困指令 | pf1e-spell-liberating-command | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 生命通道 | pf1e-spell-life-conduit | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 高等生命通道 | pf1e-spell-life-conduit-greater | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 电笞炸弹添加剂 | pf1e-spell-lightning-lash-bomb-admixture | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 防御祷言 | pf1e-spell-litany-of-defense | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 口才祷言 | pf1e-spell-litany-of-eloquence | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 纠缠祷言 | pf1e-spell-litany-of-entanglement | 数值或状态 | 辅助 | 目标需站在坚实地面上。请先核对是否已有祷言。 |
| 脱逃祷言 | pf1e-spell-litany-of-escape | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 疯狂祷言 | pf1e-spell-litany-of-madness | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 正义祷言 | pf1e-spell-litany-of-righteousness | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 视野祷言 | pf1e-spell-litany-of-sight | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 怠惰祷言 | pf1e-spell-litany-of-sloth | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 雷霆祷言 | pf1e-spell-litany-of-thunder | 检定、范围或计时 | 辅助 | 按强韧豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 复仇祷言 | pf1e-spell-litany-of-vengeance | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 戒卫祷言 | pf1e-spell-litany-of-warding | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 虚弱祷言 | pf1e-spell-litany-of-weakness | 数值或状态 | 辅助 | 请先核对是否已有祷言。 |
| 弱点感知 | pf1e-spell-locate-weakness | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 强迫凝视 | pf1e-spell-lock-gaze | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 长距射击 | pf1e-spell-longshot | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 魔化攻城器械 | pf1e-spell-magic-siege-engine | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 高等魔化攻城器械 | pf1e-spell-magic-siege-engine-greater | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 共用掩饰魔力 | pf1e-spell-mask-dweomer-communal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 共用心灵屏障 | pf1e-spell-mind-blank-communal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 镜像打击 | pf1e-spell-mirror-strike | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 光荣时刻 | pf1e-spell-moment-of-greatness | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 突变之触 | pf1e-spell-mutagenic-touch | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 指名狙杀 | pf1e-spell-named-bullet | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 高等指名狙杀 | pf1e-spell-named-bullet-greater | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 忽视存在 | pf1e-spell-negative-reaction | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 共用回避侦测 | pf1e-spell-nondetection-communal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 黑曜之流 | pf1e-spell-obsidian-flow | 数值或状态 | 辅助 | 自动处理晶体灼伤和纠缠。脱离、地面和飞行目标另计。 |
| 和平条令 | pf1e-spell-peacebond | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 散弹爆发 | pf1e-spell-pellet-blast | 数值或状态 | 辅助 | 自动结算普通弹丸的物理减伤。特种弹丸材质请核对。 |
| 魅影战车 | pf1e-spell-phantom-chariot | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 幻影车夫 | pf1e-spell-phantom-driver | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 共用魅影驹 | pf1e-spell-phantom-steed-communal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 第三只手 | pf1e-spell-pilfering-hand | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 共用防护箭矢 | pf1e-spell-protection-from-arrows-communal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 共用防护混乱 | pf1e-spell-protection-from-chaos-communal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 共用防护能量伤害 | pf1e-spell-protection-from-energy-communal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 共用防护邪恶 | pf1e-spell-protection-from-evil-communal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 共用防护善良 | pf1e-spell-protection-from-good-communal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 共用防护守序 | pf1e-spell-protection-from-law-communal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 动物萌化 | pf1e-spell-pup-shape | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 顾虑重重 | pf1e-spell-qualm | 检定、范围或计时 | 辅助 | 按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 擦枪走火 | pf1e-spell-recoil-fire | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 强固武装 | pf1e-spell-reinforce-armaments | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 共用强固武装 | pf1e-spell-reinforce-armaments-communal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 自动装填 | pf1e-spell-reloading-hands | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 树脂皮肤 | pf1e-spell-resinous-skin | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 共用抵抗能量伤害 | pf1e-spell-resist-energy-communal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 回力武器 | pf1e-spell-returning-weapon | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 共用回力武器 | pf1e-spell-returning-weapon-communal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 一箭双雕 | pf1e-spell-ricochet-shot | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 检视阵营 | pf1e-spell-see-alignment | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 暗影炸弹添加剂 | pf1e-spell-shadow-bomb-admixture | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 共用共享语言 | pf1e-spell-share-language-communal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 冲击屏障 | pf1e-spell-shock-shield | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 幻影爆碎 | pf1e-spell-shocking-image | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 争战林木 | pf1e-spell-siege-of-trees | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 高等争战林木 | pf1e-spell-siege-of-trees-greater | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 共用法术免疫 | pf1e-spell-spell-immunity-communal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 共用高等法术免疫 | pf1e-spell-spell-immunity-greater-communal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 共用蛛行术 | pf1e-spell-spider-climb-communal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 献祭 | pf1e-spell-spontaneous-immolation | 数值或状态 | 辅助 | 强韧失败点燃，战斗中每轮反射成功熄灭。其他灭火方式可手动解除。 |
| 火药稳定 | pf1e-spell-stabilize-powder | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 共用石肤术 | pf1e-spell-stoneskin-communal | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 灵魂连接 | pf1e-spell-summoner-conduit | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 阳炎武器 | pf1e-spell-sun-metal | 数值或状态 | 辅助 | 先选择持有者，再选择武器。命中额外 1d4 火焰。浸没等提前终止条件由 GM 核对。 |
| 打击徽记 | pf1e-spell-symbol-of-striking | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 战术敏锐 | pf1e-spell-tactical-acumen | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 沥青池 | pf1e-spell-tar-pool | 数值或状态 | 辅助 | 初次反射只免纠缠。区域、脱离及离开后的附着请核对。 |
| 精确炸弹添加剂 | pf1e-spell-targeted-bomb-admixture | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 念动拼装 | pf1e-spell-telekinetic-assembly | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 念动冲锋 | pf1e-spell-telekinetic-charge | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 地形联结 | pf1e-spell-terrain-bond | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 雷鸣枪击 | pf1e-spell-thunder-fire | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 共用巧言术 | pf1e-spell-tongues-communal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 接触注射 | pf1e-spell-touch-injection | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 扭曲空间 | pf1e-spell-twisted-space | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 精准武器 | pf1e-spell-unerring-weapon | 数值或状态 | 辅助 | 先选择持有者，再选择武器。确认重击 +2，每 4 级再 +1，最高 +7。弹药按所选武器记录，耗尽或转交时请解除。 |
| 毒蛇炸弹添加剂 | pf1e-spell-viper-bomb-admixture | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 空间跨步 | pf1e-spell-walk-through-space | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 戒卫武器 | pf1e-spell-warding-weapon | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 共用水上行走 | pf1e-spell-water-walk-communal | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 弱化火药 | pf1e-spell-weaken-powder | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 荒野兵团 | pf1e-spell-wilderness-soldiers | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 剑刃花环 | pf1e-spell-wreath-of-blades | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 赦免术 | pf1e-spell-absolution | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 空行轨迹 | pf1e-spell-aerial-tracks | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 动物使节 | pf1e-spell-animal-ambassador | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 失语术 | pf1e-spell-aphasia | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 视听错觉 | pf1e-spell-audiovisual-hallucination | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 幻听错觉 | pf1e-spell-auditory-hallucination | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 漠视灵氲 | pf1e-spell-aura-of-the-unremarkable | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 丰盛餐宴 | pf1e-spell-bountiful-banquet | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 高等破坏术 | pf1e-spell-break-greater | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 构筑信赖 | pf1e-spell-build-trust | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 群体魅惑人类 | pf1e-spell-charm-person-mass | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 编码语言 | pf1e-spell-codespeak | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 复合错觉 | pf1e-spell-complex-hallucination | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 谎话连篇 | pf1e-spell-compulsive-liar | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间，非自愿目标需先接触命中。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 条件式诅咒 | pf1e-spell-conditional-curse | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录至手动解除。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 条件式恩惠 | pf1e-spell-conditional-favor | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 咒法障壁 | pf1e-spell-conjuration-foil | 检定、范围或计时 | 辅助 | 辅助定位初始范围，按意志豁免部分生效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 呼唤马车 | pf1e-spell-conjure-carriage | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 意外猛毒 | pf1e-spell-contingent-venom | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 精控火球术 | pf1e-spell-controlled-fireball | 检定、范围或计时 | 辅助 | 辅助定位初始范围，按反射豁免减半检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 犯罪冲动 | pf1e-spell-crime-of-opportunity | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 犯罪浪潮 | pf1e-spell-crime-wave | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 适应文化 | pf1e-spell-cultural-adaptation | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 放逐者诅咒 | pf1e-spell-curse-of-the-outcast | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录至手动解除。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 黑暗耳语 | pf1e-spell-dark-whispers | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 亡者触发术 | pf1e-spell-deadmans-contingency | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 谎言之饰 | pf1e-spell-deceitful-veneer | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 推卸责任 | pf1e-spell-deflect-blame | 检定、范围或计时 | 辅助 | 按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 强令传讯术 | pf1e-spell-demanding-message | 检定、范围或计时 | 辅助 | 按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 群体强令传讯术 | pf1e-spell-demanding-message-mass | 检定、范围或计时 | 辅助 | 按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 决死武器 | pf1e-spell-desperate-weapon | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 侦测忧虑 | pf1e-spell-detect-anxieties | 检定、范围或计时 | 辅助 | 辅助定位初始范围，按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 侦测欲望 | pf1e-spell-detect-desires | 检定、范围或计时 | 辅助 | 辅助定位初始范围，按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 高等侦测魔法 | pf1e-spell-detect-magic-greater | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 侦测同道 | pf1e-spell-detect-the-faithful | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 瓦解沉默 | pf1e-spell-disrupt-silence | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 粉饰尸体 | pf1e-spell-dress-corpse | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 引诱精类 | pf1e-spell-entice-fey | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 高等引诱精类 | pf1e-spell-entice-fey-greater | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 次等引诱精类 | pf1e-spell-entice-fey-lesser | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 刻变装 | pf1e-spell-fabricate-disguise | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 虚假记忆 | pf1e-spell-false-belief | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 虚假未来 | pf1e-spell-false-future | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 虚假复生术 | pf1e-spell-false-resurrection | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 高等虚假复生术 | pf1e-spell-false-resurrection-greater | 检定、范围或计时 | 辅助 | 记录至手动解除。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 高等虚假景象 | pf1e-spell-false-vision-greater | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 藏物鬼印 | pf1e-spell-ghost-brand | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 一窥真实 | pf1e-spell-glimpse-of-truth | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 便捷爪钩 | pf1e-spell-handy-grapnel | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 隐藏存在感 | pf1e-spell-hidden-presence | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 虚伪气度 | pf1e-spell-hollow-heroism | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 高等虚伪气度 | pf1e-spell-hollow-heroism-greater | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 背叛错觉 | pf1e-spell-illusion-of-treachery | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 高等背叛错觉 | pf1e-spell-illusion-of-treachery-greater | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 昆虫探子 | pf1e-spell-insect-spies | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 高等昆虫探子 | pf1e-spell-insect-spies-greater | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 刻赝作 | pf1e-spell-instant-fake | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 高等即刻召唤 | pf1e-spell-instant-summons-greater | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 认知贵族 | pf1e-spell-know-peerage | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 惰性猛毒 | pf1e-spell-languid-venom | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 罪恶人生 | pf1e-spell-life-of-crime | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录至手动解除。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 法师之令 | pf1e-spell-mages-decree | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 高等魔法灵氲 | pf1e-spell-magic-aura-greater | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 威严肖像 | pf1e-spell-majestic-image | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 说媒术 | pf1e-spell-matchmaker | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 精确比对 | pf1e-spell-meticulous-match | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 无影之毒 | pf1e-spell-obscure-poison | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 门户错觉 | pf1e-spell-open-and-shut | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 私密全无 | pf1e-spell-open-book | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录至手动解除。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 猛烈之毒 | pf1e-spell-overwhelming-poison | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 集群共情 | pf1e-spell-pack-empathy | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 高等和平条令 | pf1e-spell-peacebond-greater | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 永恒错觉 | pf1e-spell-permanent-hallucination | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 魅影苦难 | pf1e-spell-phantasmal-affliction | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 守袋蛇 | pf1e-spell-pocketful-of-vipers | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 浸毒药膏 | pf1e-spell-poisonous-balm | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 谣言疫咒 | pf1e-spell-pox-of-rumors | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 预兆术 | pf1e-spell-prognostication | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 消音武器 | pf1e-spell-quieting-weapons | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 凶罪之红 | pf1e-spell-red-hand-of-the-killer | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 转生间谍 | pf1e-spell-reincarnate-spy | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 辉煌豪宅 | pf1e-spell-resplendent-mansion | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 标记谣言 | pf1e-spell-rumormonger | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 演剧错觉 | pf1e-spell-scripted-hallucination | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 选择性警报 | pf1e-spell-selective-alarm | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 羞耻装扮 | pf1e-spell-shamefully-overdressed | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 音源切替 | pf1e-spell-shifted-steps | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 吞毒之喉 | pf1e-spell-swallow-poison | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 魔由心生 | pf1e-spell-they-know | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 传送追迹术 | pf1e-spell-trace-teleport | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 物品置换术 | pf1e-spell-trade-items | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 诡诈传送术 | pf1e-spell-treacherous-teleport | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 触发式错觉 | pf1e-spell-triggered-hallucination | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 大预兆术 | pf1e-spell-true-prognostication | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 风吹草动 | pf1e-spell-underbrush-decoy | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 无痕陷阱 | pf1e-spell-undetectable-trap | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 精确追迹术 | pf1e-spell-unerring-tracker | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 都市迁跃术 | pf1e-spell-urban-step | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 代理视域 | pf1e-spell-vicarious-view | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 丰富词藻 | pf1e-spell-voluminous-vocabulary | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 衰老之容 | pf1e-spell-wizened-appearance | 检定、范围或计时 | 辅助 | 按强韧豁免无效检定，记录持续时间，非自愿目标需先接触命中。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 酸液喷发 | pf1e-spell-acidic-spray | 数值或状态 | 辅助 | 初次反射失败的目标下轮再做反射检定，成功免除追加伤害。 |
| 敏锐感官 | pf1e-spell-acute-senses | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 岁月抵抗 | pf1e-spell-age-resistance | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 高等岁月抵抗 | pf1e-spell-age-resistance-greater | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 次等岁月抵抗 | pf1e-spell-age-resistance-lesser | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 压榨劳工 | pf1e-spell-agonize | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 快板演奏 | pf1e-spell-allegro | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 次等操纵尸体 | pf1e-spell-animate-dead-lesser | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 动物人化 | pf1e-spell-anthropomorphic-animal | 检定、范围或计时 | 辅助 | 按强韧豁免无效检定，记录持续时间，非自愿目标需先接触命中。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 预知危险 | pf1e-spell-anticipate-peril | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，非自愿目标需先接触命中。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 巨树之锤 | pf1e-spell-arboreal-hammer | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 窃咒之触 | pf1e-spell-arcana-theft | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 圣使灵氲 | pf1e-spell-archons-aura | 检定、范围或计时 | 辅助 | 辅助定位初始范围，按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 秩序之箭 | pf1e-spell-arrow-of-law | 数值或状态 | 辅助 | 按阵营判定伤害。对立阵营的异界生物豁免失败附加状态 1 轮，中立者半伤。阵营缺失时跳过。 |
| 灰烬风暴 | pf1e-spell-ash-storm | 检定、范围或计时 | 辅助 | 仅辅助定位范围。目标资格、豁免、抗力与效果请由 GM 裁定。 |
| 次等星界投射 | pf1e-spell-astral-projection-lesser | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 原始野性 | pf1e-spell-atavism | 检定、范围或计时 | 辅助 | 按强韧豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 群体原始野性 | pf1e-spell-atavism-mass | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 毁灭灵氲 | pf1e-spell-aura-of-doom | 检定、范围或计时 | 辅助 | 辅助定位初始范围，按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 獾之凶暴 | pf1e-spell-badgers-ferocity | 数值或状态 | 辅助 | 先选择持有者，再选择武器。专注时扩展威胁范围。只处理所选武器，其他持有者与结束专注由 GM 核对。 |
| 心有灵犀 | pf1e-spell-battlemind-link | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 勇士赐福 | pf1e-spell-bestow-grace-of-the-champion | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 光辉胜利之刃 | pf1e-spell-blade-of-bright-victory | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 黑暗祝胜之刃 | pf1e-spell-blade-of-dark-triumph | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 鼹鼠祝福 | pf1e-spell-blessing-of-the-mole | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 血鸦势 | pf1e-spell-blood-crow-strike | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 血雾术 | pf1e-spell-blood-mist | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 血液解读 | pf1e-spell-blood-transcription | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 血沸 | pf1e-spell-boiling-blood | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 笨手笨脚 | pf1e-spell-bungle | 检定、范围或计时 | 辅助 | 按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 潜沙走石 | pf1e-spell-burrow | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 爆射荨麻 | pf1e-spell-burst-of-nettles | 数值或状态 | 辅助 | 后续伤害只在战斗换轮时结算。酸液被中和、冲洗或刮除时请移除持续状态。 |
| 奸笑颅骨 | pf1e-spell-cackling-skull | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 呼唤构装 | pf1e-spell-call-construct | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 蜂群斗篷 | pf1e-spell-cape-of-wasps | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 酸液爆发 | pf1e-spell-caustic-eruption | 数值或状态 | 辅助 | 后续伤害只在战斗换轮时结算。酸液被中和、冲洗或刮除时请移除持续状态。 |
| 锋鸣碎片 | pf1e-spell-chord-of-shards | 数值或状态 | 辅助 | 请先确认施法者正在进行吟游表演。 |
| 明晰之环 | pf1e-spell-circle-of-clarity | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 碎冰之击 | pf1e-spell-cold-ice-strike | 数值或状态 | 自动 | — |
| 战友情深 | pf1e-spell-compassionate-ally | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 召唤黑布丁怪 | pf1e-spell-conjure-black-pudding | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 高等疫病术 | pf1e-spell-contagion-greater | 检定、范围或计时 | 辅助 | 按强韧豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 控制构装 | pf1e-spell-control-construct | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 控制召唤生物 | pf1e-spell-control-summoned-creature | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 酸蚀术 | pf1e-spell-corrosive-consumption | 数值或状态 | 辅助 | 后续伤害只在战斗换轮时结算。酸液被中和、冲洗或刮除时请移除持续状态。 |
| 酸蚀之触 | pf1e-spell-corrosive-touch | 数值或状态 | 自动 | — |
| 无尽之眼 | pf1e-spell-countless-eyes | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 创造半位面 | pf1e-spell-create-demiplane | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 高等创造半位面 | pf1e-spell-create-demiplane-greater | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 次等创造半位面 | pf1e-spell-create-demiplane-lesser | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 厌恶诅咒 | pf1e-spell-curse-of-disgust | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录至手动解除。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 否决 | pf1e-spell-curse-of-magic-negation | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 强效诅咒 | pf1e-spell-curse-major | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录至手动解除。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 诅咒之地 | pf1e-spell-cursed-earth | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 缓冲护垫 | pf1e-spell-cushioning-bands | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 百袭战舞 | pf1e-spell-dance-of-a-hundred-cuts | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 千袭战舞 | pf1e-spell-dance-of-a-thousand-cuts | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 高等黑暗视觉 | pf1e-spell-darkvision-greater | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 群体晕眩术 | pf1e-spell-daze-mass | 数值或状态 | 辅助 | 请核实类人生物及重复生效限制。 |
| 分解尸体 | pf1e-spell-decompose-corpse | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 闪电之盾 | pf1e-spell-defensive-shock | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 延缓痛苦 | pf1e-spell-delay-pain | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 妄尊自大 | pf1e-spell-delusional-pride | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 诊断疾病 | pf1e-spell-diagnose-disease | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 毁容之触 | pf1e-spell-disfiguring-touch | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间，非自愿目标需先接触命中。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 易容他人 | pf1e-spell-disguise-other | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 扰人噪音 | pf1e-spell-distracting-cacophony | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 痛苦之声 | pf1e-spell-distressing-tone | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 神圣追猎 | pf1e-spell-divine-pursuit | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 恐惧之矢 | pf1e-spell-dread-bolt | 数值或状态 | 辅助 | 按阵营判定伤害。对立阵营的异界生物豁免失败附加状态 1 轮，中立者半伤。阵营缺失时跳过。 |
| 召唤鹰群 | pf1e-spell-eagle-aerie | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 刺耳尖啸 | pf1e-spell-ear-piercing-scream | 数值或状态 | 辅助 | 自动计时晕眩，行动限制由 GM 执行。 |
| 回声定位 | pf1e-spell-echolocation | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 恐怖高热 | pf1e-spell-eldritch-fever | 检定、范围或计时 | 辅助 | 按强韧豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 羡慕嫉妒恨 | pf1e-spell-envious-urge | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 传染病 | pf1e-spell-epidemic | 检定、范围或计时 | 辅助 | 按强韧豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 脓疱之疹 | pf1e-spell-eruptive-pustules | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 痛苦异变 | pf1e-spell-excruciating-deformation | 检定、范围或计时 | 辅助 | 按强韧豁免部分生效检定，非自愿目标需先接触命中。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 幽影伴奏 | pf1e-spell-exquisite-accompaniment | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 高等虚假生命 | pf1e-spell-false-life-greater | 数值或状态 | 自动 | — |
| 魔宠融合 | pf1e-spell-familiar-melding | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 无相之风 | pf1e-spell-fickle-winds | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 血蛆侵袭 | pf1e-spell-fleshworm-infestation | 检定、范围或计时 | 辅助 | 按强韧豁免部分生效检定，非自愿目标需先接触命中。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 行动禁制 | pf1e-spell-forbid-action | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 高等行动禁制 | pf1e-spell-forbid-action-greater | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 力场钩链 | pf1e-spell-force-hook-charge | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 充能之拳 | pf1e-spell-force-punch | 数值或状态 | 辅助 | 强韧失败时 GM 按体型、等级和障碍物处理击退。 |
| 强迫安静 | pf1e-spell-forced-quiet | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 极寒之触 | pf1e-spell-frigid-touch | 数值或状态 | 辅助 | 自动计时恍惚，重击时持续 10 轮。行动限制由 GM 执行。 |
| 冻伤 | pf1e-spell-frostbite | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 大舌头咒 | pf1e-spell-fumbletongue | 检定、范围或计时 | 辅助 | 按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 菌皮疫 | pf1e-spell-fungal-infestation | 检定、范围或计时 | 辅助 | 按强韧豁免无效检定，非自愿目标需先接触命中。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 幽灵伪装 | pf1e-spell-ghostly-disguise | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 哀鸣合唱团 | pf1e-spell-haunting-choir | 检定、范围或计时 | 辅助 | 辅助定位初始范围，按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 鬼灵迷雾 | pf1e-spell-haunting-mists | 数值或状态 | 辅助 | 雾中战栗，意志失败另受感知伤害。离开雾区请移除战栗，隐蔽与视线由 GM 判断。 |
| 防护巫术 | pf1e-spell-hex-ward | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 神圣冰川 | pf1e-spell-holy-ice | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 圣盾术 | pf1e-spell-holy-shield | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 集结号 | pf1e-spell-horn-of-pursuit | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 惨嚎剧痛 | pf1e-spell-howling-agony | 检定、范围或计时 | 辅助 | 按强韧豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 寒冰之躯 | pf1e-spell-ice-body | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 冰晶传送 | pf1e-spell-ice-crystal-teleport | 检定、范围或计时 | 辅助 | 按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 寒冰匕首 | pf1e-spell-icicle-dagger | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 冰封之牢 | pf1e-spell-icy-prison | 检定、范围或计时 | 辅助 | 按反射豁免部分生效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 群体冰封之牢 | pf1e-spell-icy-prison-mass | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 灵氲灌注 | pf1e-spell-imbue-with-aura | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 拷问 | pf1e-spell-interrogation | 检定、范围或计时 | 辅助 | 按强韧豁免无效检定，记录持续时间，非自愿目标需先接触命中。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 高等拷问 | pf1e-spell-interrogation-greater | 检定、范围或计时 | 辅助 | 按强韧豁免无效检定，记录持续时间，非自愿目标需先接触命中。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 欢欣鼓舞 | pf1e-spell-joyful-rapture | 数值或状态 | 辅助 | 盟友恢复所选心智属性伤害 1d4 点。情绪效果请 GM 核对。 |
| 气灌飞矢 | pf1e-spell-ki-arrow | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 北冥神功 | pf1e-spell-ki-leech | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 狮子吼 | pf1e-spell-ki-shout | 数值或状态 | 辅助 | 仅影响活物。 |
| 知己知彼 | pf1e-spell-know-the-enemy | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 枷锁束缚 | pf1e-spell-leashed-shackles | 检定、范围或计时 | 辅助 | 按反射豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 传递审判 | pf1e-spell-lend-judgment | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 高等传递审判 | pf1e-spell-lend-judgment-greater | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 闪电弧 | pf1e-spell-lightning-arc | 数值或状态 | 辅助 | 选择两端及沿线受影响的生物，端点相隔至多 60 尺，效果线和物体受损请核对。 |
| 憎恶之纱 | pf1e-spell-loathsome-veil | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 月光面纱 | pf1e-spell-lunar-veil | 检定、范围或计时 | 辅助 | 辅助定位初始范围，按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 疯狂幻象 | pf1e-spell-mad-hallucination | 检定、范围或计时 | 辅助 | 按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 疯狂猴群 | pf1e-spell-mad-monkeys | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 故障术 | pf1e-spell-malfunction | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 恶意迫害 | pf1e-spell-malicious-spite | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 傀儡凭依 | pf1e-spell-marionette-possession | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 精制品转化术 | pf1e-spell-masterwork-transformation | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 示敌以弱 | pf1e-spell-miserable-pity | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，非自愿目标需先接触命中。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 类人形态 I | pf1e-spell-monstrous-physique-i | 数值或状态 | 辅助 | 选择新形态并确认受术者同意替换旧形态。自动换算体型、属性、天生护甲和装备。特殊肢体、天生武器和形态特有能力请核对。 |
| 类人形态 II | pf1e-spell-monstrous-physique-ii | 数值或状态 | 辅助 | 选择新形态并确认受术者同意替换旧形态。自动换算体型、属性、天生护甲和装备。特殊肢体、天生武器和形态特有能力请核对。 |
| 类人形态 III | pf1e-spell-monstrous-physique-iii | 数值或状态 | 辅助 | 选择新形态并确认受术者同意替换旧形态。自动换算体型、属性、天生护甲和装备。特殊肢体、天生武器和形态特有能力请核对。 |
| 类人形态IV | pf1e-spell-monstrous-physique-iv | 数值或状态 | 辅助 | 选择新形态并确认受术者同意替换旧形态。自动换算体型、属性、天生护甲和装备。特殊肢体、天生武器和形态特有能力请核对。 |
| 谋杀指令 | pf1e-spell-murderous-command | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 闲极无聊 | pf1e-spell-oppressive-boredom | 检定、范围或计时 | 辅助 | 按意志豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 先知的化身 | pf1e-spell-oracles-vessel | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 虚空法球 | pf1e-spell-orb-of-the-void | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 无尽悲痛 | pf1e-spell-overwhelming-grief | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 神威如狱 | pf1e-spell-overwhelming-presence | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 致命药引 | pf1e-spell-pernicious-poison | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 鞭策说服 | pf1e-spell-persuasive-goad | 检定、范围或计时 | 辅助 | 按强韧豁免无效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 厉声尖啸 | pf1e-spell-piercing-shriek | 检定、范围或计时 | 辅助 | 按强韧豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 瘟疫打击 | pf1e-spell-plague-carrier | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 疫病风暴 | pf1e-spell-plague-storm | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 兴演奏 | pf1e-spell-play-instrument | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 冷酷凛冬 | pf1e-spell-polar-midnight | 数值或状态 | 辅助 | 每轮续用，强韧成功仅免敏捷伤害。未移动时的冰封与地形请 GM 核对。 |
| 万灵秘药 | pf1e-spell-polypurpose-panacea | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 控物术 | pf1e-spell-possess-object | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 天降祥瑞 | pf1e-spell-prediction-of-failure | 检定、范围或计时 | 辅助 | 按意志豁免部分生效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 原初怒嚎 | pf1e-spell-primal-scream | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 防护之影 | pf1e-spell-protective-penumbra | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 天降之蛙 | pf1e-spell-rain-of-frogs | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 友伴复活 | pf1e-spell-raise-animal-companion | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 快速修复 | pf1e-spell-rapid-repair | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 恶心射线 | pf1e-spell-ray-of-sickening | 检定、范围或计时 | 辅助 | 按强韧豁免部分生效检定，远程接触检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 疯狂迷恋 | pf1e-spell-reckless-infatuation | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 移除恶心 | pf1e-spell-remove-sickness | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 谴责术 | pf1e-spell-reprobation | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 共振之语 | pf1e-spell-resonating-word | 数值或状态 | 辅助 | 自动结算三轮的强韧、伤害和异常，后两次在战斗换轮时触发。 |
| 尸体重构 | pf1e-spell-restore-corpse | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 幻灵复原术 | pf1e-spell-restore-eidolon | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 驭波术 | pf1e-spell-ride-the-waves | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 驭雷而行 | pf1e-spell-ride-the-lightning | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 尸体圣化 | pf1e-spell-sanctify-corpse | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 时之沙 | pf1e-spell-sands-of-time | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 冲搅之风 | pf1e-spell-scouring-winds | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 雕塑拟像 | pf1e-spell-sculpt-simulacrum | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 和谐 | pf1e-spell-serenity | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 暗影步 | pf1e-spell-shadow-step | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 幽影武器 | pf1e-spell-shadow-weapon | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 幽影诗人 | pf1e-spell-shadowbard | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 混乱碎片 | pf1e-spell-shard-of-chaos | 数值或状态 | 辅助 | 按阵营判定伤害。对立阵营的异界生物豁免失败附加状态 1 轮，中立者半伤。阵营缺失时跳过。 |
| 共享记忆 | pf1e-spell-share-memory | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 束布成钢 | pf1e-spell-silk-to-steel | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 次等拟像术 | pf1e-spell-simulacrum-lesser | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 画皮 | pf1e-spell-skinsend | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 极度自恋 | pf1e-spell-smug-narcissism | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 火龙烟花 | pf1e-spell-snapdragon-fireworks | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 音波冲击 | pf1e-spell-sonic-thrust | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 安抚构装 | pf1e-spell-soothe-construct | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 纯善之矛 | pf1e-spell-spear-of-purity | 数值或状态 | 辅助 | 按阵营判定伤害。对立阵营的异界生物豁免失败附加状态 1 轮，中立者半伤。阵营缺失时跳过。 |
| 毒液喷吐 | pf1e-spell-spit-venom | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 盗取嗓音 | pf1e-spell-steal-voice | 检定、范围或计时 | 辅助 | 按强韧豁免无效检定，记录至手动解除。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 窒息之发 | pf1e-spell-strangling-hair | 检定、范围或计时 | 辅助 | 检定法术抗力。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 召唤上古巨虫 | pf1e-spell-summon-elder-worm | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 沼喉怪召唤术 | pf1e-spell-summon-froghemoth | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 召唤次级盟友 | pf1e-spell-summon-minor-ally | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 召唤次级怪物 | pf1e-spell-summon-minor-monster | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 克服困境 | pf1e-spell-surmount-affliction | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 医疗徽记 | pf1e-spell-symbol-of-healing | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 镜影徽记 | pf1e-spell-symbol-of-mirroring | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 启示徽记 | pf1e-spell-symbol-of-revelation | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 探知徽记 | pf1e-spell-symbol-of-scrying | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 封印徽记 | pf1e-spell-symbol-of-sealing | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 迟缓徽记 | pf1e-spell-symbol-of-slowing | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 斗争徽记 | pf1e-spell-symbol-of-strife | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 削弱徽记 | pf1e-spell-symbol-of-vulnerability | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 沥青球 | pf1e-spell-tar-ball | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 死者苏生 | pf1e-spell-temporary-resurrection | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 深沉忏悔 | pf1e-spell-terrible-remorse | 检定、范围或计时 | 辅助 | 按意志豁免部分生效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 软泥之触 | pf1e-spell-touch-of-slime | 检定、范围或计时 | 辅助 | 按强韧豁免无效检定，非自愿目标需先接触命中。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 恶毒馈赠 | pf1e-spell-toxic-gift | 检定、范围或计时 | 辅助 | 按强韧豁免无效检定，非自愿目标需先接触命中。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 转血为酸 | pf1e-spell-transmute-blood-to-acid | 检定、范围或计时 | 辅助 | 按强韧豁免减半检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 纯粹厌恶 | pf1e-spell-unadulterated-loathing | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 坚不可摧 | pf1e-spell-unbreakable-construct | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 亡灵形态I | pf1e-spell-undead-anatomy-i | 数值或状态 | 辅助 | 选择新形态并确认受术者同意替换旧形态。自动换算体型、属性、天生护甲和装备。特殊肢体、天生武器和形态特有能力请核对。 |
| 亡灵形态II | pf1e-spell-undead-anatomy-ii | 数值或状态 | 辅助 | 选择新形态并确认受术者同意替换旧形态。自动换算体型、属性、天生护甲和装备。特殊肢体、天生武器和形态特有能力请核对。 |
| 亡灵形态III | pf1e-spell-undead-anatomy-iii | 数值或状态 | 辅助 | 选择新形态并确认受术者同意替换旧形态。自动换算体型、属性、天生护甲和装备。特殊肢体、天生武器和形态特有能力请核对。 |
| 亡灵形态IV | pf1e-spell-undead-anatomy-iv | 数值或状态 | 辅助 | 选择新形态并确认受术者同意替换旧形态。自动换算体型、属性、天生护甲和装备。特殊肢体、天生武器和形态特有能力请核对。 |
| 秽邪冰川 | pf1e-spell-unholy-ice | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 邪剑术 | pf1e-spell-unholy-sword | 数值或状态 | 辅助 | 先选择持有者，再选择武器。按 +5 武器，对相反阵营额外 2d6。武器原属性、法阵与持有条件请核对。 |
| 欲火焚身 | pf1e-spell-unnatural-lust | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 手忙脚乱 | pf1e-spell-unprepared-combatant | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 覆体之寒 | pf1e-spell-unshakable-chill | 检定、范围或计时 | 辅助 | 按强韧豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 目中无人 | pf1e-spell-utter-contempt | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 复仇之怒 | pf1e-spell-vengeful-outrage | 检定、范围或计时 | 辅助 | 按意志豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 斗士法衣 | pf1e-spell-vestment-of-the-champion | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 宗师表演 | pf1e-spell-virtuoso-performance | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 地狱幻景 | pf1e-spell-vision-of-hell | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 硫酸之雾 | pf1e-spell-vitriolic-mist | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 扭曲嗓音 | pf1e-spell-vocal-alteration | 检定、范围或计时 | 辅助 | 按强韧豁免无效检定，记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 火山暴 | pf1e-spell-volcanic-storm | 数值或状态 | 辅助 | 自动结算第一轮的火山石与高温。圆柱高度、烟尘及困难地形另计。 |
| 音墙术 | pf1e-spell-wall-of-sound | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 战斗坐骑 | pf1e-spell-wartrain-mount | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 极乐波 | pf1e-spell-waves-of-ecstasy | 检定、范围或计时 | 辅助 | 辅助定位初始范围，按意志豁免部分生效检定。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 蛛网庇护所 | pf1e-spell-web-shelter | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 联觉 | pf1e-spell-witness | 检定、范围或计时 | 辅助 | 记录持续时间。请核对目标资格，具体结果与提前终止条件由 GM 处理。 |
| 树界降诞 | pf1e-spell-wooden-phalanx | 自动效果待做 | GM 裁定 | 仅登记施法和资源消耗。请由 GM 选择实际目标、位置并裁定效果。 |
| 决意真言 | pf1e-spell-word-of-resolve | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
| 返老还童 | pf1e-spell-youthful-appearance | 自动效果待做 | GM 裁定 | 登记目标与消耗，检定、抗力及效果请由 GM 裁定。 |
