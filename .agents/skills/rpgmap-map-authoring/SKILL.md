---
name: rpgmap-map-authoring
description: 以 RPGmap 原生地图编辑器为主的素材制作、可编辑蓝图、同源更新与地图验收工作流。涵盖建筑蓝图取样和街区铺排、保留手改的版本联动、查阅素材库、可编辑工程、声明式 map-source.json、六层地图装配与 .rpgmap 归档复核。
---

# RPGmap 标准地图制作指南（v3.7.0+）

## 新图与改图入口

从当前工作树的 package.json、scripts/studio-catalogue.mjs 与对应工程的 map.json → edition 确认交付版本。默认新建为七张常规图加一张连续实城 m7-layout-capital。用 [制图命令](../../../README.md) 打开、另存和换材，按新地图版次重建。旧区域图及以下 map-import 仅作明确的旧图配对与兼容检查。

换材时同步核对归档和实装画面。近景逐类检查主街、城外道路及建筑连接路的可见图案、材质字节和缓存。分开记录旧区兼容数据和实城结果，禁止由旧地图库、旧导出或纯色占位推断新版已验收。

先打开现有地图编辑器。确认米制宽高、网格和吸附，使用实际地图尺寸。大图示例为 6000 × 5000 m、1.5 m 战术格。保持一张连续画布，按视区绘制，制作分区使用统一米制锚点。不得把静态拼图当作整图制作源。

1. 盘点同类地表、门窗、楼梯、正常与严重破坏贴图。优先查下方素材库和已配对工程。缺图时只补所需素材，同时保留来源、透明边、方向、物理尺寸和母版。不要为了覆盖库存替换手改。
2. 新图先在编辑器建一栋有尺寸的样板。楼板、屋顶、门窗宿主、碰撞和梯段落点分别校对。用标准蓝图预览、复制粘贴、旋转、确认和撤销。户号稳定，先走通两户间街巷，再分批铺设。独立改一户的门态后重开，核邻户不变。
3. 配对旧图先按下方 map-import 命令导入新目录。用编辑器调整草稿，按语义与原图源更新同组外观，固定、断链和手改保留。道路水岸打开自动过渡。改前后比门宽、视线、碰撞、通行和耗费，回退后比原绑定。已发布世界保持原版本和指纹。
4. 保存可编辑工程，关闭后重开并试跑，导出新版本，读回地图与素材引用。冷启动验证全景和近景、进出门、切层、破坏与修复。登记输入、版本、逐户例外、失败与恢复路径。只用隔离环境验证，不覆盖玩家世界或旧包。

以下原生导入与蓝图工具辅助编辑器。历史静态整图和 map-source 示例仅用于兼容、查源及复现。旧流程要有逐项等效验收和依赖核对才能退役。

## 历史配对参考（v4.4.1 P5）

七图从下方 map-import 命令直接生成新版工程，酒馆 1.2.0，其余六图 1.1.0。工程保留 v4.4.0 来源标识，用于旧稿配对与手改保护。report.json 中 version、fingerprint 对应配对父版，resultVersion、resultFingerprint 对应实际导出包。exact 仅指是否复现父版。打开旧稿再改时请另存并选择未占用的版本号。默认入口及回退见 [P5 记录](../../../文档/v4.4.1地图P5替换与兼容.md)。

## v4.4.1 P4 六图批量配图

复用 [配图表](../../../素材库/classic-fantasy/p4/配图.json) 和下方配对导入，在仓库根目录执行 `node scripts/map-p4-art.mjs output/p4-new`。目标目录必须尚不存在。按原装饰 id 绑定图片，导出独立工程、游玩包和 report.json。每张图从对应原版重新生成，已有手改工程请单独保留，不要用新工程覆盖。酒馆用[已验收的样板工程](../../../maps/frontier-tavern-inn/p4-draft/upgrade.rpgmap-project.json)。

在本版编辑器打开 project.rpgmap-project.json 后可继续修改。进游戏用默认外观检查石堤、岩坡与灯具等继承项。详见 [P4 六图记录](../../../文档/v4.4.1地图P4六图美术升级.md)。

## v4.4.1 七图结构导入

