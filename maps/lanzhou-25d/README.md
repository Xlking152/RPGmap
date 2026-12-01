# 北宋兰州城 2.5D 全城街景

正交斜视地图覆盖原兰州城的 `6000 × 5000` 范围。103 个地物沿用原 ID、足迹和位置，包括 55 栋建筑。沿街可见州衙正堂与廊房、架空仓廪与粮垛、军营与马厩、水槽、修造坊冷炉与作台、市易务的青布檐棚、居民坊的五处院宅和城隍神祠前院。岸边浅滩与船坞、铺面、院墙、井台及晾衣架是环境美术，不产生新的可选目标或遮挡。

50 位行人和 7 辆马车分布于 10 条原有道路，北门接道与南北主街连续调度。窄巷只走人；不安全的支路端点不参与调度。村民可停留、交谈和搬货，马车会减速、让行和停靠。北门关上时，途经的环境角色在门旁等候。环境角色不写入 World，不替代正式棋子。

从仓库根目录启动：

```powershell
npm ci
npm run dev -- --port 5196
```

打开 `http://127.0.0.1:5196/maps/lanzhou-25d/` 查看独立美术图集。除全城、市街、北门与浮桥、州衙外，可通过街区选择框直达军营、修造坊、仓廪、市易务、居民坊、城隍神祠和金城关。拖动平移，滚轮或双指缩放，点击地物或行人查看详情。暂停按钮冻结街景动态。

## 真实跑团房间

常规界面的地图右上角可切换 2D 与 2.5D。可选择棋子，使用原侧栏的移动指令并确认路线，也可在 2.5D 使用测距工具。门扇、整毁和恢复读取同一场景状态。上半部遮挡当前可控棋子时会淡出。主持人可在视野面板切换玩家预览；玩家视野按授权投影绘制，断线或正在恢复时会清掉可见对象。远景省略完整街景骨骼动画。

用于本机验收的独立房间：

```powershell
node scripts/export-map-packages.mjs --out output/city-art-package --map-version 1.2.0
npm run build -- --outDir output/city-play/app
node scripts/ui-local-session.mjs --city play
```

兰州地图包 1.2.0 携带 GLB 与场景纹理。标准构建在需要 2.5D 时才加载渲染器及已安装地图包中的素材，权威数据仍是同一地图和场景。局部破坏使用场景事件的实际轮廓裁去墙体、屋身、屋顶与桥面；城墙重新挤出剩余足迹，保留切面。撤销与恢复还原原始共享几何，视野与通行仍由既有系统判定。

## Blender 素材

- `blender/architecture.blend` 与 `blender/architecture.py`：32 个低多边形模型，包括衙署、民居、仓廪、马厩、神祠、院墙、生活设施与码头。土红顶摊、条纹染布棚与竹筐摊使用不同模型；两岸泊船与桥墩船共享构件。建筑以原足迹定位，街边道具按模型批量绘制。
- `blender/town-cast.blend` 与 `blender/actors.py`：草帽村民、栗色马和有篷货车。浏览器载入 `assets/` 下的 GLB，使用 Blender 内制作的六条循环动作。
- `blender/layout-notes.md`：原地图坐标、足迹、道路线型和可通行路线核对。
- `assets/roof-tile-grey-v1.webp`：北门实房新制筒瓦纹理。内置生图生成单张不透明平铺贴图，FFmpeg Lanczos 缩为 512×512 WebP，质量 84、压缩等级 6。通过 Blender 的 `RoofCoursing` UV 与 `KilnGreyTile` 材质槽定向贴到瓦坡，不贴到木梁、檐棚或台基。制作提示词：直视单一连续北宋灰蓝筒瓦坡面，约 12 列瓦垄、10–14 行搭接，垄向纵向、灰绿矿物淡彩、略有墨线、无强投影；方形四边可重复，无屋脊、树、天、标志、字或边框。

使用 Blender 5.2.2 从仓库根目录重建模型：

```powershell
blender --background --factory-startup --python maps/lanzhou-25d/blender/architecture.py
blender --background --factory-startup --python maps/lanzhou-25d/blender/actors.py
node --test maps/lanzhou-25d/*.test.js tests/map-25d-fog.test.js
```
