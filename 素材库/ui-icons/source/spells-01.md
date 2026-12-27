# 合集库 · 基础法术

[图集原图](spells-01.png) · [同名坐标表](spells-01.json) · [图标索引](../index.json)

用内置 ImageGen 生成整张图集，以[视觉样稿图集](visual-01.png)为画风和布局参照。按行列坐标切为 128 × 128 WebP。完整编号以同名坐标表为准。

| 坐标 | 条目 | 图案 | 类型 | WebP |
| --- | --- | --- | --- | --- |
| 1-1 | 冻结射线 | 霜晶射线 | 法术 | [frost-ray](../shared/frost-ray.webp) |
| 1-2 | 眩晕术 | 金星旋绕 | 法术 | [dazed-stars](../shared/dazed-stars.webp) |
| 1-3 | 魔法飞弹 | 紫晶飞弹 | 法术 | [violet-missiles](../shared/violet-missiles.webp) |
| 1-4 | 燃烧之手 | 喷焰之手 | 法术 | [burning-palm](../shared/burning-palm.webp) |
| 2-1 | 油腻术 | 滑步油洼 | 法术 | [slipping-boot](../shared/slipping-boot.webp) |
| 2-2 | 法师护甲 | 幽蓝护甲 | 法术 | [spectral-armor](../shared/spectral-armor.webp) |
| 2-3 | 侦测魔法 | 灵光透镜 | 法术 | [arcane-lens](../shared/arcane-lens.webp) |
| 2-4 | 光亮术 | 杖尖星光 | 法术 | [wand-light](../shared/wand-light.webp) |
| 3-1 | 稳定伤势 | 凝血绷带 | 法术 | [stilled-drop](../shared/stilled-drop.webp) |
| 3-2 | 治疗轻伤 | 绿晶之心 | 法术 | [healing-heart](../shared/healing-heart.webp) |
| 3-3 | 祝福术 | 赐福旌旗 | 法术 | [sun-banner](../shared/sun-banner.webp) |
| 3-4 | 防护邪恶 | 圣光拒爪 | 法术 | [evil-ward](../shared/evil-ward.webp) |
| 4-1 | 灼热射线 | 指尖热线 | 法术 | [searing-ray](../shared/searing-ray.webp) |
| 4-2 | 隐形术 | 朦胧兜帽 | 法术 | [empty-hood](../shared/empty-hood.webp) |
| 4-3 | 镜影术 | 三重镜像 | 法术 | [mirror-echo](../shared/mirror-echo.webp) |
| 4-4 | 蛛网术 | 银丝蛛网 | 法术 | [silver-web](../shared/silver-web.webp) |

## 生成提示词

```text
Use case: stylized-concept. Edit the reference sprite atlas into its companion page of sixteen NEW high-end painted fantasy RPG spell icons. Reference image serves as exact square 4 by 4 atlas layout and art direction only. Preserve the same four equal rows, four equal columns and full-bleed edges. Replace the contents of ALL sixteen tiles as specified in row-major order. All artwork must be original. One clear protagonist silhouette or object per tile, boldly cropped, large expressive brush strokes, warm highlights, saturated jewel colors, confident classical fantasy gouache/oil painting, deep colored shadows, atmospheric particles and dramatic directional magical light as in the reference. Keep important shapes within the inner 85% of each cell, center of action clear and easily readable at 40 pixels; the picture fills each individual square to its edge. Paint the tile independently of all neighbors. No decoration between squares, absolutely no margins, no gutters, no rim or borders, no letterforms, no type, no recognizable franchise characters, no UI, no numbers or labels or watermark. Square sheet; vertical and horizontal seams at exactly 25%, 50%, 75% of canvas. Sixteen independent square illustrations touching edge-to-edge.
Top row, left to right:
1. Ray of frost. An icy white-cyan beam shooting diagonally toward upper right, tipped with long sharply cut ice crystals and a shower of frozen shards on midnight blue.
2. Daze. The profile of a dazed auburn-haired adult male rogue with eyes shut, three bright amber stars whirling around his forehead on smoky amethyst.
3. Magic missile. A tight fan of three brilliant pink-violet star-like comet missiles with sweeping lavender tails and sharp white glowing tips, flying to the upper right on deep indigo.
4. Burning hands. A single foreshortened open casting palm at lower left releasing an explosive broad fan of gold and scarlet flames into upper right against black burgundy.
Second row, left to right:
1. Grease. A leather adventurer boot slipping sideways in a glossy black puddle of oil with gold glints splashing, moody turquoise shadows.
2. Mage armor. An empty spectral breastplate of bright translucent blue magic, front view, high elegant pauldrons emerging from swirling wisps of blue light on dark navy.
3. Detect magic. Large gold-rimmed round magnifying lens revealing a luminous violet gem with violet aura, dark purple background.
4. Light. A small radiant golden point with strong star-shaped rays blooming on the tip of a simple wooden wand, single bright star on midnight blue.
Third row, left to right:
1. Stabilize. Single ruby-red suspended droplet of blood held still in an emerald halo over soft pale cream bandages on dark forest green, no injury.
2. Cure light wounds. Golden healing light flowing between a pair of cupped hands and coalescing into a glowing rich green crystalline heart, dramatic green background.
3. Bless. One flowing red and gold heraldic banner with a simple golden sun embroidered on it, washed in slanting golden heavenly sunlight, bright amber backdrop.
4. Protection from evil. A deep crimson claw approaching a gleaming circular vertical gold magic barrier, sparks at the point of contact, stormy dark red shadows.
Bottom row, left to right:
1. Scorching ray. A narrow straight red-hot laser beam from a glowing raised fingertip at lower left, slicing across a deep red smoky tile to upper right, flecks of molten orange.
2. Invisibility. One front view of an empty teal hood with no face, one half softly dissolving into pale cyan mist, dark blue backdrop.
3. Mirror image. Three copies of the same elegant dark-haired adult mage in overlapping profile, offset like repeated silhouettes in shimmering lilac-blue with opal highlights on dark purple.
4. Web. A strong wide radial spider web of taut glistening silver silk with beaded dew, radiating from an off-center knot against a shadowy olive-green forest, no spider.
```
