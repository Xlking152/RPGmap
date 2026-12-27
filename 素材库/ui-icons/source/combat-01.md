# 合集库 · 武器、战技与装备

[图集原图](combat-01.png) · [同名坐标表](combat-01.json) · [图标索引](../index.json)

用内置 ImageGen 生成整张图集，以[视觉样稿图集](visual-01.png)为画风和布局参照。按行列坐标切为 128 × 128 WebP。战斗动作和装备按编号分别登记，同一武器共用一张图。2-2 也用于「强力攻击（开关）」。最后两格补齐常用法术。

| 坐标 | 条目 | 图案 | 类型 | WebP |
| --- | --- | --- | --- | --- |
| 1-1 | 巨剑 | 双手巨剑 | 战斗、装备 | [broad-greatsword](../shared/broad-greatsword.webp) |
| 1-2 | 短剑 | 铜柄短剑 | 战斗、装备 | [bronze-shortsword](../shared/bronze-shortsword.webp) |
| 1-3 | 战斧 | 橡柄战斧 | 战斗、装备 | [oaken-battleaxe](../shared/oaken-battleaxe.webp) |
| 1-4 | 巨斧 | 双刃巨斧 | 战斗、装备 | [twin-greataxe](../shared/twin-greataxe.webp) |
| 2-1 | 标枪 | 飞掷标枪 | 战斗、装备 | [flying-javelin](../shared/flying-javelin.webp) |
| 2-2 | 猛力攻击 | 劈斩弧光 | 战斗、专长 | [power-swing](../shared/power-swing.webp) |
| 2-3 | 偷袭 | 暗袭之刃 | 战斗 | [ambush-blade](../shared/ambush-blade.webp) |
| 2-4 | 战技：绊摔 | 钩足 | 战斗 | [trip-hook](../shared/trip-hook.webp) |
| 3-1 | 战技：缴械 | 震剑脱手 | 战斗 | [disarming-parry](../shared/disarming-parry.webp) |
| 3-2 | 战技：擒抱 | 锁腕 | 战斗 | [wrist-grapple](../shared/wrist-grapple.webp) |
| 3-3 | 冲锋攻击 | 骑士冲锋 | 战斗 | [charging-knight](../shared/charging-knight.webp) |
| 3-4 | 治疗轻伤魔杖 | 绿晶魔杖 | 装备 | [healing-wand](../shared/healing-wand.webp) |
| 4-1 | 链甲衫 | 锁子甲 | 装备 | [mail-shirt](../shared/mail-shirt.webp) |
| 4-2 | 火把 | 松明火把 | 装备 | [wood-torch](../shared/wood-torch.webp) |
| 4-3 | 野兽形态 I | 狼形变化 | 法术 | [beast-shape](../shared/beast-shape.webp) |
| 4-4 | 闪现术 | 错位残影 | 法术 | [phase-blink](../shared/phase-blink.webp) |

## 生成提示词

```text
Use case: stylized-concept. Edit the reference sprite atlas into its companion page of sixteen NEW high-end painted fantasy RPG weapon, maneuver, and equipment icons. Reference image serves as exact square 4 by 4 atlas layout and art direction only. Preserve the same four equal rows, four equal columns and full-bleed edges. Replace the contents of ALL sixteen tiles as specified in row-major order. All artwork must be original. One clear protagonist silhouette or object per tile, boldly cropped, large expressive brush strokes, warm highlights, saturated jewel colors, confident classical fantasy gouache/oil painting, deep colored shadows, atmospheric particles and dramatic directional magical light as in the reference. Keep important shapes within the inner 85% of each cell, center of action clear and easily readable at 40 pixels; the picture fills each individual square to its edge. Paint the tile independently of all neighbors. No decoration between squares, absolutely no margins, no gutters, no rim or borders, no letterforms, no type, no recognizable franchise characters, no UI, no numbers or labels or watermark. Square sheet; vertical and horizontal seams at exactly 25%, 50%, 75% of canvas. Sixteen independent square illustrations touching edge-to-edge.
Each square contains the following scene, painting as legibly as the sword, action character, and bow in the provided reference.
Top row, left to right, four separate equipment illustrations:
1. A large two-handed greatsword with a particularly broad long straight polished steel blade and long dark grip, ornate straight silver crossguard, points up-right, fiery orange background.
2. A short Roman-style straight double-edged shortsword pointing down-left with a round bronze pommel, wooden handle and short bronze crossguard on smoky burgundy.
3. A single one-handed battleaxe side view. Wedge-shaped silver axe blade on one side of a short wood haft with leather wrap, clear profile, moss green backdrop.
4. A huge two-handed double-bladed greataxe. Two dramatic symmetrical crescent blades on a heavy dark shaft wrapped in red, bright silver on deep storm blue.
Second row, left to right:
1. One throwing javelin flying diagonally from lower left to upper right. A sharply pointed leaf-shaped spearhead with a short red tassel on a slender wooden shaft cutting through smoky turquoise air.
2. Power Attack. A muscular armored adult fighter's two-handed downward sword swing in a devastating arc of golden-orange force. Bright motion arc, red-brown shadows.
3. Sneak Attack. Hooded figure in shadow with a glinting curved blade held ready as seen from behind one shoulder, violet night mist, concealed identity, no injuries.
4. Trip maneuver. Dynamic low angle closeup of a hooked iron polearm pulling a leather boot from beneath a stumbling adventurer, foot above dusty ground, amber arc showing movement. No injury.
Third row, left to right:
1. Disarm. A steel rapier deflecting another sword which flies free of an open leather-gloved hand, sparks, cold blue dramatic backdrop.
2. Grapple. Closeup of two strong adult arms locking in a wrist grapple, a gloved hand gripping a bare forearm, rough leather bracer, ochre and brown tones.
3. Charge. Armored adult knight in steel helmet rushing toward the viewer with shield thrust forward, red cape streaming behind, motion lines on red.
4. Healing wand. Slender wand tipped with a large glowing emerald nestled inside carved golden leaves, diagonal pose with bright mint green wisps on a dark green background.
Bottom row, left to right:
1. A short-sleeved medieval chainmail shirt made from clearly defined steel rings with brown leather edging, centered front view on dark blue.
2. Burning handheld wooden torch angled toward upper right, thick dark shaft, brilliant plume of orange gold fire and a few sparks against charcoal navy.
3. Beast shape. Front-facing face turning from an adult human druid into a wolf, one half human half wolf, one bright amber eye, foreground golden leaf magic, deep green.
4. Blink. Silhouette of a single cloaked adult traveler mid-stride skipping between planes, with a duplicate fading into horizontal violet light trails offset to the left against dark purple and luminous white core.
```
