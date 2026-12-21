---
name: rpgmap-map-authoring
description: RPGmap v3.7.0+ 标准战术地图制作与校验工作流。涵盖题材与格数规划、查阅 素材库/资源索引.json、编写声明式 map-source.json、调用 build-standard-map.mjs 装配 5 层可破坏静态 SVG、运行 validate-map-source.mjs 打包前质量门禁以及打包导出 .rpgmap 外置归档。
---

# RPGmap 标准地图制作指南（v3.7.0+）

## 一、标准制图流水线

1. **选定题材与网格规模**：
   - 题材枚举：`neutral-nature`（通用自然）、`song-east`（宋代东方）、`classic-fantasy`（经典奇幻）。
   - 标准比例：`1 格 = 5 ft = 1.5 m`，素材绘制基准 `pixelsPerGrid: 128`；逻辑地图坐标默认米制（`metersPerUnit: 1`，`width = gridCols * gridSizeMeters`，`height = gridRows * gridSizeMeters`）。
2. **查阅公共素材索引**：
   - 打开 `素材库/资源索引.json`（`formatVersion: 2`，Schema 见 `素材库/schema/asset-index.v2.schema.json`）。
   - 优先选用 `pairingMode: "paired"` 的 L4/L3 成对单体资产（确认二者像素尺寸完全一致）；缺失贴图时可留空 `assetId`，由装配器生成干净的占位矢量图元和默认废墟底纹。
   - **禁止把整个 `素材库/` 打包进地图包**，仅将本图实际引用的素材复制进 `.rpgmap` 的 `assets/`。
3. **编写声明式 `map-source.json`**：
   - 在 `maps/<map-id>/map-source.json`（或临时制作目录）声明元信息、`L0`/`L1`/`L2`、`terrainElevationZones`、`L4` 实体与门、`spawnPoints`、`viewpoints`。
4. **运行装配器与自动化质量门禁**：
   ```powershell
   # 仅校验声明式源目录（自动调用 build-standard-map 装配后校验）
   node scripts/validate-map-source.mjs maps/<map-id> --min-slots 6

   # 装配、校验并打包为外置 .rpgmap 归档
   node scripts/build-standard-map.mjs maps/<map-id> --out artifact/content-packages/<id>-<version>.rpgmap

   # 对已生成的 .rpgmap 归档复核
   node scripts/validate-map-source.mjs artifact/content-packages/<id>-<version>.rpgmap
   ```
5. **外置交付登记**：
   - 地图包仅通过 `.rpgmap` 归档外置交付（桌面端放入 `resources/bundled-maps/`），严禁将散装地图源码、`runtime.svg` 或动态居民精灵混入 `resources/app/`。
   - 已发布的地图版本与指纹不可原地覆盖，内容变更必须升级地图 `version`。

## 二、5 层可破坏与核心契约速查

| 层次 / 字段 | 职责与递进规则 | 关键必填 / 可选字段 |
| --- | --- | --- |
| **L0**（完全破坏区） | 深炸坑、裸露基岩；继续受击每次加深 `-5 ft` / `-1.524 m` | 可选 `L0.assetId` 或 `L0.file`（缺省自动内联深坑 SVG） |
| **L1**（轻型破坏区） | 焦土、龟裂地表、浅坑 | 可选 `L1.assetId` 或 `L1.file`（缺省自动内联焦土 SVG） |
| **L2**（标准地表与水体） | 常规地表与水体；水体免疫陆地炸坑 | `L2.waterBodies[]`: `{ id, isWater: true, waterLevelMeters, polygon }` |
| **L3**（实体专属废墟） | 建筑瓦砾、倒木残桩；无遮挡/无高度/可通行，`terrainTag: "rubble"` | 可破坏 L4 必须能解析到 `ruinAssetId` / `artAssets.ruins` / `artAssets.rubbleAtlas` |
| **L4**（完好实体） | 建筑、墙体、树木、桥梁、门；带高度、2D 视野遮挡与碰撞 | `id`, `category`, `material`, `polygon`/`x,y,width,height`, `blockingHeightMeters`, `doors[]`, `bridgeOverWater` |
| **桥梁 (`bridgeOverWater`)** | 跨水桥面：第 1 击打穿 L4 直接露出 L2 水面，不生成陆地 L3 废墟或 L1/L0 坑 | `bridgeOverWater: true`, `blocksMovement: false`, `blocksVision: false` |
| **高程区 (`terrainElevationZones`)** | 连续正负地表高程（负高程洼地可触发静态灌水，正高程山丘支持山顶俯视） | `{ id, kind: "depression" \| "hill", elevationMeters, polygon }` |
| **静态灌水 (`floodRules`)** | 事件驱动确定性 BFS：当低洼区 `elevationMeters < waterLevelMeters` 且与水体连通（无完好 L4 墙阻隔）时标记为 `flooded` | 装配器默认注入 `mode: "static-bfs"` |
| **命名出生点 (`spawnPoints`)** | 供 MCP `get_map_state` 与 `transition_scene_tokens` 跨图迁团与队形排布使用 | `{ id, name, label?, x, y, elevationMeters?, radiusMeters=4.5, facingDeg?, defaultFormation: "compact" \| "spread" }` |

递进打穿链路：
- 有 L4 实体（非桥梁）：`L4 → L3 → L1 → L0`（继续击打 L0 按 `-5 / -10 / -15 ft` 累加深度）。
- `bridgeOverWater: true` 实体：`L4 → L2 水面`。
- 空地 L2：`L2 → L1 → L0`；水体区域在 L2 拦截跳过陆地破坏。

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
  "L2": {
    "fill": "#c7c4ae",
    "waterBodies": [
      {
        "id": "creek-main",
        "name": "山溪",
        "isWater": true,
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
| `invalid_door_host` | 门的 `hostFeatureId` 不存在或指向自身 | 改为有效的宿主建筑/墙体 `feature.id` |
| `spawn_point_blocked` / `spawn_point_insufficient_slots` | 出生点卡墙、落水，或默认队形下无障碍槽位少于 `minPartySlots`（默认 6） | 将出生点移至开阔路面或桥面，或适当扩大周边通行空间 |
| `duplicate_spawn_point_id` | 存在重复的 `spawnPoints[].id` | 确保每个出生点 ID 全局唯一 |
| `asset_size_warning` / `asset_size_limit_exceeded` | 单包素材超过 25 MB 告警 / 超过 80 MB 阻断 | 压缩为 WebP、裁掉未引用图片或拆分为多张地图 |
