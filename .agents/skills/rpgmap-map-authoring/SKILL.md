---
name: rpgmap-map-authoring
description: RPGmap 标准战术地图制作与校验工作流。涵盖题材与格数规划、查阅 素材库/资源索引.json、编写声明式 map-source.json、调用 build-standard-map.mjs 装配六层可破坏静态 SVG、运行 validate-map-source.mjs 打包前质量门禁以及打包导出 .rpgmap 外置归档。
---

# RPGmap 标准地图制作指南（v3.7.0+）

## 一、标准制图流水线

1. **选定题材与网格规模**：
   - 题材枚举：`neutral-nature`（通用自然）、`song-east`（宋代东方）、`classic-fantasy`（经典奇幻）。
   - 标准比例：`1 格 = 5 ft = 1.5 m`，素材绘制基准 `pixelsPerGrid: 128`；逻辑地图坐标默认米制（`metersPerUnit: 1`，`width = gridCols * gridSizeMeters`，`height = gridRows * gridSizeMeters`）。
2. **查阅公共素材索引**：
   - 打开 `素材库/资源索引.json`（`formatVersion: 2`，Schema 见 `素材库/schema/asset-index.v2.schema.json`）。
   - 旧素材库中的 L4/L3 配对仍指实体和对应残骸，沿用 `pairingMode: "paired"` 时确认像素尺寸一致。新图的废墟底纹填在 `L1`，优先用无缝贴图。留空 `assetId` 可自动生成占位图元和默认底纹。
   - 新图优先按建筑和地块选不同的 L1 底纹，见 [分区废墟示例](../../../examples/ruin-surfaces/README.md) 和 [离线图鉴](../../../examples/ruin-surfaces/index.html)。用地表分块、土包或一楼结构的 `ruinAssetId` 沿用占地，整栋专属图用 `L1.patches[]` 加 `fit: "cover"`。检查跨墙爆破时屋内外不同，重叠破口的纹理连续。
   - **禁止把整个 `素材库/` 打包进地图包**，仅将本图实际引用的素材复制进 `.rpgmap` 的 `assets/`。
3. **编写声明式 `map-source.json`**：
   - 在 `maps/<map-id>/map-source.json`（或临时制作目录）声明元信息。v4.2 新图使用 `surfaceLayerVersion: 2`，按下表填写 L0 至 L5，再添加楼层、出生点与视点。
4. **运行装配器与自动化质量门禁**：
   ```powershell
   # 仅校验声明式源目录（自动调用 build-standard-map 装配后校验）
   node scripts/validate-map-source.mjs maps/<map-id> --min-slots 6

   # 装配、校验并打包为外置 .rpgmap 归档
   node scripts/build-standard-map.mjs maps/<map-id> --out artifact/content-packages/<id>-<version>.rpgmap

   # 分区较多的图可在上面的装配命令加 --bake-l1，用本机 Chrome 预合成整图底纹。
   # 对已生成的 .rpgmap 归档复核
   node scripts/validate-map-source.mjs artifact/content-packages/<id>-<version>.rpgmap
   ```
5. **外置交付登记**：
   - 地图包仅通过 `.rpgmap` 归档外置交付（桌面端放入 `resources/bundled-maps/`），严禁将散装地图源码、`runtime.svg` 或动态居民精灵混入 `resources/app/`。
   - 已发布的地图版本与指纹不可原地覆盖，内容变更必须升级地图 `version`。

## 二、v4.2 六层地图与核心契约速查

