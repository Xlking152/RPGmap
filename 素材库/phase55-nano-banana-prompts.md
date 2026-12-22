# Phase 5.5 Nano Banana 待补齐写实素材清单与抠图管线

> **当前阻塞状态**：Nano Banana 生图模型于 `2026-12-21T21:52+08:00` 触发配额上限：
> `RESOURCE_EXHAUSTED (HTTP 429): You have exhausted your capacity on this model. Your quota will reset after 4h37m6s.`
>
> 本清单列出全部 **17 张**待配额重置后批量生成的写实素材（A 组酒馆 7 张 + B 组宋风 4 张 + C 组破坏贴花 8 张，其中 `l4_song_table_chairs` 已由本轮早期生图入库为 `song-baxian-table.webp`），全部统一：
> - **视角铁律**：`strictly 90-degree top-down orthographic VTT battlemap view, zero isometric tilt, no perspective distortion`
> - **光影铁律**：左上 45° 顶侧主光源 + 写实厚涂手绘材质与自然 AO
> - **透明底规范**：纯白底 `#FFFFFF` 或绿幕 `#00FF00`、完整居中不裁边、无铺地长投影、无假棋盘格
> - **一键抠图转 WebP 命令**：`node scripts/cutout-to-webp.mjs <jobs.json>`（已就绪：[cutout-to-webp.mjs](file:///c:/Users/15210/Documents/ChatGPT/RPG地图代码修改/scripts/cutout-to-webp.mjs)）

## 已由 Nano Banana 实机生成并保留在 `素材库/` 的 3 件真写实素材

| 资源 ID | 文件 | 尺寸 / 字节 | 图层 / 题材 |
| --- | --- | --- | --- |
| `cf-l4-wood-plank-floor` | `素材库/classic-fantasy/L4/wood-plank-floor.webp` | 512×512 / 45,232 B | L4 / `classic-fantasy` |
| `se-l2-song-interior-brick-floor` | `素材库/song-east/L2/song-interior-brick-floor.webp` | 512×512 / 27,892 B | L2 / `song-east` |
| `se-l4-song-baxian-table` | `素材库/song-east/L4/song-baxian-table.webp` | 256×256 / 9,450 B | L4 / `song-east` |

## A 组：边境酒馆写实室内与屋顶件（落盘 `素材库/classic-fantasy/L4/`）

1. `l4_tavern_stairs_up.webp`（512×288，`bgMode: "white"`）
   - Prompt: `strictly 90-degree top-down orthographic VTT battlemap prop, thick aged oak wooden staircase ascending from left to right, handrails with top-left 45-degree cast shadow, left steps shaded rising brighter toward upper landing on right, hand-painted realistic dark fantasy wood grain, isolated centered on pure flat #FFFFFF background, no outer shadow, no text, no arrows`
2. `l4_tavern_stairs_down.webp`（512×288，`bgMode: "white"`）
   - Prompt: `strictly 90-degree top-down orthographic VTT battlemap prop, wooden staircase descending into a recessed dark stone-rimmed stairwell pit from right to left, top right step bright warm oak progressively darkening into deep ambient shadow on left, hand-painted realistic style, isolated centered on pure flat #FFFFFF background, no text, no arrows`
3. `l4_tavern_rug_crimson.webp`（512×288，`bgMode: "white"`）
   - Prompt: `strictly 90-degree top-down orthographic VTT battlemap prop, worn aged crimson woven tavern rug with subtle faded gold damask motif, natural creases and frayed tassels along short ends, realistic hand-painted fabric weave, isolated centered on pure flat #FFFFFF background, no drop shadow`
4. `l4_tavern_bar_counter.webp`（512×192，`bgMode: "white"`）
   - Prompt: `strictly 90-degree top-down orthographic VTT battlemap prop, heavy aged oak medieval tavern bar counter seen straight from above with wooden kegs, brass tankards, glass ale mugs and spilled ring stains, top-left 45-degree lighting, isolated centered on pure flat #FFFFFF background, no drop shadow`
5. `l4_tavern_stool_wood.webp`（256×256，`bgMode: "white"`）
   - Prompt: `strictly 90-degree top-down orthographic VTT battlemap prop, single round rustic oak tavern bar stool with worn seat grain and subtle bevel lighting, isolated centered on pure flat #FFFFFF background, no drop shadow`
6. `l4_tavern_hearth_stone.webp`（512×320，`bgMode: "white"`）
   - Prompt: `strictly 90-degree top-down orthographic VTT battlemap prop, realistic cobblestone medieval tavern fireplace hearth seen straight from above with charred logs, glowing embers, warm orange firelight and soot-stained bricks, isolated centered on pure flat #FFFFFF background`
7. `l4_tavern_roof_cutout.webp`（1024×640，`bgMode: "white"`）
   - Prompt: `strictly 90-degree top-down orthographic VTT battlemap cutout, realistic medieval fantasy tavern pitched roof with weathered terracotta-brown wooden shingle tiles, central horizontal timber ridge beam dividing brighter sunlit north slope and darker south slope, subtle green moss, one small stone chimney near upper center, isolated centered on pure flat #FFFFFF background, no outer shadow, no checkerboard`

## B 组：北宋兰州城写实建筑与宋风家具件（落盘 `素材库/song-east/L4/`）

1. `l4_song_roof_grey_tile_cutout.webp`（1024×640，`bgMode: "white"`）
   - Prompt: `strictly 90-degree top-down orthographic VTT battlemap cutout, Northern Song Dynasty Chinese gray-blue cylindrical clay tile pitched roof with central ridge beam, sculpted chiwen finials, curved tile ribs, subtle moss, top-left 45-degree lighting, isolated centered on pure flat #FFFFFF background, no outer shadow, no checkerboard`
2. `l4_song_bed_carved.webp`（512×384，`bgMode: "white"`）
   - Prompt: `strictly 90-degree top-down orthographic VTT battlemap prop, Northern Song Dynasty carved dark rosewood canopy bed seen straight from above, corner posts, realistic folded indigo-blue cotton quilt creases and embroidered silk pillows, isolated centered on pure flat #FFFFFF background, no outer shadow`
3. `l4_song_screen_altar.webp`（640×256，`bgMode: "white"`）
   - Prompt: `strictly 90-degree top-down orthographic VTT battlemap prop, Northern Song Dynasty lacquered folding landscape screen tightly behind a long dark rosewood altar table holding bronze incense burner, celadon porcelain vases and rolled parchment scroll, top-left 45-degree lighting, isolated centered on pure flat #FFFFFF background, no outer shadow`
4. `l4_song_table_chairs.webp`（512×512，`bgMode: "white"`）
   - Note: 已有 `song-baxian-table.webp`（256×256），可按需升级 512px。

## C 组：写实破坏坑洞与元素边缘贴花 Decal（分别落盘 `L0/`、`L1/`、`L3/`）

> 所有 C 组边缘贴花建议在 `scripts/cutout-to-webp.mjs` 中开启 `radialFade: true, innerRatio: 0.60, outerRatio: 0.96`，保证外圈 100% 平滑透明无硬框。

1. `素材库/L0/l0_crater_base_deep.webp`（768×768，`bgMode: "white"`, `radialFade: true`）：`irregular jagged deep blasted crater bottom with layered broken bedrock, steep inner rim shadows, dark abyss center`
2. `素材库/L1/l1_rim_fire_embers.webp`（768×768，`bgMode: "white"`, `radialFade: true`）：`scorched soot-blackened irregular blast ring decal with charred cracked earth, subtle glowing dark-red embers and ash, hollow clear center`
3. `素材库/L1/l1_rim_bludgeoning_cracks.webp`（768×768，`bgMode: "white"`, `radialFade: true`）：`realistic radial impact fracture cracks and scattered irregular stone pebbles dust ring decal, hollow center`
4. `素材库/L1/l1_rim_force_rift.webp`（768×768，`bgMode: "white"`, `radialFade: true`）：`restrained realistic arcane dark-violet and cold-blue energy scorch fissure ring decal, fractured stone edge, hollow center`
5. `素材库/L1/l1_rim_acid_scorch.webp`（768×768，`bgMode: "white"`, `radialFade: true`）：`corroded blackened mud ring decal with wet dark-green acid puddles and subtle tiny foam bubbles, hollow center`
6. `素材库/L1/l1_rim_cold_frost.webp`（768×768，`bgMode: "white"`, `radialFade: true`）：`realistic translucent ice crystal shards, cracked frozen glaze and feathery white frost ring decal, hollow center`
7. `素材库/L3/l3_rubble_irregular_stone.webp`（768×768，`bgMode: "white"`, `radialFade: true`）：`irregularly scattered broken brick and stone rubble mound decal fading naturally into isolated small pebbles at edges, zero rectangular border`
8. `素材库/L3/l3_rubble_irregular_wood.webp`（768×768，`bgMode: "white"`, `radialFade: true`）：`irregularly scattered shattered dark timber beams, splintered planks and cracked clay roof tiles rubble decal fading naturally at edges, zero rectangular border`

## 挂载键名契约（已接入 `src/render/scene-renderer.js`）

```json
"artAssets": {
  "decals": {
    "craterRim": "assets/l0_02_crater_rim_ring.webp",
    "fire": "assets/l1_rim_fire_embers.webp",
    "bludgeoning": "assets/l1_rim_bludgeoning_cracks.webp",
    "force": "assets/l1_rim_force_rift.webp",
    "acid": "assets/l1_rim_acid_scorch.webp",
    "cold": "assets/l1_rim_cold_frost.webp",
    "lightning": "assets/l1_rim_lightning_scorch.webp",
    "slabBreach": "assets/l0_02_crater_rim_ring.webp"
  }
}
```
