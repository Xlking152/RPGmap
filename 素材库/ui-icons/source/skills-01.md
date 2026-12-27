# v4.3.0 技能图标 · 第一组

**风格已确认。** [返回技能清单](../../../文档/v4.3.0首批技能图标清单.md) · [查看绘制原图](skills-01.png) · [同名坐标表](skills-01.json) · [查看文件索引](../index.json)

本组包含 PF1e 5 枚、无限恐怖 11 枚，合计 107,790 字节（105.3 KiB）。体积只统计单枚 WebP，不含制作源图、预览和索引。已接入合集库和规则包选图器。两个规则的同名项目按规则编号分开存放。

## 跨规则关联

坐标从左上角开始，先行后列。以下每对图标都保留为原技能的默认图，同时作为另一个技能的备选图。新增使用同一图标的条目时，按[入库说明](../README.md)追加到该格的 `uses`。

| PF1e | 无限恐怖 |
| --- | --- |
| 1-2 隐匿 · 斗篷与石拱门 | 3-1 潜行 · 探照灯下的靴子 |
| 1-3 生存 · 松枝营火 | 4-4 生存 · 指北针与地图 |
| 1-4 威吓 · 兽首战盔 | 4-3 威吓 · 警灯下的面孔 |
| 2-1 医疗 · 草药绷带 | 3-4 医学 · 听诊器与急救箱 |

后两组复用了本组的两枚默认图。4-2 的对话气泡同时对应说服与 PF1e 交涉，4-4 的指北针与地图同时对应无限恐怖生存与 PF1e 知识（地理）。2-2 的运动和[第二组](skills-02.md) 1-1 的特技互列备选。首组现在登记 18 项默认、9 项备选，16 个文件的内容和路径保持不变。

## 导出记录

- 用内置 ImageGen 以 v4.3.0 视觉样稿中的图集为参考，绘制一张 4 × 4 原始图集。保持方形满版，文字、圆角、角标和灰显由预览界面显示，图内不画这些元素。
- 原图 1254 × 1254 像素，按实测边界将每格向内取 308 × 308，避开接缝。在本地 Chrome 中以高质量采样导出 128 × 128 像素的 WebP，编码质量 0.90。
- 索引的 sourceRect 以原图左上角为原点，顺序为横坐标、纵坐标、宽度、高度。用规则编号、分类和条目编号定位文件。source 目录只保存制作资料。
- 本机审稿页在与仓库同级的 `RPGmap-4.3.0-UI视觉提案/技能图标-第01组/`。核对浅色和深色背景、32/48/64/128 像素、灰显与角标。15 号「威吓」的暗部面积较大，建议在 32 像素下复核。
- 图集参考源的 SHA-256 为 `57afb4fad7206a7c9c647afa37ad3491f2c13a1dbaa0c88f09b6652e3ea6de9e`。原始绘制结果的 SHA-256 为 `7563b095e38f291dd105cf602506543a3d953eb7b995e51acde0d5714d67d0a3`。

## 图标与大小

| 序号 | 规则 | 技能 | WebP | 字节 |
| --- | --- | --- | --- | ---: |
| 01 | PF1e | 攀爬 | [climb.webp](../pf1e/skills/climb.webp) | 8124 |
| 02 | PF1e | 隐匿 | [stealth.webp](../pf1e/skills/stealth.webp) | 7688 |
| 03 | PF1e | 生存 | [survival.webp](../pf1e/skills/survival.webp) | 7384 |
| 04 | PF1e | 威吓 | [intimidate.webp](../pf1e/skills/intimidate.webp) | 6418 |
| 05 | PF1e | 医疗 | [heal.webp](../pf1e/skills/heal.webp) | 7148 |
| 06 | 无限恐怖 | 运动 | [athletics.webp](../infinite-horror/skills/athletics.webp) | 7992 |
| 07 | 无限恐怖 | 肉搏 | [brawl.webp](../infinite-horror/skills/brawl.webp) | 7590 |
| 08 | 无限恐怖 | 枪械 | [firearms.webp](../infinite-horror/skills/firearms.webp) | 6030 |
| 09 | 无限恐怖 | 潜行 | [stealth.webp](../infinite-horror/skills/stealth.webp) | 6062 |
| 10 | 无限恐怖 | 白刃 | [weaponry.webp](../infinite-horror/skills/weaponry.webp) | 5152 |
| 11 | 无限恐怖 | 调查 | [investigation.webp](../infinite-horror/skills/investigation.webp) | 7100 |
| 12 | 无限恐怖 | 医学 | [medicine.webp](../infinite-horror/skills/medicine.webp) | 6312 |
| 13 | 无限恐怖 | 科学 | [science.webp](../infinite-horror/skills/science.webp) | 6176 |
| 14 | 无限恐怖 | 说服 | [persuasion.webp](../infinite-horror/skills/persuasion.webp) | 5738 |
| 15 | 无限恐怖 | 威吓 | [intimidation.webp](../infinite-horror/skills/intimidation.webp) | 4790 |
| 16 | 无限恐怖 | 生存 | [survival.webp](../infinite-horror/skills/survival.webp) | 8086 |

