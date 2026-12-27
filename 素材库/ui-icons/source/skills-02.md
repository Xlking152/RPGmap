# v4.3.0 技能图标 · 第二组 · 行动与交互

[返回技能清单](../../../文档/v4.3.0首批技能图标清单.md) · [图集原图](skills-02.png) · [同名坐标表](skills-02.json) · [图标索引](../index.json)

覆盖清单第 17–32 项。13 枚新图入库，另 3 项直接引用已有图。[飞行与察觉](visual-01.md)取自样稿，交涉沿用[首组](skills-01.md)的对话气泡。特技与无限恐怖的运动互列备选，分别以金缎空翻、翻越矮墙为默认图。

## 本图集导出的文件

共 13 枚 PF1e 技能图标，合计 92,402 字节（90.2 KiB）。只计本表中的 WebP 文件。坐标从左上角开始，先行后列。4-2、4-3 和 4-4在 JSON 中为 `null`，跳过切图与入库。

| 序号 | 坐标 | 技能 | 图案 | WebP | 字节 |
| --- | --- | --- | --- | --- | ---: |
| 17 | 1-1 | 特技 | 金缎空翻 | [tumbling-arc.webp](../shared/tumbling-arc.webp) | 7146 |
| 18 | 1-2 | 游泳 | 破浪游泳 | [wave-stroke.webp](../shared/wave-stroke.webp) | 8524 |
| 20 | 1-3 | 骑术 | 马首与缰绳 | [bridled-horse.webp](../shared/bridled-horse.webp) | 7126 |
| 21 | 1-4 | 驯养动物 | 安抚猎犬 | [calm-hound.webp](../shared/calm-hound.webp) | 7524 |
| 22 | 2-1 | 脱逃 | 挣断绳索 | [broken-rope.webp](../shared/broken-rope.webp) | 6304 |
| 23 | 2-2 | 解除装置 | 铜锁与挑针 | [gear-lock.webp](../shared/gear-lock.webp) | 7438 |
| 24 | 2-3 | 巧手 | 指尖金币 | [coin-flip.webp](../shared/coin-flip.webp) | 5438 |
| 26 | 2-4 | 察言观色 | 冷暖对视 | [reading-faces.webp](../shared/reading-faces.webp) | 6428 |
| 27 | 3-1 | 唬骗 | 狐狸藏牌 | [fox-bluff.webp](../shared/fox-bluff.webp) | 7184 |
| 29 | 3-2 | 易容 | 孔雀羽假面 | [feather-mask.webp](../shared/feather-mask.webp) | 7666 |
| 30 | 3-3 | 表演 | 金弦里拉琴 | [golden-lyre.webp](../shared/golden-lyre.webp) | 7578 |
| 31 | 3-4 | 估价 | 透镜下的红宝石 | [ruby-loupe.webp](../shared/ruby-loupe.webp) | 7330 |
| 32 | 4-1 | 使用魔法装置 | 发光晶杖 | [crystal-wand.webp](../shared/crystal-wand.webp) | 6716 |

## 制作记录

- 使用内置 ImageGen，参考[第一组原图](skills-01.png)绘制。保留格位、笔触和明暗，按缺失内容更换主体。
- 原图 1254 × 1254 像素。按坐标表取每格 308 × 308 像素，避开相邻格接缝。用本机 Chrome 导出 128 × 128 WebP，质量 0.90。图标没有内置数字和角标。
- 图集原图 SHA-256 为 `f5104fab3f871b434d3f21034fc8ef650ce021ce0e83268fe137cbb1edd8d0ae`。参考图 SHA-256 为 `7563b095e38f291dd105cf602506543a3d953eb7b995e51acde0d5714d67d0a3`。
- 本机对照图和离线图鉴见与仓库同级的 `RPGmap-4.3.0-UI视觉提案/技能图标-全46项/`。本组及相应复用方案已确认，已接入合集库和规则包选图器。

## 原图绘制提示词

