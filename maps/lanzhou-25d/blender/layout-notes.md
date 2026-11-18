# 兰州全图 2.5D 映射与路线核对

本记录只读取 `maps/lanzhou/runtime.json` 和现有导航内核，没有修改原 MapPackage、世界、道路或 Feature。Blender 模型是独立的美术表示，不能反向重写游戏碰撞与 LOS。

## 数据与坐标

- 权威地图尺寸为 `6000 × 5000`，`metersPerUnit = 1`；103 个 Feature，55 栋建筑。
- `features[].geometry.points` 是实际足迹，`center` 是地图中心坐标，`subtype` 可用于选择建筑原型。四边形依次为本地左上、右上、右下、左下；宽度取边 0→1 长度，深度取边 1→2 长度。角度为 `atan2(p1.y-p0.y,p1.x-p0.x)`。
- 在 Three.js Y-up 场景可直接用 `X=(mapX-3000)*s, Z=(mapY-2500)*s`，Y 为显示高度；保留地图向下方向为 +Z。全图 `s=0.01` 时宽 60、深 50，便于镜头控制。
- 在 Blender Z-up 建模导出 GLB 时，模型采用 X 宽、Y 深、Z 高；GLB 会变为 X 宽、Y 高、Z 深。房屋正门朝 Blender -Y，即 GLB +Z。
- 足迹面积并非写实建筑尺寸：营房约 214–230 米宽、62–64 米深，州衙正堂 212 × 82 米，但阻挡高度通常只有 6.096 米。这是既有游戏比例，不能在美术转换时无声改数据。显示高度/人物可读性属于独立艺术比例；若采用夸张显示比例，应标明不是战术尺寸或 LOS 数值。

## 道路与动画路径

完整三次 Bezier 控制点直接读取 `runtime.json.navigation.roads[].curves`，不从 SVG 截图估算。宽度从 `roadRules.widthsMeters` 读取：主街 12m、辅街 7m、巷 3m、郊路 8m。`bufferWidth` 包含建筑退让，不等于可绘道路宽度。

已用 `src/engine/navigation.js` 的 `createNavigationBase()`、`createNavigationGrid()` 与 `inspectDirectNavigationPath()`，每条 Bezier 64 段验证。门状态显式设为 open，无破坏，地面步行，关闭 blocked-start escape。

| 道路 ID | 约长 | 2.4m 马车宽度预检 | 建议 |
| --- | ---: | --- | --- |
| north-south-main-street | 1429m | 全通过 | 马车与村民主路线 |
| east-west-main-street | 1843m | 全通过 | 马车与村民主路线 |
| north-approach | 279m | 全通过 | 北门至浮桥接道 |
| west-secondary-street | 1168m | 全通过 | 村民/低密度支路线 |
| south-country-road | 1767m | 全通过 | 郊区马车 |
| east-north-alley | 657m | 全通过 | 村民，避免马车占满窄巷 |
| yamen-lane | 393m | t=0.15625–0.234375 有阻挡 | 不直接作为穿行路线 |
| east-south-alley | 695m | t>0.984375 有墙阻挡 | 末端截断或避开 |
| west-country-road | 2231m | 第二段 t>0.875 越图界 | 裁切到地图边界前 |
| east-country-road | 2213m | 第二段 t>0.9375 越图界 | 裁切到地图边界前 |

南北主街、东西主街、北门接道、西辅路另以 8m 直径保守包围圈复核，全部采样段通过。样板动画不应因此假定关闭城门或被毁浮桥仍可通过。

推荐连通节点：北门 `[3364,1546]`，中心十字路口 `[3268,2195]`，南门 `[3128,2944]`，西门 `[2085,2338]`，东门 `[3915,2152]`。以弧长表采样动画，不能把 Bezier 参数 t 直接当匀速距离。移动方向取切线，村民步幅与前进距离同步；马车车轮按行驶距离旋转，不直接按帧递增。

## 城墙、水体与浮桥

- 城墙由 `subtype=wall/pass-wall/yamen-wall` 多边形建立；角楼是独立 `wall-tower`。不要把门洞再次用长城墙盒子填回。
- `navigation.gateways[].polygon` 是真实通道；门楼几何必须保留沿通道轴向的洞。
- 黄河来自 `liquidBodies[].polygon`，横贯全图；采样点已有明确岸线，不使用简单矩形河面替换。
- 浮桥 Feature 为 `yellow-river-pontoon-bridge`，中心 `[3508,1086]`，足迹四点 `[[3407,818],[3510,829],[3608,1328],[3494,1353]]`。
- 原绘制桥面 Bezier 控制点为 `[[3462,832],[3487,986],[3512,1160],[3549,1338]]`；以 8m 包围圈、64段复核全部通过。其末端到北门接道起点 `[3538,1332]` 只有约 12.5m，但仍须显式连接，不能跨水跳点。
- `navigation.cellSizeMeters=10` 是旧包声明；正式导航内核实际使用固定 1m 懒加载网格，不应另手写 10m 格路径冒充真实通行验证。

## 镜头与尺度

全图概览使用正交相机，俯角约 50–60 度，完整包含 6000×5000 边界；街区镜头对准 `[3080,2180]`，覆盖城内约 2200×1700；步行镜头建议北门或中央路口，覆盖 300–600 米。完整全图时人物本来只有几个像素，必须靠近景或可选活动标识观察，不能靠放大几十倍并声称真实比例。

## Blender 静态资产

`architecture.py` 可用 Blender 5.2.2 直接运行，生成 `architecture.blend` 和 `../assets/architecture.glb`。GLB 内包含 House、Market、Hall、Gate、Tower、Tree、Stall、Bridge 八个顶层 Mesh；各自地面中心原点，共享一个顶点色材质，每个模型只有一个 primitive，无外部图片。Gate 中央底部没有台基，通道沿 GLB Z 穿透。

实际联系图 `../assets/architecture-preview.png` 由 Blender Cycles 渲染，用于核对屋脊、檐口、木梁、门窗、门洞和树冠法线，不是生成式效果图。模型以低多边形可编辑初版交付，不声称已达到历史建筑复原精度。
