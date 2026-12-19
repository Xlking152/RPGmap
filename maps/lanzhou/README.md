# 兰州城 Reference MapPackage

兰州城是 RPGmap 的复杂 **Reference Map**，用于验证真实大地图能够通过统一 MapPackage Contract、Feature Capability 和 Generic Feature UI 运行，而不是把兰州专属逻辑写入 Core。

## 文件职责

```text
manifest.js      Map ID、逻辑 Layer Plan、Feature taxonomy
package.js       兰州专属几何、Feature、Navigation、SVG 生成
capabilities.js  兰州内容 → 通用 Capability 声明
assets.js        Generated Art 素材绑定
presentation.js  兰州展示文本清理
assets/          兰州素材
index.js         最终 MapPackage 组装入口
```

## 当前逻辑层

- Base：纸张/基础背景父层；
- Terrain：`terrain / ruins / roads / parcels / vegetation` 等已带独立 `data-layer` 的物理子层；为兼容历史 SVG，它们当前仍嵌套在 Base 父层；
- Liquid：黄河；
- Special：Damage / Flood 等运行时表现；
- Destructible：建筑、城墙、桥梁、植被、地形 Feature；
- Labels：地名与说明。

逻辑层通过 `LANZHOU_LAYER_PLAN.sourceLayers` 解释物理子层，Core 不依赖 SVG 的历史嵌套结构。

## Feature taxonomy（对象分类）

兰州自己的显示词汇放在 `LANZHOU_FEATURE_TAXONOMY`，例如：

```text
building → 建筑
wall → 城墙
yamen → 州衙
gate → 城门
pass-gate → 关楼
```

这些是地图内容/展示元数据，不属于 Core。Generic Feature UI 通过 MapPackage taxonomy 显示它们；换成另一张地图时无需修改 Core 标签表。

## 重要原则

兰州包可以描述“什么对象能破坏、能进入、能开关、如何影响 Navigation”，但 **不能拥有自己的 InteractionSystem、DamageSystem、NavigationSystem 或 MovementSystem**。

Damage、Restore、Undo、Feature State、Scene State、Interaction、Movement、Navigation 执行逻辑都来自 `src/` Core。兰州专属的 category → Capability 转换只允许留在 `maps/lanzhou/capabilities.js`，不能反向进入 Core。

## 全城二维地图 1.1.5

应用 3.3.0 将 `Lanzhou-1.1.5.rpgmap` 内置于安装包 `resources/bundled-maps/`（桌面构建自动导出并校对指纹 `6b4c7c7fe7bf2a09fcb4d2ab147c3046f70c1b5ec47ae07f3b8ff07f324a78b3`）；如需单独导出归档，仍可使用 `npm run export:maps`（省略 `--map-version` 默认即为 `1.1.5`，产出 `北宋兰州城-1.1.5.rpgmap`）。正式汇总工具按三件套交付，直接校验暂存目录中的内置地图归档。

- `city-art.js` 与 `quarter-art.js` 负责全城和分区装饰；`art/cover-115.webp` 作为包内 `preview.webp`。贴图和预览都在包内，不依赖模型或外部服务。
- `city-life.js` 负责人物与车马路线，`viewpoints.js` 提供主持人取景位置。街景不是 Token，不获得视野、碰撞、状态或操作权限。
- 1.1.5 沿用 1.1.0 的地物几何（导出预设通过 `sourceMapVersion: '1.1.0'` 参与指纹计算）。导入不同版本可并存，不把旧世界自动指向新地图。今后修改已冻结的包内容需使用新版本号。

## 导出预设与美术沿革

`runtime.json` 的全部权威数据保持不变，55 栋建筑及其余地物的 ID、位置、几何、道路宽度、入口、LOS 和破坏组均未变化。早期 1.1.1、1.1.2 美术样板陆续引入建筑对比调整、树冠、土石地表、石板路面和院落材质等基础绘制资产；更新生成源时需同步更新正式 `runtime.svg`：

```powershell
npm run generate:lanzhou-runtime
npm run export:maps
```

当前导出预设见[导出预设](../../scripts/map-export-presets.mjs)，仅保留 `1.1.5`（校对原内容指纹后写出）。历史 `1.1.0–1.1.4` 预设与冻结快照目录已从当前工作树移除，如需追溯或复现旧包，请查阅 Git 历史与既有 Release。未登记版本拒绝导出，不能把新美术静默标作旧版本。

新包需要安装并用于独立测试世界，不能覆盖已安装的不可变旧版本内容，也不会自动替换已有场景。概念图中的额外建筑、人物与装饰性街巷没有被当作真实游戏地物加入。