在仓库根目录使用正式场景编号和空输出目录。原生工程和蓝图沿用下方工作流。七图结构稿依赖原制作源，先读[实测和限制](../../../文档/v4.4.1地图P3结构导入.md)。

```powershell
node scripts/map-import.mjs --all --out output/p3-scenes
node scripts/map-import.mjs --map frontier-tavern-inn --out output/p3-inn
node scripts/map-import.mjs --map frontier-tavern-inn --apply output/edited.rpgmap-project.json --out output/p3-edited
```

[P3 验收与 P4 起始工程](../../../文档/v4.4.1地图P3收尾与P4准备.md)提供酒馆和溪桥对照。制作源由宿主与内置包配对。选中门、窗板或灯具，在属性中切换初态。改动后提高版本号，可直接保存、重开、试跑和导出游玩包，无需再跑命令行。原开口和灯位按原图保留，不支持的几何改动应先核对导出提示。早期结构稿没有门窗初态字段，保留旧稿，需编辑门窗时从本轮起始工程另存。

在新版地图编辑器打开输出中的 project.rpgmap-project.json，对照 report.json 的 editorId 和原始 id。editable 允许平移，replaceable 允许替换登记的室内或地表装饰贴图（WebP、PNG、JPEG）。楼梯换图时仅解锁对应的室内装饰，保持位置和尺寸。改动后另填新版本号并保存至上例的 edited 文件。配对导出会重新校验原图。不得移除 sourceDigest 或把副本登记为正式地图。检查 changes、inherited 和 warning。酒馆 1.1.0 改版可继承原有外观，任一面楼梯手改后整套保留包内图，屋顶与灯具独立核验。其余六图中可平移的非平铺装饰按实例保留手改，图片随工程写入，勿修改图片文件名或借用其他版本的来源指纹。详见[六图素材继承实测](../../../文档/v4.4.1地图P3六图素材继承.md)及[酒馆素材继承实测](../../../文档/v4.4.1地图P3酒馆素材继承.md)。

## v4.4.1 七图素材查询

先用 [图集](../../../素材库/地图图集.json) 查编号、状态与来源，再用完整配方制作。下面的命令在仓库根目录执行，均不修改工程。

```powershell
node scripts/map-atlas.mjs --map 边境酒馆旅店 --gaps --json
node scripts/map-atlas.mjs --query 'tavern-roof-chimney' --json
node scripts/map-atlas.mjs --query 'M09 4-2' --json
node scripts/map-prefabs.mjs --atlas --query '#121' --json
node scripts/map-atlas.mjs --query tavern-2f-r201-candle --json
node scripts/map-atlas.mjs --query tavern-1f-t2-light --json
node scripts/map-atlas.mjs --query tavern-2f-hall-glow-w --json
node scripts/map-prefabs.mjs --atlas --query '#219' --json
node scripts/map-atlas.mjs --query dungeon-torch-mouth --json
node scripts/map-atlas.mjs --query auto-light-holder-4 --json
node scripts/map-prefabs.mjs --atlas --map 地下神殿 --query '#220' --json
node scripts/map-atlas.mjs --query secret-chamber-door --json
node scripts/map-atlas.mjs --query 'M14 4-4' --json
node scripts/map-prefabs.mjs --map 石砌地牢墓穴 --query '#224' --json
node scripts/map-atlas.mjs --query fort-portcullis --json
node scripts/map-atlas.mjs --query 'M15 1-2' --json
node scripts/map-prefabs.mjs --map 山隘哨堡 --query '#227' --json
node scripts/map-atlas.mjs --query auto-light-votive-13 --json
node scripts/map-prefabs.mjs --map 地下神殿 --query '#231' --json
node scripts/map-atlas.mjs --query auto-light-brazier-7 --json
node scripts/map-prefabs.mjs --query '#246' --json
node scripts/map-atlas.mjs --query temple-veil --json
node scripts/map-atlas.mjs --query 'M15 2-1' --json
node scripts/map-prefabs.mjs --map 地下神殿 --query '#230' --json
```

