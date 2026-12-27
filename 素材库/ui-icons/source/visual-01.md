# v4.3.0 合集库 · 视觉样稿复用

[返回技能清单](../../../文档/v4.3.0首批技能图标清单.md) · [图集原图](visual-01.png) · [同名坐标表](visual-01.json) · [图标索引](../index.json)

从 v4.3.0 视觉样稿图集中选出两幅已有图用于技能。分别取白翼表现飞行、发光的眼睛表现察觉。察言观色采用[第二组](skills-02.md)的双人对视，避免与察觉混淆。

## 本图集导出的文件

原有飞行和察觉共 13,504 字节。合集库接入后共使用 14 格，14 枚 WebP 合计 89,440 字节（87.3 KiB）。同一图案只计一次。坐标从左上角开始，先行后列。4-2 和 4-3 留空。

| 坐标 | PF1e 资源 | 图案 | WebP | 字节 |
| --- | --- | --- | --- | ---: |
| 1-1 | 火球术（法术） | 焰尾火球 | [molten-fireball.webp](../shared/molten-fireball.webp) | 6,796 |
| 1-2 | 闪电束（法术） | 风暴闪电 | [storm-bolt.webp](../shared/storm-bolt.webp) | 6,956 |
| 1-3 | 飞行（技能）、飞行术（法术） | 掠风白翼 | [soaring-wing.webp](../shared/soaring-wing.webp) | 7,280 |
| 1-4 | 昼明术（法术） | 日光轮 | [daylight-rune.webp](../shared/daylight-rune.webp) | 6,448 |
| 2-1 | 加速术（法术） | 疾行残影 | [swift-runner.webp](../shared/swift-runner.webp) | 6,762 |
| 2-2 | 解除魔法（法术） | 破除法阵 | [dispel-ward.webp](../shared/dispel-ward.webp) | 7,684 |
| 2-3 | 察觉（技能）、秘法视力（法术） | 凝视之眼 | [watchful-eye.webp](../shared/watchful-eye.webp) | 6,224 |
| 2-4 | 酸液飞溅（0环）（法术） | 翡翠酸液 | [acid-splash.webp](../shared/acid-splash.webp) | 6,210 |
| 3-1 | 长剑（动作）、长剑（物品） | 金柄长剑 | [silver-sword.webp](../shared/silver-sword.webp) | 4,860 |
| 3-2 | 长弓（动作）、长弓（物品） | 长弓与箭 | [arched-bow.webp](../shared/arched-bow.webp) | 5,024 |
| 3-3 | 护盾术（1环）（法术） | 银盾 | [arcane-shield.webp](../shared/arcane-shield.webp) | 6,672 |
| 3-4 | 治疗轻伤药水（物品） | 红色药水 | [crimson-potion.webp](../shared/crimson-potion.webp) | 5,492 |
| 4-1 | 灰狼（怪物） | 灰狼 | [grey-wolf.webp](../shared/grey-wolf.webp) | 6,244 |
| 4-4 | 地精战士（怪物） | 地精战士 | [goblin-warrior.webp](../shared/goblin-warrior.webp) | 6,788 |

## 制作记录

- 原始样稿由内置 ImageGen 生成，本次直接引用原图。
- 原图 1254 × 1254 像素。按坐标表取每格 308 × 308 像素，避开相邻格接缝。用本机 Chrome 导出 128 × 128 WebP，质量 0.90。图标没有内置数字和角标。
- 图集原图 SHA-256 为 `57afb4fad7206a7c9c647afa37ad3491f2c13a1dbaa0c88f09b6652e3ea6de9e`。
- 本机对照图和离线图鉴见与仓库同级的 `RPGmap-4.3.0-UI视觉提案/技能图标-全46项/`。合集库实机截图和原效果图对照见同级的 `合集库-实机/`。

## 原图绘制提示词

```text
Use case: stylized-concept. A 1:1 square fantasy roleplaying game UI illustration atlas for a polished tabletop desktop client. One square, containing precisely FOUR columns by FOUR rows, 16 square full-bleed illustrations that touch perfectly edge to edge on a mathematical grid. All tile widths exactly 25% all heights exactly 25% of canvas. No padding between tiles, no border strokes, no gutters, no rounded corners, no actual UI, NO text, no symbols with writing, no numbers or labels. Each tile is an individual original painted RPG spell, object, or character token icon with a strong, legible silhouette, high contrast and one single centered subject, beautiful atmospheric edge lighting, dramatic inky shadows at all edges graduating to a bright center, tactile premium gouache fantasy illustration. At tiny sizes the silhouettes must read. Use jade teal, moss, slate blue, magenta, and flame vermilion, with luminous golden glints.
Row one, left to right: (1) blazing orange molten fireball streaking diagonally toward lower left with long flame tail on dark navy; (2) brilliant jagged blue-white lightning bolt between storm clouds; (3) white wing on wind spirals on cyan sky and distant mountains for flight; (4) bright amber circular sun rune with rays on warm maroon smoke.
Row two, left to right: (1) a runner in profile with bright teal speed trails; (2) a dark blue wizard casting a glowing blue circular ward; (3) violet arcane eye with rays of light; (4) bright emerald acid projectile on deep green.
Row three, left to right: (1) elegant single bright silver longsword with golden hilt diagonally on dark teal; (2) curved bow with nocked arrow diagonally on warm maroon; (3) ornate iron shield on indigo; (4) small glowing ruby healing potion bottle on dark red.
Row four, left to right: (1) closeup head of a ferocious gray wolf on charcoal field; (2) centered close-up portrait of fictional adult rugged dark bearded knight man with a silver pauldron and amber background; (3) centered close-up portrait of a fictional adult red-haired archer woman on muted emerald backdrop; (4) centered close-up portrait of a hooded goblin bandit with olive green skin on dark crimson.
Very important: every tile must be the exact same size, in an unwavering four-by-four square grid. No text or gridlines under any circumstances.
```