## ImageGen 最终提示词

```text
Use case: style-transfer. Asset type: one production RPG skill sprite sheet, a precisely aligned 4-by-4 atlas. Replace every painting in the supplied sample atlas with new skill artwork for the same game. Use image 1 as the original atlas, matching its uniform matrix, full-bleed art, painterly look, varied luminous colors, inky shadows and clarity at small sizes. Keep the boundary positions and exact 1:1 outer shape. All sixteen subjects must change. This ONE atlas is sliced into tiles automatically at 25%, 50% and 75% along both axes. All four columns must have equal width. All four rows must have equal height. Art for each square stops sharply at its square's edge. Tiles must touch. No padding, gutter, line, frame, rounded corners, badge or grid strokes. No writing at all, no letters, digits, labels, annotations, watermark or logo, even on the compass or on objects.
Style: premium hand-painted RPG skill paintings, dense opaque gouache, visible tapered strokes, subtle natural texture. Carved shapes, powerful rim light, simple silhouettes with solid masses of light and shadow. Use a central subject filling around 75–85% of each square, breathing room at edges, an atmospheric, darker backdrop with color and movement from edge to edge. Essential details stay safe from cropping, in the center. Clean, memorable at 32 pixels. One strong color family per painting. No clutter. Avoid busy sparks, washed-out grays, generic flat outline icons, photorealism and 3D renders. Fantasy adventure for the first 5 cells, modern paranormal action for the next 11, same painted treatment throughout. Follow this exact reading order, left to right:
ROW 1
1. Climb. Tightly framed powerful brown leather fingerless gauntlet gripping a thick golden climbing rope with a visible knot against a jagged blue-grey cliff, diagonal forearm approaching from lower left, golden sunlight on rope fibers. One anatomically natural hand.
2. Hide. A forest-green hooded medieval rogue, face shrouded, crouched in profile slipping through an ancient stone archway, cloak streaming, sharply backlit in glowing emerald mist. Clear dark hood shape.
3. Survival. Large orange-red leaping campfire between two forked sticks, crossed firewood with a little pine sprig below. Luminous hot amber on dark pine night.
4. Intimidate. A single menacing dark forged steel battle helmet shaped like a fanged sabertooth beast, front view tilted down, two large ivory fangs, narrow glowing amber eye slits, bronze trims on a blood-red background. Entirely an object.
ROW 2
1. Heal. An ivory linen bandage roll with its loose tail gently wrapping two vivid green medicinal leaves, straw gold highlights on deep forest green. Medieval herbal healing.
2. Athletics. Clear athletic adult in a dark modern tracksuit vaulting over one low concrete wall in profile, one hand on the wall, legs airborne. Bright cyan backlight and broad horizontal motion streaks. No other people.
3. Brawl. One very large clenched human fist wrapped in off-white boxing hand wraps, knuckles forward punching upwards, wrist below, sweeping golden-orange impact arc through a dark burnt-orange backdrop. No person shown beyond the fist.
4. Firearms. Recognizable close-up side view of one modern charcoal handgun, barrel pointing diagonally toward top right, small bright orange muzzle flare just inside the tile, navy blue smoke, cool metal sheen. No person, hand or target.
ROW 3
1. Stealth. A single oversized black modern tactical boot tiptoeing out of a slanted cone of pale blue searchlight on wet indigo pavement, heel raised, sole edge rim-lit. No other figures.
2. Blades. One clean sharp modern single-edged combat knife, black ribbed handle at lower left, broad silver blade pointing upper right, one bright icy turquoise glint. Deep petrol backdrop with a sweeping streak of light. No hand, no blood.
3. Investigate. Brass rimmed magnifying glass with handle lower right. A SINGLE large luminous golden fingerprint fills its dark circular lens on rich midnight purple. Few bold spiral ridges, readable even at small scale.
4. Medicine. A compact modern white hard-shell first aid kit with a teal medical plus emblem, charcoal stethoscope wrapped around it, round silver chest piece in the foreground, dark teal hospital light. Clean distinct silhouette.
ROW 4
1. Science. One brilliant pearl of energy at the center of three clearly painted luminous elliptical electron orbits with small glowing spheres, electric cyan and blue with violet edges against deep midnight blue.
2. Persuasion. Two solid overlapping sculptural speech bubbles, warm gold in front and jade behind, opposing little tails, tactile painted highlights, flowing teal atmospheric backdrop. Both bubbles completely blank with no dots or symbols.
3. Intimidation. Tight cinematic portrait of a stern fictional adult human's face with a hard glowering expression, one piercing natural eye visible, split lighting from a vivid red emergency lamp, other half in near-black navy shadow. No helmet, no mask. Dramatic diagonal slash of scarlet light.
4. Survival. A single round brass orienteering compass with large white-and-red needle on an olive and amber topographic map of gently brushed contour lines. NO letters, NO numbers, only simple ticks on the compass.
Maintain perfectly uniform 4 x 4 square atlas geometry and full opaque color to all four edges of every tile, exactly as in image 1. No captions.
```
