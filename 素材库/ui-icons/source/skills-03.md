# v4.3.0 技能图标 · 第三组 · 专业与知识

[返回技能清单](../../../文档/v4.3.0首批技能图标清单.md) · [图集原图](skills-03.png) · [同名坐标表](skills-03.json) · [图标索引](../index.json)

覆盖清单第 33–46 项。13 枚新图入库。9 个知识分支用翻开的书页衬托不同主题。知识（地理）复用[首组](skills-01.md)的 4-4 指北针与地图，与无限恐怖的生存共用一份文件。PF1e 的生存仍默认使用松枝营火。

## 本图集导出的文件

共 13 枚 PF1e 技能图标，合计 96,678 字节（94.4 KiB）。只计本表中的 WebP 文件。坐标从左上角开始，先行后列。4-2、4-3 和 4-4在 JSON 中为 `null`，跳过切图与入库。

| 序号 | 坐标 | 技能 | 图案 | WebP | 字节 |
| --- | --- | --- | --- | --- | ---: |
| 33 | 1-1 | 工艺 | 锻锤与铁砧 | [smiths-hammer.webp](../shared/smiths-hammer.webp) | 6568 |
| 34 | 1-2 | 专业 | 工匠围裙 | [artisans-apron.webp](../shared/artisans-apron.webp) | 7664 |
| 35 | 1-3 | 语言学 | 羽笔与卷轴 | [quill-scroll.webp](../shared/quill-scroll.webp) | 7426 |
| 36 | 1-4 | 法术辨识 | 解构星环 | [star-orbits.webp](../shared/star-orbits.webp) | 7228 |
| 37 | 2-1 | 知识（奥秘） | 星辉紫晶 | [lore-arcana.webp](../shared/lore-arcana.webp) | 6718 |
| 38 | 2-2 | 知识（地下城） | 火把与旋梯 | [lore-dungeons.webp](../shared/lore-dungeons.webp) | 7672 |
| 39 | 2-3 | 知识（工程） | 圆规与齿轮 | [lore-engineering.webp](../shared/lore-engineering.webp) | 6970 |
| 41 | 2-4 | 知识（历史） | 沙漏与断柱 | [lore-history.webp](../shared/lore-history.webp) | 7870 |
| 42 | 3-1 | 知识（地方） | 村镇路标 | [lore-local.webp](../shared/lore-local.webp) | 7878 |
| 43 | 3-2 | 知识（自然） | 橡实与绿叶 | [lore-nature.webp](../shared/lore-nature.webp) | 7928 |
| 44 | 3-3 | 知识（贵族） | 王冠纹章 | [lore-nobility.webp](../shared/lore-nobility.webp) | 7760 |
| 45 | 3-4 | 知识（位面） | 双色位面门 | [lore-planes.webp](../shared/lore-planes.webp) | 7652 |
| 46 | 4-1 | 知识（宗教） | 神殿烛光 | [lore-religion.webp](../shared/lore-religion.webp) | 7344 |

## 制作记录

- 使用内置 ImageGen，参考[第一组原图](skills-01.png)绘制。保留格位、笔触和明暗，按缺失内容更换主体。
- 原图 1254 × 1254 像素。按坐标表取每格 308 × 308 像素，避开相邻格接缝。用本机 Chrome 导出 128 × 128 WebP，质量 0.90。图标没有内置数字和角标。
- 图集原图 SHA-256 为 `4a87223afd32883d97d57aa235398e95a8f6ed03b5133c310301fec337029e02`。参考图 SHA-256 为 `7563b095e38f291dd105cf602506543a3d953eb7b995e51acde0d5714d67d0a3`。
- 本机对照图和离线图鉴见与仓库同级的 `RPGmap-4.3.0-UI视觉提案/技能图标-全46项/`。本组及相应复用方案已确认，已接入合集库和规则包选图器。

## 原图绘制提示词

