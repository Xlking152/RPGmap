---
name: rpgmap-map-authoring
description: RPGmap 标准战术地图制作与校验工作流。涵盖建筑蓝图取样和街区铺排、保留手改的版本联动、查阅素材库、可编辑工程、声明式 map-source.json、六层地图装配与 .rpgmap 归档复核。
---

# RPGmap 标准地图制作指南（v3.7.0+）

## v4.4.0 建筑蓝图和街区复用

改已有地图时先取得作者提供的 `*.rpgmap-project.json` 或 `*.rpgmap-blueprint.json`。检查工程蓝图库、已有实例和素材索引。只有游玩包或普通图片时须先补标结构，不能从外观猜测原件身份。工具只在本机处理文件，输出到空目录。跑团时无需安装制图脚本或连接模型。

### 从青石街学会铺排

在仓库根目录运行以下命令。示例使用已有宋风素材与一栋双层民宅，先补三户，再把四户、青石路、两条沟、门前小桥与三盏路灯存成完整街段。保留原段并向东再接四段，第 7 户换客栈，第 14 户换药铺。缺少制图素材库时可在 `--sample` 后加 `--plain` 只验几何和规则。

```powershell
node scripts/map-blueprints.mjs --sample --out output/p7-street
$street = 'output/p7-street/project.rpgmap-project.json'
node scripts/map-blueprints.mjs --project $street --list --query 宋风 --filters '{"roadWidth":6,"floors":2}'
node scripts/map-blueprints.mjs --project $street --out output/p7-check
node scripts/map-blueprints.mjs --project output/p7-street/start.rpgmap-project.json --plan output/p7-street/plan.json --preview --out output/p7-review
$token = (Get-Content -Raw -Encoding utf8 output/p7-review/report.json | ConvertFrom-Json).token
node scripts/map-blueprints.mjs --project output/p7-street/start.rpgmap-project.json --plan output/p7-street/plan.json --confirm $token --out output/p7-confirmed
node scripts/map-blueprints.mjs --project $street --undo output/p7-street --out output/p7-undo
node scripts/validate-map-source.mjs output/p7-street --min-slots 6
node scripts/validate-map-source.mjs output/p7-street/editor-p7-house-1.0.0.rpgmap --min-slots 6
```

在「地图编辑」打开 `start.rpgmap-project.json`，选「蓝图 → 载入清单」，载入 `plan.json`。这会用与脚本相同的逻辑预览。检查 20 户、20 段双向楼梯、6 个出生位、40 个门窗、35 盏灯、主路净宽 6 米。街段之间 4 处衔接，最东和最西各有一处待接道路。确认前可保存放置清单。确认后可一次撤销、重做。在脚本中用 `--undo` 生成操作前的副本，已有手改时请先比较差异。重做时复用同一份清单和原始工程。

需要分步演练时，先载入同一目录中的 `plan-homes.json`，让 20 户都跟随民宅蓝图。可以先测试楼梯更新，再加载 `plan-shops.json` 单独替换第 7 和 14 户。两户保留各自的户号，整栋替换后跟随对应商铺蓝图。单层模板要投放到另一已有楼层时，用 `place.targetFloorId` 指定目标。

要在兰州坊市的实际占地练习同图改造时，运行 `node scripts/map-blueprints-lanzhou.mjs --houses 2 --out output/p7-lanzhou`。从新目录打开工程和对照报告，核对原临街外墙、南门、西窗、南窗和灯位。原兰州区域包保持不变。

### 编写清单

文件顶层为一条操作，整批使用 `{"action":"batch","requests":[...]}`，最多 128 步。给每个蓝图、批次、对象稳定的英文小写编号，用数字和连字符区分。清单不嵌入可执行代码或确认令牌。读取 `--list` 获取名称、版本、占地、楼层、连接点、标签与素材依赖。可组合 `theme`、`purpose`、`tags`、`version`、`maxWidth`、`maxHeight`、`floors`、`roadWidth`、`connector`、`dependency` 过滤。`facing` 按入口最靠近的一侧查询 `north`、`east`、`south` 或 `west`，实际对齐使用 `entrance` 坐标。需加随机变化时保留 `seed` 和最后实际使用的完整操作，重做时沿用该份清单。

以下示例只将青石街第 14 户改为客栈。先对作者最新保存的工程做 `--preview`，通过后在另一空目录用返回的 `--confirm` 令牌生成。保留第 3 户已有的手改。

```json
{
  "action": "replace", "instanceId": "row-copy-3", "buildingIndex": 2,
  "blueprintId": "bp-inn", "version": 1, "mode": "full"
}
```

