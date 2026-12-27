# 合集库 · 进阶法术与常用武器

[图集原图](spells-02.png) · [同名坐标表](spells-02.json) · [图标索引](../index.json)

用内置 ImageGen 生成整张图集，以[视觉样稿图集](visual-01.png)为画风和布局参照。按行列坐标切为 128 × 128 WebP。完整编号以同名坐标表为准。普通徒手打击复用[对照图集](skills-01.json)的肉搏图标，4-1 用于对应专长。

| 坐标 | 条目 | 图案 | 类型 | WebP |
| --- | --- | --- | --- | --- |
| 1-1 | 树肤术 | 橡木树皮 | 法术 | [oak-bark](../shared/oak-bark.webp) |
| 1-2 | 任意门 | 月光之门 | 法术 | [moonlit-door](../shared/moonlit-door.webp) |
| 1-3 | 高等隐形术 | 幻影双匕 | 法术 | [invisible-blades](../shared/invisible-blades.webp) |
| 1-4 | 石肤术 | 岩甲拳套 | 法术 | [stone-knuckles](../shared/stone-knuckles.webp) |
| 2-1 | 传送术 | 蓝光迁跃 | 法术 | [blue-transit](../shared/blue-transit.webp) |
| 2-2 | 寒冰锥 | 冰锥风暴 | 法术 | [frost-cone](../shared/frost-cone.webp) |
| 2-3 | 解离术 | 碎石绿光 | 法术 | [crumbling-stone](../shared/crumbling-stone.webp) |
| 2-4 | 高等传送术 | 金色双环 | 法术 | [twin-portals](../shared/twin-portals.webp) |
| 3-1 | 虹光喷射 | 棱镜虹光 | 法术 | [prism-spray](../shared/prism-spray.webp) |
| 3-2 | 阳炎爆 | 炽日爆发 | 法术 | [solar-burst](../shared/solar-burst.webp) |
| 3-3 | 心灵屏障 | 宁神护幕 | 法术 | [quiet-mind](../shared/quiet-mind.webp) |
| 3-4 | 真言术：死 | 血雾颅骨 | 法术 | [doom-word](../shared/doom-word.webp) |
| 4-1 | 精通徒手打击 | 缠带拳峰 | 专长 | [unarmed-mastery](../shared/unarmed-mastery.webp) |
| 4-2 | 匕首 | 铜格短匕 | 战斗、装备 | [curved-dagger](../shared/curved-dagger.webp) |
| 4-3 | 战锤 | 锻钢锤头 | 战斗、装备 | [steel-hammer](../shared/steel-hammer.webp) |
| 4-4 | 轻弩 | 栗木弩机 | 战斗、装备 | [light-crossbow](../shared/light-crossbow.webp) |

## 生成提示词

```text
Use case: stylized-concept. Edit the reference sprite atlas into its companion page of sixteen NEW high-end painted fantasy RPG spell icons. Reference image serves as exact square 4 by 4 atlas layout and art direction only. Preserve the same four equal rows, four equal columns and full-bleed edges. Replace the contents of ALL sixteen tiles as specified in row-major order. All artwork must be original. One clear protagonist silhouette or object per tile, boldly cropped, large expressive brush strokes, warm highlights, saturated jewel colors, confident classical fantasy gouache/oil painting, deep colored shadows, atmospheric particles and dramatic directional magical light as in the reference. Keep important shapes within the inner 85% of each cell, center of action clear and easily readable at 40 pixels; the picture fills each individual square to its edge. Paint the tile independently of all neighbors. No decoration between squares, absolutely no margins, no gutters, no rim or borders, no letterforms, no type, no recognizable franchise characters, no UI, no numbers or labels or watermark. Square sheet; vertical and horizontal seams at exactly 25%, 50%, 75% of canvas. Sixteen independent square illustrations touching edge-to-edge.
Top row, left to right:
1. Barkskin. Dark wood bark plates growing on one upright muscular clenched forearm like a gauntlet, a few fresh green oak leaves, warm brown and emerald light.
2. Dimension door. A luminous freestanding arched open door of golden light showing a blue moonlit landscape through it, surrounded by violet mist and darkness.
3. Greater invisibility. A translucent ice-blue hooded assassin seen from the side dissolving into blue sparks while lunging with two glinting crossed blades, dark blue-green background.
4. Stoneskin. Massive upraised stone fist with gray angular granite plates and bright amber glowing cracks between the blocks, smoky ocher backdrop.
Second row, left to right:
1. Teleport. A lone cloaked adult traveler standing in a spiraling cylinder of sapphire wind as they dissolve into light from the feet upward, a single glowing blue ring on the ground.
2. Cone of cold. A huge expanding cone of jagged icicles and frost wind fanning outward from a blue point at lower left to fill the upper right, blizzard on deep blue.
3. Disintegrate. A thin caustic green beam shattering a stone statue's head into fine floating fragments and acid-green dust on emerald black.
4. Greater teleport. Two large, luminous horizontal concentric rings of turquoise and gold, one above and one below a golden cloaked silhouette flashing into white radiance, deep blue sky, stars.
Third row, left to right:
1. Prismatic spray. A small brilliant triangular diamond prism releasing a wide diagonal fan of saturated rainbow light bands on deep indigo.
2. Sunburst. An incandescent white-hot sphere erupting into a dramatic golden solar flare with long needle rays and flying orange sparks, blazing on deep rust.
3. Mind blank. A serene adult face in profile enclosed by a bright translucent blue sphere of protective glass, glowing cyan rim, dark purple background.
4. Power word of death. A spectral ivory skull emerging from a swirling vortex of dark crimson and purple wisps, magenta light blazing from its eyes, no gore.
Bottom row, left to right, four distinct nonmagical weapon icons like the reference sword and bow, beautifully painted:
1. Unarmed strike. A powerful foreshortened knuckle fist rushing forward with rough linen cloth wraps on the wrist, golden impact streaks, dark copper background.
2. Dagger. Single ornate broad silver dagger with short curved blade pointing down-left, polished brass guard, red leather handle on deep teal background.
3. Warhammer. Massive single squared steel hammerhead with small golden knotwork, brown leather-wrapped wooden handle down-left, warm edge light, dark slate-blue background.
4. Light crossbow. A compact medieval crossbow held diagonally in three-quarter view, loaded bolt aimed upper left, curved dark steel limbs and chestnut wood stock, gold glint on a dark maroon background.
```