- 编号从 #001 起，每页 4 行 4 列，先向右再换行。沿用首批 217 个位置，新增项接在末尾。不要按路径重新排序。格位与 `framePx` 只用于查图，放置时读配方的米制尺寸和物件坐标。
- `uses[].references` 能回查图源、对象和 JSON 指针。`inArchive440` 表示 v4.4.0 归档用图，`appearance` 表示已明确登记的外观替换，`proposal` 仅供试配。#012 屋面自带石烟囱，勿再压一层矢量烟囱。详见[屋面登记](../../../素材库/酒馆屋顶.json)。
- `--gaps` 分列已有原图但没进编辑器的项目、需要配套状态的项目和待试配的候选。不要把全部未登记项都做成预制件。原图缺失或摘要与资源索引不一致会报错。
- 先按楼层和灯 ID 核对既有光源。酒馆共有 11 盏独立灯，`tavern-1f-t3-candle` 只有装饰光晕。试配贴图时保留原光源，避免凭坐标重建或重复放灯。
- [酒馆灯位](../../../素材库/酒馆灯具.json)共四套。四间客房 #009 / #218、壁炉 #011 / #219、三桌 #108 / #109、吧台和东西走廊 #120 / #121。按原 `objectId` 或 `lightId` 查亮灭配对及 `lightBindings`。地面装饰配方单放时不会自动生灯。原版壁炉的重复篝火不要另放。
- 酒馆六处 `candle-glow` 原来只有光晕和亮点。用 `rectMeters` 放灯图，`pointMeters` 定真实光源，二者可以不同。桌面与吧台按 `surfaceId` 置于家具上方、屋顶下方，勿修改原灯的附着及破坏规则。走廊按 `bracketMeters` 对北墙。验收要看单灯开关、普通视力暗场、屋面遮挡和墙外光晕。参见[十一盏灯实测](../../../文档/v4.4.1地图P2酒馆十一盏灯.md)。
- [锻铁烛台灯位](../../../素材库/锻铁烛台.json)覆盖石砌地牢墓穴和地下神殿各 5 架。#005 点亮，#220 熄灭，按 `attachedFeatureId`、`fixtureAssetId`、原灯 ID、楼层和坐标核对已有绑定。旧地图保留原光源，勿把整套预制件叠放到旧灯上。新工程放一次配方即可。神殿另有 13 盏青焰供灯，不能混入这一组。
- [青焰供灯](../../../素材库/青焰供灯.json)的 13 个灯位按 `votive-1` 到 `votive-13` 与 `auto-light-votive-*` 对应。#102 点亮、#231 熄灭、#089 破坏。保留原 `std-shadow-low` 和光源。新工程只放一套 `v4-l4-votive`，勿额外叠放灯光或阴影。
- 旧包的 L4 图层和通行声明可能经过运行时转换。神殿灯架原包声明阻挡，v4.4.0 已转成 L5 可通行陈设。照原版运行结果复现，避免从贴图名称或原始属性推断规则。验收时逐架检查开关、普通视野受光、站立、重启和原版回退。见[双图实测](../../../文档/v4.4.1地图P2锻铁烛台.md)。
- [密室石门](../../../素材库/密室石门.json)按 `doorBindings` 查旧门、原宿主墙和四张新图。#221 关门，#222 门槛和两片 #223 开门，#224 用于地物整体破坏。原图 #059、#060 有其他物件共用，勿批量替换。新工程沿墙放一套 `kit-crypt-door`，默认宽 3 米，配方字段为 `texture/alternate/leaf/ruin`，导出后对应 `joinery` 的 `closed/open/leaf/broken`。
- 复现时保留原木质、40 点生命值、2.6 米遮挡和完整门洞。单独测关闭和开启时打毁再修复，应回到破坏前状态。环境工具整件移除须清空门口。对照两侧通行、门框边缘、暗场视线、重启和原版回退。见[旧团实测](../../../文档/v4.4.1地图P2地牢密室石门.md)。
- [山隘升降闸](../../../素材库/山隘升降闸.json)用 `doorBindings` 区分同用 #059、#060 的旧门。沿墙放一套 `kit-fort-gate`，默认宽 4.5 米。#225 是可动栅闸，#226 是开关共用的导槽和上梁，#227 是整体破坏后的残骸。按 `texture/alternate/ruin` 存图并保留 `lift:true`，不要加 `leaf`。母版换门与保留本栋均整套处理，门锁和位置独立。换图沿用原门洞，尺寸调整需另行确认。
- 哨堡原闸在西墙，局部上方指向地图右侧。核对两端和升降中途，固定框不可跟着平移。原闸木质、40 点生命值、3 米遮挡，关闸时桥面低处看不穿，堡内向外和 3 米同高仍能看见。分开实测通行与三向视线，勿按贴图外观修改判定。见[升降回放与旧团复测](../../../文档/v4.4.1地图P2山隘升降闸.md)。
- [神殿嵌石屏](../../../素材库/神殿嵌石屏.json)用 `doorBindings` 定位 `temple-veil`，勿替换其他物件共用的 #097 护墙和 #060 木门。沿墙放 `kit-temple-veil`，默认宽 4.5 米，保留 `slide:true`，不得同时使用 `lift` 或 `leaf`。#228 浮雕在 #229 莲纹滑轨内向局部右侧滑开，#230 用于整体破坏。沿用原木质、40 点生命值和 3 米阻挡。核对手动开关及东殿日轮，读取已开启状态时直接落位，保留北侧台阶高差和原有灯位。见[嵌石屏实测](../../../文档/v4.4.1地图P2神殿嵌石屏.md)。
- [港口与哨堡](../../../素材库/港口与哨堡灯具.json)的 15 只火盆共用 #090 / #232，港口烛台用 #009 / #218。[营地与溪桥](../../../素材库/营地与溪桥灯具.json)的篝火用 #106 / #107，两盏提灯用 #120 / #121。沿用旧灯位与光源，避免重复添加。
- [七图外观](../../../素材库/七图外观.json)只替换来源匹配的 #233–245、#256–258。#246–255 和 #259 是可选屋面、烟囱、地形等部件，按需放置，保留原图的通行和视线规则。
- [烟道与管道](../../../文档/v4.4.1地图P2酒馆灯具与特殊入口.md)仅在试验副本中试走。屋面图不提供承重，贴图不能替代通路。新增入口与落点需 GM 确认，勿自动添加到旧团或当作步行楼梯导出。
- `map-prefabs --atlas` 按准确的编号、格位或素材 ID 查预制件。用 #121 找到油灯亮灭整套，勿将灭灯图单独做成另一盏灯。需要按名称和户号查询时沿用普通 `--query`。详见[素材图集与酒馆实测](../../../文档/v4.4.1地图P2素材图集与酒馆屋顶.md)。