| 操作 | 作者需给出的信息 |
| --- | --- |
| `sample` | 指定 `blueprintId`、`name`、`points` 闭合范围或 `ids`。可选 `floorIds`、`kinds`、`terrains`、`anchor`、`entrance`、`connectors`、`tags`。跨界默认 `exclude`，完整扩选用 `expand`，明确裁切用 `clip`。保留整栋原件关联时设 `linkOriginal:true` 并指定 `instanceId` |
| `place` | 指定 `blueprintId`、`version`、`batchId`、`anchor:[x,y]`。成排用 `count`、`columns` 和 `step:[dx,dy]`，沿线用 `path` 和 `spacing`。坐标与距离用米。`turn:0..3` 为顺时针四分之一圈数，`mirror` 为镜像，`linked` 控制跟随。跨图默认保留米数，仅明确要求保留格数时设 `scaleMode:"cells"`。同一批重做沿用原 `batchId` |
| `replace`、`restore` | 使用 `instanceId` 加 `buildingId` 或从 1 开始的 `buildingIndex`。替换指定蓝图与版本，`mode` 可选 `full`、`interior`、`facade`。完全重叠的共墙或灯具可独立用 `seam` 选择 `keepId` 与 `removeId` |
| `export`、`import` | 前者指定蓝图与版本，得到含依赖的 `blueprint.json`。后者将该文件内容作为 `bundle`。编辑器也可直接「导入蓝图」 |
| `checkout`、`publish` | 指定蓝图与当前版本，先取得 `checkout.rpgmap-project.json` 在局部坐标编辑，再把整个工程放进 `publish.checkout` 保存新版。也可明确选 `instanceId` 从一户提取新版本。只改这一户时直接改工程内对应对象，别回写整栋母版 |
| `inspect`、`update` | 前者可带 `instanceId`。后者指定 `blueprintId`、目标 `version`，可用 `instanceIds` 限定范围。逐项读取 `report.conflicts` 的 `key`、`before`、`local`、`next`，通过 `resolutions` 选择 `skip` 暂缓整栋、`local` 固定本地项、`master` 采用新版。重新预览后再确认。涉及结构冲突时先处理落点和支撑 |
| `pin`、`reset`、`unlink`、`link` | 按 `instanceId` 操作。固定或解除版本用 `pinned`，单项加 `objectId`、`field`，`reset` 恢复跟随。先用 `discover` 查同源候选，复核其 `request`。缺少来源时 `relink` 须提供原版、放置变换及每个源对象到现场对象的 `mapping` |

### 输出检查

- `layout.json` 记录来源、实际版本、锚点、变换、替换户和待接处。`preview.svg` 是一层几何示意图。检查 `report.json` 的 `check.issues`、`report.capacity`、`report.changes` 和 `report.conflicts`。修改清单后重新预览，保留涉及冲突的户号与处理选择。
- 交接给制图者时保留 `project.rpgmap-project.json`、`start.rpgmap-project.json`、清单和报告。脚本在 `map-source.json` 中记录装配几何和 `editorProject` 引用。必须同时保留同目录下的独立原文件 `project.rpgmap-project.json`。标准装配器复核文件名、SHA-256 和工程几何后，用工程内的门窗状态素材、贴图与实例来源重建游玩包。编辑后请从新工程重新生成，勿单改几何或手填校验值。已有无此标记的历史图源仍走原装配流程。
- 脚本调用源校验并复读归档，确认 `ok` 且存在 `fingerprint` 后再交付 `.rpgmap`。只有检查操作且未指定清单时，`--project ... --out ...` 输出 `result.json`，不会生成游玩包。
- 已发布同图再次导出前提升地图版本。开团中的修正由 GM 从战役管理界面单独预览和确认，制作清单不会改写战役。

## v4.4.0 预制素材与可编辑工程

需要交付可继续编辑的工程时，优先从与「地图编辑 → 预制库」相同的目录选物件。按项目根目录运行，命令只读本地目录或新建指定输出，不访问已开的战役。

```powershell
node scripts/map-prefabs.mjs --list --theme song-east --group 交通 --json
node scripts/map-prefabs.mjs --query 楼梯
node scripts/map-prefab-samples.mjs output/my-prefab-examples
node scripts/map-prefabs.mjs --input output/my-prefab-examples/editor-p55-court.plan.json --out output/my-prefab-map
```

- 使用 `id` 作为 `preset`。保留独立对象编号，坐标及 `stamp` 长宽均为米。灯具、树、家具和桥按中心 `at` 放置。楼板、地表和持续区域使用轮廓 `points`。门窗写同层 `wallId` 和沿墙的 `offset`，用途及开合状态由配方带入。普通家具保持可穿行。
- 楼梯从下层 `start` 指向上层 `end`。选 `kit-stair-oak`、`kit-stair-rose` 或 `kit-stair-stone`。高端平台敞开，不在上端加横栏，不把上下层贴图反向。检查上层确有承重楼板，两端向前或侧面至少能走出一格，实际试走上行、离开平台和下行。旧酒馆的静态楼梯只供原图复现。
- 按主题放置图片和规则。需要持续区域时用 `field-*`，油面与火场可触发主持人裁定。单纯的晶体、瘴雾和酸池覆面不会自动施法。灯具的亮、灭、门窗的开、合不可拆成相互独立的两个物件。
- 读取导出摘要中的 `issues`、`slots` 和 `checked` 并检查画面。示例含三份输入、三个可编辑工程和三个可游玩归档。输出文件重名时换新目录，沿用旧图编号重发游玩包时提升版本。详细字段及边界见 [P5.5 阶段记录](../../../文档/v4.4.0地图P5.5预制素材与验收.md)。已有声明式地图仍走下方标准流水线。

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