```text
Use case: style-transfer. Asset: ONE perfectly square RPG skill sprite sheet, a technical 4-by-4 atlas to be sliced by program. The input image is the previous sprite sheet from this game. Edit that atlas by replacing every tile painting. Preserve the exact coordinates of all existing cell boundaries in the input. The new paintings must be by the same apparent artist. The outer aspect ratio is 1:1. ALL 4 columns have exactly the same width and ALL 4 rows exactly the same height. Paintings meet at clean hard edges at one quarter, one half and three quarters along each axis. No border lines, padding, gutters, frames or rounded corners. The game crops at those positions. No labels, words, letters, symbols resembling writing, logos, watermarks, runes, digits or numbers. No transparency.
Match the reference's high-end painterly RPG icon style, rich oil-gouache strokes, sharply defined silhouettes, deep dark corners, strong warm or cool rim lighting, cinematic saturated color, simple tactile objects with believable construction. One bold and memorable main shape per square, filling 75 to 85 percent of the frame, no tiny scenes, legible as a 32px toolbar icon. Graphic simplification with realistic anatomy, high tonal contrast, variety of jewel tones, lively broad brushstrokes. No busy visual clutter or excessive sparkles. Keep important elements inside the edges, all squares full-bleed. The setting of every painted cell is medieval high fantasy.
This sheet is "Movement and interaction". There are 13 paintings then 3 unassigned dark square slots in the last row. Strict layout, left to right:
TOP ROW — four different paintings.
1. Acrobatics. A nimble adult fantasy acrobat doing a dynamic airborne sideways somersault, visibly upside-down and tucked in mid-flip. A curling golden scarf traces a single graceful semicircle around the agile silhouette. Simple deep midnight cobalt background, golden rim light. Whole body inside square.
2. Swimming. Clear athletic adult swimmer doing an energetic front crawl in profile at water level, one tan muscular arm reaching forwards emerging from a single teal curling ocean wave. Strong white spray, sunlight on skin and sapphire sea. No modern gear.
3. Riding. Close profile of an elegant chestnut horse head with dark flowing mane and a red leather bridle and taut reins, striking against an amber backlit sky. Both ears clear. Only the horse.
4. Animal handling. A friendly tawny wolfhound with one ear tipped, eyes relaxed, muzzle tilted up to touch a gentle open human palm entering the frame from the right. Forest green atmosphere with sunlit hair, distinct dog silhouette.
SECOND ROW — four different paintings.
1. Escape. Two wrists in worn leather bracers wrenching apart, tearing through a loop of thick golden rope with clearly parted, frayed ends. Diagonal outward motion. Strong warm yellow edges on rich dark oxblood background. The hands are outside the crop, focus on the snapping rope.
2. Disable device. A large antique brass lock with a black, unmistakable keyhole and a toothed gear behind it, crossed by a fine silver lockpick. Emerald-black shadows, bright gold edges. Clean shape, no hand.
3. Sleight of hand. A single bright round gold coin spinning just above two poised slender fingertips rising from the bottom. One gold swoosh traces its path. Dark plum and crimson velvet. Blank gleaming face of coin, no writing.
4. Sense motive. Dramatic close-up of two opposing adult human profiles reading each other, one in turquoise shadow at left, the other in warm amber light at right. Two lit eyes aligned, central negative space. Tight face composition facing each other, no masks.
THIRD ROW — four different paintings.
1. Bluff. Close-up of a shrewd red fox, one eye narrowed and a knowing sly smile, partly concealing behind a fan of three blank playing cards with deep red backs and yellow edges. Luminous orange fox on indigo shadows, the cards are blank. Large simple trickster silhouette.
2. Disguise. One ivory masquerade half-mask with gold trim and an elegant curling peacock feather, seen at a slight angle against deep violet velvet; unmistakably hollow eye openings. No human face.
3. Performance. A gilded small lyre with a graceful U-shaped body, a few bright parallel golden strings and a curling ribbon of warm musical light; radiant yellow against garnet. No musical notation.
4. Appraisal. One large brilliantly faceted ruby gemstone under a prominent circular jeweler's lens on dark blue-green fabric, gemstone blazing rose-red under a sharp white glint. No hands.
BOTTOM ROW — four equal square slots as before. Keep the original bottom row height exactly.
1. Use magic device. Macro of a carved ebony wand with a radiant brilliant glowing cyan crystal tip, angled from lower left to upper right, a swirling white-blue magical wisp spiraling around the tip on deep midnight sapphire, gold inlaid stem. Large dominant silhouette, no hands.
2. Reserved empty square, solid deep charcoal teal only.
3. Reserved empty square, solid deep charcoal teal only.
4. Reserved empty square, solid deep charcoal teal only.
The three empty slots are the final 75 percent of the bottom row only. Full opaque color to every edge. This is one 4 x 4 sprite atlas. Do not shift, merge, recenter or enlarge any cells. No decorative separators, writing or marks in the three reserved cells.
```