## v4.4.1 酒馆楼梯样板

使用预制库的查询命令，编号和格位在 PowerShell 里加引号。以下查询都返回 `kit-stair-oak`。

```powershell
node scripts/map-prefabs.mjs --query '#014' --json
node scripts/map-prefabs.mjs --query 'M09 4-2' --json
node scripts/map-prefabs.mjs --query tavern-2f-stairs --json
```

在 `appearance.slots` 查原图与当前素材、原装饰框、楼层和真实落点。在 `appearance.assets` 按 ID 查编号、图集格、像素框与锚点。图集从左上开始，向右排满一行再换行，格号写成「行-列」。坐标与当前配方以[楼梯外观](../../../素材库/楼梯外观.json)和[素材索引](../../../素材库/资源索引.json)为准。

- 一楼上行用 `texture`，二楼回望用 `alternate`。原图右端是敞开的高台，两层同向。旋转图后沿地图右下方投短接触影。酒馆的走廊裁切仅供旧图展示，不能复制成通用楼板洞。
- 旧官方酒馆 1.0.1、1.1.0 已共用这套外观。不要重写历史制图源、归档或战役来换图。作者手改、未知来源保持原样。新工程按下文正常放置楼梯。涉及落点、支撑、通行或破坏规则时须另由 GM 确认。见[样板记录与复测](../../../文档/v4.4.1地图P2酒馆楼梯样板.md)。

## v4.4.1 百户朱漆楼梯

用下面任意一条命令可查到 `kit-stair-rose`。两张图跨页，编号 #144 在 M09 4-4，#145 在 M10 1-1。

```powershell
node scripts/map-prefabs.mjs --query '#144' --json
node scripts/map-prefabs.mjs --query 'M10 1-1' --json
node scripts/map-prefabs.mjs --query '第14户' --json
node scripts/map-prefabs.mjs --query 'flight-loft-3-1-stairs' --json
```