| 层次 / 字段 | 职责与递进规则 | 关键必填 / 可选字段 |
| --- | --- | --- |
| **L0 坑洞** | 首次完全摧毁默认深度 0 米，再次摧毁可加深重叠区。困难地形，无视野遮挡 | 可选 `L0.assetId` 或 `L0.file` |
| **L1 废墟** | 按原位置显露，只算困难地形 | 默认 `L1.assetId` 或 `L1.file`，可用 `L1.patches[]` 分区、`L1.blendMeters` 过渡 |
| **L2 地表** | 草地、碎石、土路等，默认普通地形 | `L2.patches[]` 内按需加 `difficultTerrain: true` |
| **L3 流体** | 水、岩浆等静态区域 | `L3.liquidBodies[]`，如 `{ id, kind: "water", waterLevelMeters, polygon }` 或 `{ id, kind: "lava", polygon }` |
| **L4 结构** | 楼板、墙、门窗、桥与树干。墙在其高度内阻挡移动和视线 | `L4[]` 填 `id`、`floorId`、`category`、`polygon` 或 `x,y,width,height`，可设 `blockingHeightMeters`、`doors[]` |
| **L5 装饰** | 贴地家具、杂物、灌木等，默认可穿过，不遮挡视线，无高度 | `L5[]` 填位置和所属 `floorId`，仅按需加 `difficultTerrain: true` |
| **桥梁 (`bridgeOverWater`)** | 以跨水桥为中心破坏一层时露出下方 L3 水面 | `bridgeOverWater: true`, `blocksMovement: false`, `blocksVision: false` |
| **高程区 (`terrainElevationZones`)** | 连续正负地表高程（负高程洼地可触发静态灌水，正高程山丘支持山顶俯视） | `{ id, kind: "depression" \| "hill", elevationMeters, polygon }` |
| **静态灌水 (`floodRules`)** | 事件驱动确定性 BFS：当低洼区 `elevationMeters < waterLevelMeters` 且与水体连通（无完好 L4 墙阻隔）时标记为 `flooded` | 装配器默认注入 `mode: "static-bfs"` |
| **命名出生点 (`spawnPoints`)** | 供 MCP `get_map_state` 与 `transition_scene_tokens` 跨图迁团与队形排布使用 | `{ id, name, label?, x, y, elevationMeters?, radiusMeters=4.5, facingDeg?, defaultFormation: "compact" \| "spread" }` |

**楼层与判定**

- 用 `floors[]` 声明 `L4-1`、`L4-2` 等，按 `floorIndex` 从 0 起排列，填写 `baseElevationMeters`。上层用 `floorSlab.polygon` 定义承重面，`cutoutPolygon` 定义绘图轮廓。相同坐标的楼层共用一张地图，楼梯连接可标 `stair: true`。
- 树用 L4 的 `category: "tree"`。贴图保留树冠尺寸，中心树干直径 `trunkDiameterMeters` 默认 0.6 米，阻挡高度 `blockingHeightMeters` 默认 3 米。只有树干参与视线和通行判定。
- 单独绘制困难地形可用 `difficultTerrainZones: [{ id, floorId, polygon }]`，省略楼层时作用于地面。
- 无破坏保留原图。破坏 X 层从指定层向下裁切，二楼破坏一层露出一楼，破坏两层露出 L1。炸成废墟和完全摧毁分别在选区内清除所有上层内容，露出 L1、L0。新事件的 L0、L1 不显示旧水面和灌水。
- v3.7 至 v4.1 的旧图源可以保留 L2 水体和 L3 残骸字段。旧图导出使用原始 `data`，内置战术图的运行时结果可通过 `prepareMapPackage` 或装配器的 `runtimeData` 检查。禁止把运行时适配结果覆盖写回已发布归档。

## 三、最小可运行 `map-source.json` 模板

