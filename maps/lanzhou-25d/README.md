# 北宋兰州城 2.5D 市街与北门样板

正交斜视地图覆盖原兰州城的 `6000 × 5000` 范围。保留原地图的地物 ID、坐标、道路与河道数据。建筑材质、表现高度、路面宽度和人物大小按镜头可读性设定。市街、北门和两岸增加货架、井台、院墙、浅滩与船坞。街景沿街道按目的地调度，村民可停留、交谈和搬货，马车会减速、让行和停靠。北门关上时，途经的环境角色在门旁等候。

从仓库根目录启动：

```powershell
npm ci
npm run dev -- --port 5196
```

打开 `http://127.0.0.1:5196/maps/lanzhou-25d/`。全城、市街、北门与浮桥、州衙可以直接切换。拖动平移，滚轮或双指缩放，点击地物或行人查看详情。暂停按钮冻结街景动态。

## 真实跑团样板

常规界面的地图右上角可切换 2D 与 2.5D。可选择棋子，使用原侧栏的移动指令并确认路线，也可在 2.5D 使用测距工具。门扇、整毁和恢复读取同一场景状态。上半部遮挡当前可控棋子时会淡出。主持人可在视野面板切换玩家预览；玩家视野按授权投影绘制，断线或正在恢复时会清掉可见对象。远景省略完整街景骨骼动画。

开发服务支持这一模式。独立本机房间使用显式开启的构建：

```powershell
node scripts/export-map-packages.mjs --out output/art-map-slice-v2 --map-version 1.1.2
$env:VITE_RPGMAP_25D = '1'
npm run build -- --outDir output/lanzhou-25d-room/app
Remove-Item Env:VITE_RPGMAP_25D
node scripts/ui-local-session.mjs --map-25d
```

2.5D 样板以现有兰州地图包为基准，环境人物是显示层。动作不写入 World。原 `.rpgmap` 仍是二维权威地图，GLB 随启用 2.5D 的应用构建加载。普通构建不包含这一试验渲染器或模型。局部破坏的三维裁切、范围攻击与标记交互仍使用 2D 视图执行和查看。

## Blender 素材

- `blender/architecture.blend` 与 `blender/architecture.py`：15 个低多边形模型，包括城内建筑、院墙、棚架、井台、货架、泊船和台阶。
- `blender/town-cast.blend` 与 `blender/actors.py`：草帽村民、栗色马和有篷货车。浏览器载入 `assets/` 下的 GLB，使用 Blender 内制作的六条循环动作。
- `blender/layout-notes.md`：原地图坐标、足迹、道路线型和可通行路线核对。

使用 Blender 5.2.2 从仓库根目录重建模型：

```powershell
blender --background --factory-startup --python maps/lanzhou-25d/blender/architecture.py
blender --background --factory-startup --python maps/lanzhou-25d/blender/actors.py
node --test maps/lanzhou-25d/*.test.js tests/map-25d-fog.test.js
```