```text
Use case: style-transfer. Asset: ONE perfectly square RPG skill sprite sheet, a technical 4-by-4 atlas to be sliced by program. The input image is the previous sprite sheet from this game. Edit that atlas by replacing every tile painting. Preserve the exact coordinates of all existing cell boundaries in the input. The new paintings must be by the same apparent artist. The outer aspect ratio is 1:1. ALL 4 columns have exactly the same width and ALL 4 rows exactly the same height. Paintings meet at clean hard edges at one quarter, one half and three quarters along each axis. No border lines, padding, gutters, frames or rounded corners. The game crops at those positions. No labels, words, letters, symbols resembling writing, logos, watermarks, runes, digits or numbers. No transparency.
Match the reference's high-end painterly RPG icon style, rich oil-gouache strokes, sharply defined silhouettes, deep dark corners, strong warm or cool rim lighting, cinematic saturated color, simple tactile objects with believable construction. One bold and memorable main shape per square, filling 75 to 85 percent of the frame, no tiny scenes, legible as a 32px toolbar icon. Graphic simplification with realistic anatomy, high tonal contrast, variety of jewel tones, lively broad brushstrokes. No busy visual clutter or excessive sparkles. Keep important elements inside the edges, all squares full-bleed. The setting of every painted cell is medieval high fantasy.
This sheet is "Professions and knowledge". Replace the original tiles with the following thirteen new symbolic paintings plus three unassigned dark square slots. Very precise 4 by 4 layout. Row order left to right:
TOP ROW — NO BOOK BASE on these four.
1. Crafting. One short-handled blacksmith's steel hammer striking the top of a dark steel anvil diagonally from top right, a compact burst of orange sparks silhouettes the anvil. Strong warm firelight on a dark russet background. Clear one hammer, one anvil.
2. Profession. A close-up front view of an artisan's rich chestnut leather work apron, brass buckles and a square stitched pouch with a few prominent wooden tool handles, a broad awl and a blue paintbrush peeking out of the pocket. Cool forest green light. No hands or heads, the APRON itself is the subject. Large graphic silhouette.
3. Linguistics. A dramatic royal blue and gold feather quill with distinct barbs sweeps diagonally over a small roll of warm parchment with one red wax seal; a deep teal atmospheric background. No text, no inscriptions, no open book.
4. Identify a spell. Three thin magical concentric gold circles of different diameters, tilted like wire armillary rings around a large eight-pointed ice-white arcane star, a single sweeping violet stream of light unravelling the outer ring into little particles. Dark purple backdrop. Clear four-point or eight-point radiant star over gold ring lines, no letters, no hands, no book, no eye.
ALL NINE PAINTINGS BELOW THIS ROW are part of the same "Knowledge" family. In every one, a distinct lenticular pair of cream-colored pages of a small OPEN BOOK runs along the very bottom of the square, in the lowest fifteen to twenty percent. Like a pedestal for the symbol above it. Golden glints and slight central crease, NO TEXT. The book must not obscure or overpower the main subject. Do not put borders around the book. Feature one different LARGE bright subject dominating each cell. No people.
SECOND ROW
1. Knowledge of the arcane. One huge sharply faceted violet amethyst crystal floating above the bottom book in a crescent of cool electric lavender stars. Bright purple and indigo. Vertical gemstone, NOT on a wand.
2. Knowledge of dungeons. A flaming orange torch in a sconce over a clearly descending spiral stairwell through a weathered stone arch, dark blue-green shadows. Golden open pages along the bottom.
3. Knowledge of engineering. Large open brass drafting dividers with twin sharp legs crossing a heavy blue steel cogwheel. Strong geometric A-like silhouette over the open book, diagonal bronze light on midnight blue. No letters, numerals or keyhole.
4. Knowledge of history. One elegant brass hourglass with amber flowing sand in front of a broken pale fluted marble column, wine red backdrop. Hourglass dominates the frame. Open cream book visible at base.
THIRD ROW
1. Local knowledge. One large rustic wooden signpost with two contrasting blank direction arms pointing left and right, the warm glowing roof of a small timber village inn behind it, at twilight. No lettering. Open book base.
2. Knowledge of nature. Giant shiny golden-brown acorn between two vivid green oak leaves against deep emerald pine forest light. Lower open book.
3. Knowledge of nobility. Simple ornate burnished gold crown with three broad points and bright red jewel, on a heraldic blue shield. Brilliant sunlight and rich royal blue backdrop. The open book at the bottom is visible.
4. Knowledge of other planes. TWO interlocking upright elliptical portals, like magical gates made from swirling mist: left azure blue, right saturated magenta, starry dark space through both of them. Above the golden open bottom book. Thick bright luminous rims, no central star.
BOTTOM ROW — same quarters and exact tile size as the rest.
1. Knowledge of religion. A single tall ivory candle with a radiant golden flame between two softly lit temple columns, rose-gold sun halo behind the flame. Burgundy shadows under a warm temple arch. Open book in the bottom of the image. Dominant candle, no symbols or writing.
2. Reserved empty square. Solid deep charcoal teal only. No book, nothing else.
3. Reserved empty square. Solid deep charcoal teal only. No book, nothing else.
4. Reserved empty square. Solid deep charcoal teal only. No book, nothing else.
The three empty cells are the final 75 percent of the bottom row only. Keep all sixteen squares perfectly uniform in size with razor-sharp boundaries. No decorative separators, letters, writing or marks in empty slots.
```