```json
{
  "id": "demo-river-crossing",
  "name": "溪谷石桥",
  "version": "1.0.0",
  "theme": "neutral-nature",
  "gridCols": 24,
  "gridRows": 18,
  "gridSizeMeters": 1.5,
  "pixelsPerGrid": 128,
  "surfaceLayerVersion": 2,
  "L2": { "fill": "#c7c4ae" },
  "L3": {
    "liquidBodies": [
      {
        "id": "creek-main",
        "name": "山溪",
        "kind": "water",
        "waterLevelMeters": 0,
        "polygon": [[0, 11], [36, 11], [36, 16], [0, 16]]
      }
    ]
  },
  "terrainElevationZones": [
    {
      "id": "north-ridge",
      "name": "北侧高地",
      "kind": "hill",
      "elevationMeters": 4,
      "polygon": [[2, 1], [16, 1], [16, 7], [2, 7]]
    }
  ],
  "L4": [
    {
      "id": "bridge-timber",
      "name": "木桥",
      "category": "bridge",
      "material": "wood",
      "bridgeOverWater": true,
      "blocksMovement": false,
      "blocksVision": false,
      "x": 15,
      "y": 10.5,
      "width": 6,
      "height": 6
    },
    {
      "id": "watch-hut",
      "name": "哨屋",
      "category": "building",
      "material": "stone",
      "blockingHeightMeters": 4,
      "x": 24,
      "y": 3,
      "width": 6,
      "height": 5,
      "doors": [
        {
          "id": "watch-hut-door",
          "name": "哨屋木门",
          "x": 26,
          "y": 7.6,
          "width": 1.5,
          "height": 0.6
        }
      ]
    }
  ],
  "L5": [
    { "id": "barrel", "x": 23, "y": 4, "width": 1, "height": 1 }
  ],
  "spawnPoints": [
    {
      "id": "spawn_south_road",
      "name": "南岸大道",
      "label": "南岸入口",
      "x": 18,
      "y": 21,
      "elevationMeters": 0,
      "radiusMeters": 4.5,
      "facingDeg": 0,
      "defaultFormation": "compact"
    }
  ]
}
```

## 四、常见校验报错排查表

| 错误码 | 原因 | 修复方式 |
| --- | --- | --- |
| `missing_l3_ruin_mapping` | 可破坏 L4 实体无法解析到任何 L3 废墟来源 | 补充 `ruinAssetId`、`artAssets.ruins[ruinStyle\|category]` 或 `artAssets.rubbleAtlas` |
| `paired_ruin_missing` / `paired_ruin_size_mismatch` | `pairingMode: "paired"` 资产缺废墟条目，或 L4 与 L3 像素宽高不一致 | 在 `素材库/资源索引.json` 补齐对应 L3 条目并统一像素尺寸 |
| `missing_asset_file` / `missing_svg_asset` | `artAssets` 或 SVG 引用的包内路径不存在 | 核对相对路径（需以 `assets/` 开头）并确保文件已写入 `assets` Map |
| `unsafe_svg_element` / `external_svg_reference` | SVG 含 `<script>`、事件属性、外链 `http(s)://` 或 `data:` | 移除脚本与外链，仅使用标准静态 SVG namespace 与包内相对资源 |
| `polygon_self_intersecting` / `polygon_zero_area` | 多边形边交叉或退化 | 调整顶点顺序（顺/逆时针环绕），移除重复点或共线折叠 |
| `polygon_out_of_bounds` | 顶点超出 `[0, width] × [0, height]` | 将坐标收束至地图范围内（容差 `1e-3`） |
| `invalid_difficult_terrain` / `unknown_difficult_terrain_floor` | 困难地形 ID 重复或楼层无效 | 提供唯一 ID 并核对 `floorId` |
| `invalid_door_host` | 门的 `hostFeatureId` 不存在或指向自身 | 改为有效的宿主建筑/墙体 `feature.id` |
| `spawn_point_blocked` / `spawn_point_insufficient_slots` | 出生点卡墙、落水，或默认队形下无障碍槽位少于 `minPartySlots`（默认 6） | 将出生点移至开阔路面或桥面，或适当扩大周边通行空间 |
| `duplicate_spawn_point_id` | 存在重复的 `spawnPoints[].id` | 确保每个出生点 ID 全局唯一 |
| `asset_size_warning` / `asset_size_limit_exceeded` | 单包素材超过 25 MB 告警 / 超过 80 MB 阻断 | 压缩为 WebP、裁掉未引用图片或拆分为多张地图 |