查 [18 户登记表](../../../素材库/百户朱漆楼梯.json) 的 `instances`，用 `lot` 定位户号，按 `objectId` 核对实际物件。原工程的 `pointer` 仅供追查，改图后对象次序可以变化。`start` 对应一楼，`end` 对应夹楼，坐标单位为米。

- 单独改一户时选中该户的楼梯，点「更换成套外观 → 只替换外观」。保留母版、旧图和原有门户。若要在已开战役采用手改，给副本提高版本，交由 GM 核对差异后同步。手改一面、固定任一面、锁定或取消关联都会保护该段上下两面。
- 更新公共外观时保留配方和两面素材 ID，按原尺寸、落点与影向校验，重建素材索引及编辑器目录。勿全局替换包内图片地址。重开已核实的旧版本会自动显示更新，另存时保留原图。来源或通行规则有变化要单独复核。详见[百户实测](../../../文档/v4.4.1地图P2百户朱漆楼梯.md)。

## v4.4.1 夹楼母版与单户手改

百户已有 18 个关联的 `east-loft` 实例。从原母版进入「编辑原蓝图」，保留第 14 户石阶的两张本地贴图。不要把带石阶的实例重新取样成公共母版。二层 `upper-bed` 为雕花拔步床 #209（M14 1-1）。[夹楼登记](../../../素材库/百户夹楼.json) 用母版局部米制坐标，画布草稿有留白，按位移拖动即可。

1. 从包含手改的 1.0.1 工程副本开始，工程版改为 1.0.2。选择夹楼楼梯，进入「蓝图 → 编辑原蓝图 → 2F」。用四分之一格吸附将床左移 18 小格、上移 1 小格。点「保存并更新关联建筑」，应有 18 份可更新、1 份保留手改、0 份待处理。
2. 也可运行下方命令生成同版工程、游玩包和可复用蓝图。选一种办法即可。旧版继续保留。遇到床位冲突、固定版本或断开关联，先复核差异。
3. 已开战役用 GM「同步地图修正 → 从地图工程读取 → 所有物件差异」。预览应只有 18 张床，确认一次后重新载入。若另有楼梯变动，核对是否从带石阶的工程分支开始。此操作保留战役进度。详见[实测](../../../文档/v4.4.1地图P2百户夹楼母版.md)。

```powershell
node scripts/map-prefabs.mjs --query '#209' --json
$project = 'output/v441-p2-rose-1230/checked/city100-edited.rpgmap-project.json'
node scripts/map-city-loft.mjs --project $project --out output/city100-loft-v2
```

### 同一张床先手改再更新母版

1. 在 v2 的 1.0.2 工程上，选第 14 户二楼的雕花拔步床，右移 7 个四分之一格（2.625 米），另存 1.0.3。重开后进入原蓝图，将原床位右移 2 个四分之一格（0.75 米），另存工程版 1.0.4。两次移动各自从 v2 起算。
2. 点「保存并更新关联建筑」。只应出现第 14 户 `loft-3-1-upper-bed` 的轮廓冲突。选「保留本栋」→「重新核对」→「确认应用」。预览应为 18 份可更新、1 份手改、0 份待处理、0 份已固定。这样只固定床的位置，18 户继续关联 v3。默认「跳过整栋」会让第 14 户停在 v2。
3. 业务合并按实例 ID、对象 ID 和冲突键进行，户号按空间位置显示。不要按数组第 14 项硬选。已清空但仍可替换的户排在实体建筑之后。
4. 战役分步采用时，两次 GM 预览分别列 1 张和 17 张床。若直接读取最终工程，已有石阶的 v2 会列 18 张床，全朱漆原版会多列 1 段石阶。逐项确认后再采用。第 14 户的手改只存在工程实例中，单独导入公共蓝图时，楼梯仍为朱漆。

```powershell
$v2 = 'output/v441-p2-loft-1230/checked/city100-loft.rpgmap-project.json'
node scripts/map-city-loft.mjs --override --project $v2 --out output/city100-loft-v3
```

脚本仅用于已核对的百户夹楼分支。其它工程先读取预览中实际出现的冲突，禁止批量接受所有本地或母版变动。详见[夹楼 v3 实测和工程](../../../文档/v4.4.1地图P2百户夹楼母版.md)。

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
