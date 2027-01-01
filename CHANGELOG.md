# Changelog

## v4.5.1

- 安装后可直接新建 6000 × 5000 米的北宋兰州城。走进民宅时，街道和室内使用同一坐标与战斗。旅店更新到 1.3.1，其余六张常规图更新到 1.2.0。
- 兰州城的连接路、沙洲、河岸和城墙接入共用材质。灯具跟随亮灭切换，旅店一楼的长凳采用成套实木家具图。
- 修复玩家快速缩放时短暂看见遮挡区的问题。可见的墙面、门窗轮廓更清楚，门窗和楼梯标记跟随本体。
- 非战斗时沿已知路线长距离拖动棋子无需反复确认。未知区域仍有风险提示，战斗继续按规则限制移动。
- 升级前请备份完整用户数据。新建世界使用新版地图，旧世界仍需原地图包。旧区域版兰州可从原存档进入。

## v4.5.0

- 地图编辑器支持按实际尺寸制作大地图、复用住宅蓝图，并为构件指定破损外观。源码中的九个制图工程可独立导出，支持整套材质替换和手改另存。
- 优化大地图缩放和平移。离开住宅时卸载室内陈设，视口完全移出地图时暂停标准底图绘制并停止房间预载。
- 调整翻窗、楼梯、坑洞和烟囱的通行判定。入口须在可达范围内，出口按体型、障碍和占用选择相邻落点，无法落脚时保留原位。
- Windows 安装器沿用八个内置地图包，包括北宋兰州城 1.3.0、边境酒馆旅店 1.2.0 和其余六张 1.1.0 场景图。6000 × 5000 米实城可从源码工程单独导出。升级前请备份用户数据，保留旧世界所用地图包。

## v4.4.1

- 缩短大型战役中拖动棋子后的起步等待。减少重复检查和场景刷新，保留移动、视线、权限及存档规则。
- 更新七张内置场景的美术。边境酒馆旅店升级至 1.2.0，其余六张升级至 1.1.0。北宋兰州城保持 1.3.0。
- 楼梯、灯具、密室石门、升降闸和嵌石屏按场景状态显示。可识别的旧地图自动跟随同源装饰，保留已替换的贴图与原地图引用。
- 制图工具支持从七张内置场景生成配对工程。编辑器可移动装饰、换图、设置门窗灯初态并导出。蓝图更新保留单栋的手改位置和贴图。

## v4.4.0

- 地图库新增地图编辑器。可导入图片或静态 SVG，标定格距，沿轮廓造墙、填地块，放置门窗、光源和楼梯。可试跑、保存工程、导出和回导游玩包。
- 支持标准层、整栋复制和街段蓝图。更新同款建筑时保留单栋差异。主持人可在已开团场景预览、选择和撤回地图修正，保留既有损伤和战役进度。
- 环境编辑支持局部开口、破损与修复、开场预设、持续区域和法术墙。PF1e 支持在地图上施放油腻术、石墙术、火墙术和造坑术，保留审批、资源消耗和需主持人裁定的步骤。
- 新战术图按标定网格落点，旧图保持原有吸附。门窗图标反映开合，楼层浏览与角色移动分开。室内画面按需加载，离屏角色继续结算。减少平移时的门窗控件重建、角色重复推导和格内重复预览。
- 沿用 v4.3.0 的八个内置地图包。地图缺失或文件损坏时可回到管理首页处理。升级前请保存退出并备份完整用户数据。详见[使用说明](文档/操作指南.md)。

## v4.3.0

- 合集库支持按规则书与类型浏览、大图标和列表切换、双窗拖放和学习预览。规则卡分为原文、效果、角色应用和设置，未收录原文的条目保留提示。
- 角色卡提供完整技能表、检定加值明细、收藏与分层升级选择。生命、伤势和自定义资源条随规则切换。主持人可逐人授予怪物生命查看权限。
- 战斗栏支持分环法术与四个自定义位。普通攻击可选择快速或自定义，临时修正可绑定资源消耗。支持可配置反应、战报重开、PF1e 动作超额提醒、审批与撤销。
- 新增 737 枚可复用图标，改进小窗口布局、快速切换棋子的视野同步和大场景性能。多人同时编辑同一角色动作时会提示冲突并保留当前草稿。
- 沿用 v4.2.2 的八个内置地图包。升级前请保存退出并备份完整用户数据。详见[使用说明](https://github.com/Xlking152/RPGmap/blob/v4.3.0/文档/操作指南.md)。

## v4.2.2

「边境酒馆旅店 1.1.0」加入分区废墟。同一发范围攻击跨过外墙时，大厅露出碎木与瓦砾，院子、草地、树丛和石堆各自保留对应的地表痕迹。已有场景继续使用原地图版本。

确认破坏后，缺口沿轮廓出现碎边。火焰、闪电、力场、酸蚀、寒冰和钝击有各自的残留。取消勾选「管理与设置 → 界面显示 → 动态破坏残留」可以保留静态贴图。残留仅供显示，撤销破坏时一起移除。

多处破坏共用一张画布。切换楼层时复用边缘贴图，减少门控和地图裁切的重复计算。试玩方法见[使用说明](https://github.com/Xlking152/RPGmap/blob/v4.2.2/文档/操作指南.md)。

## v4.2.1

在「边境酒馆旅店」沿楼梯拖动棋子就能上下楼。切换楼层时减少了重复绘制。走出没有墙的楼层边缘或踩到楼板缺口后，棋子会落到下方最近的完整楼面，战报提示坠落距离。坠落伤害由 GM 自行结算。

- 墙体会拦住移动，并在墙高范围内挡住视线。桌椅和酒桶默认只作装饰。树木只按树干计算碰撞和遮挡。
- GM 可选「无破坏」「破坏 X 层」「炸成废墟」「完全摧毁」。二楼破坏一层会露出一楼，破坏两层会变成废墟。废墟只算困难地形。完全摧毁首次露出深度为零的坑洞，再次摧毁时可指定重叠区域的加深距离。
- 范围攻击按每个目标所在位置检查楼板。选择「自动」时，本次攻击炸开的缺口也能让攻击命中另一层的目标，完整楼板仍会阻挡攻击。可先预览，应用后也可从战报撤销。
- PF1e 法术沿用原有规则卡和环境破坏开关。火球术等可破坏一层，地震术的坍塌效果与流星爆可造成废墟，造坑术可直接挖出深坑。

升级前请保存退出并备份完整的 `%LOCALAPPDATA%\RPGmap\UserData`。安装器沿用原来的八个内置地图包。试玩步骤和破坏规则见[使用说明](https://github.com/Xlking152/RPGmap/blob/v4.2.1/文档/操作指南.md)。

## v4.2.0

PF1e 的「合集库 → 规则卡」现在可以查阅 **2,678 张内置卡**。GM 可以把一套技能共享给全团，玩家再挑选要学的卡。原来的法术、专长等分类仍可使用。

### 查卡、制卡与学习

- 在合集库、角色卡或战斗快捷栏点卡名、「详情」或小 `i`，即可查看描述、条件、消耗、效果及当前限制。查阅不会施放技能或扣费。卡片会标明哪些效果可自动结算，哪些仍需 GM 裁定。
- 支持搜索名称、编号、标签和正文，按来源、模板、结算方式或学习状态筛选。玩家可跨页勾选多张卡，预览新增、重复、冲突和资源绑定，再按房间设置直接学习或提交 GM 审批。
- PF1e 法术按施法来源登记和准备，检定沿用原有等级，职业能力随成长获得。个人名称和图标会同步到角色动作与快捷栏。修复改名后重复加成、再次导入丢失资源选择及新旧卡混用时的审批问题。
- 可视化制卡器支持文字、主动、被动、法术、检定和组合卡。GM 能派生子模板，调整分类、模块、字段、图标和按钮。支持预览、继续编辑草稿、导出单卡或整包，旧版卡包仍可读取和编辑。

### 规则包与内容扩展

- PF1e 和现有无限跑团随程序独立打包。世界只加载自己选定的规则版本和资源，角色页与战斗栏随之切换。无限跑团沿用已有的 Excel 导入、形态、精力、伤势和判定，本次未新增规则内容。
- 在管理页「规则 → 导入规则」预检和安装 `.rpgrules`，同一规则的多个版本可以并存。新版本不会自动替换旧世界使用的版本。**规则包会执行代码，请只安装可信来源的文件。**
- 作者可在包内定义目录、技能、模板和素材，自动生成合集与规则卡。补充同类内容可单独分发 JSON 扩展。支持多文件预览、同版分卷合并、去重和换版比较。
- GM 可将扩展安装到同规则合集库，或只共享给当前世界。新安装的独立卡包默认仅 GM 可见。撤回前会检查依赖，已学卡保留原版本、个人设置和资源余额。

### 房间权限与存档

- GM 可从具体敌人的「状态」页直接清除减益，同模板的其他敌人不受影响。玩家可从角色卡或快捷状态申请解除自己控制对象的减益，GM 在「记录」中批准后生效。自动到期和技能净化仍按原规则处理。
- 修复 GM 公开敌人后，玩家立即施放技能偶尔因重复写入迷雾而收到世界版本冲突的问题。
- 修复同机玩家越权修改普通合集、切换身份后仍可操作旧弹窗、重连后 GM 归属权限按钮异常等问题。
- 修复旧无限跑团存档启动、跨规则导入世界时误判依赖的问题。自定义状态与内置定义同编号且内容冲突时会提示核对，避免覆盖。非活动世界的恢复点包含最新已确认操作，新恢复点还会保存玩家名单。
- 单个规则包损坏时仍可启动其他不受影响的世界。外部包可用同指纹原包修复，卸载前会列出相关世界、恢复点及其他依赖。

### 性能与工具

- 合集先加载目录，打开详情或批量操作时再读取对应内容。减少棋子移动时对隐藏视野列表、角色页和整份世界数据的重复处理。
- 本机 Chrome 单 GM、历史兰州 1.2.0 压力复测中，优化前后 100 枚棋子普通场景的输入到下一帧 P95 从 22.6 降至 11.9 毫秒。500 枚棋子的普通与视野光照场景均从约 52.6 提升到约 60 FPS。
- MCP 支持 v3 规则卡的查询、学习、更新、个性化和导出，保留旧命令。Windows 发布流程直接测试正式安装器，安装、升级和 MCP 验收通过后发布同一文件。源码目录的 `一键测试.bat` 可复测已有正式安装器。

**升级前**请保存并退出，备份完整的 `%LOCALAPPDATA%\RPGmap\UserData`，另存自行安装的原规则包。沿用原目录覆盖安装，升级后请玩家重新打开加入地址。安装器仍内置兰州 1.3.0 和七张场景图。

[规则卡使用说明](https://github.com/Xlking152/RPGmap/blob/v4.2.0/文档/通用规则卡使用说明.md) · [规则包制作与潮汐示例](https://github.com/Xlking152/RPGmap/blob/v4.2.0/文档/规则包制作与使用指南.md) · [大地图复测](https://github.com/Xlking152/RPGmap/blob/v4.2.0/文档/大地图移动与输入性能复测.md)

## v4.1.0

- PF1e 角色卡新增规则卡编辑器。可从内置动作、专长与背景选择预设，也可创建自定义主动或被动技能。玩家和 AI 可共用 JSON 卡包，预览后一次导入，沿用世界的改卡审批。
- 主动卡可以给目标或施放者赋予被动。限时效果仅在参战时按轮扣减，脱战后保留剩余轮数，再参战后继续。也可设为直到解除，由 GM 随时移除。
- 修复低环法术位用尽后无法选用可用高环位的问题。普通代付保留法术原环级，具备法术升阶时可另选升阶。预览显示实际消耗、有效环级和豁免 DC。
- 内置 1,749 个法术。选择「数值或状态」可找到 389 个有对应效果的预设。另有 591 个提供检定、范围或计时辅助，769 个仅登记施法。复杂目标、路线、叙事等情形仍需 GM 判断。
- 补充 PF1e 战技、武器连击、伤害减免、职业特性、专长与背景的计算。修复部分规则书名称截断、同系法术漏字段和特性绑定问题。已有个人书可在启动器重新导入以更新资料。
- MCP 支持查找卡片、预览导入、释放与撤销。修复光源切换时总会点亮的问题。批量切换时每盏灯按自身状态开关，损毁的灯仍须先修复。
- 源码目录新增 `一键MCP测试.bat` 和 `本地打包.bat`。开发者可在临时世界里自动验证地图操作、PF1e 战斗、只读权限和重启后的存档，无需下载候选包。
- Windows 安装器仍内置兰州 1.3.0 和七张场景图。升级前请备份用户数据，升级后请玩家刷新浏览器。

## v4.0.1

- 修复 PF1e 角色升级、兼职时，未选的生命骰或奖励导致提交失败的问题。升级前可继续用预览核对生命值、职业和法术位。
- 修复独立 NPC 棋子升级或神话升阶后，成长记录、资源和撤销结果未正确保留的问题。用完最后一次里程碑机会后，撤销只返还一次。请从地图棋子打开 NPC 角色卡进行升级。
- 棋子缺少飞行能力时，高度输入框恢复实际数值，并提示主持人在「棋子设置 → 高级 → 移动能力」中授权飞行。原有移动权限继续生效。
- 覆盖安装前请保存并退出，备份完整的 `%LOCALAPPDATA%\RPGmap\UserData`。升级后请让玩家重新打开加入地址。

## v4.0.0

- 主持人可把玩家和随行棋子派往不同场景。各队独立移动、战斗和重连，聊天可选择公开、场景或分队频道。旧世界默认保持全桌共享。
- 拖动棋子时可分段测距、设置拐点、撤销上次有效移动。加入先攻条、回合提醒、团体检定、NPC 发言、快捷搜索、短休和长休。
- 新增港口仓库、山隘哨堡、地下神殿和场景触发器。安装包内置八张地图。升级前请备份世界和用户数据。
- PF1e 增加一级建卡、升级和兼职。收录 163 个职业、1,161 个变体记录和 6 条神话道途，其中 158 个职业可按级成长，1,050 个变体可辅助应用。
- 内置 1,749 个法术，保留原有 35 个编号。12 个自动结算、210 个部分辅助、1,527 个手动裁定。按施法来源记录法术位与准备，支持预览、扣费、撤销和分队战报。
- 扩展专长、特性、装备、战技和图鉴。主持人能预览并批量投放遭遇、指定伙伴主人，独立实例分别记录生命和资源。MCP 同步支持建卡、检索、施法、机关和分队。
- 支持在本机导入、更新与回退 PF1e 中文规则书 v2.32.0。导入前展示同编号条目、待核对项和法表差异。安装包不包含个人规则书文件。
- 支持调节界面缩放、侧栏宽度、对比度及战斗特效。优化地图破坏与光照更新，减少动态效果时暂停战斗特效。

## v4.0.0-rc.6

- 主持人可分组并转移棋子，每组能在自己的场景探索、移动和战斗。切换主持人视角不会改变已分组玩家的场景。
- 支持公开聊天、场景聊天、分队聊天及重新加入，保留旧世界的共享场景默认行为。

## v4.0.0-rc.5

- 战斗和地形破坏会播放简短特效，支持火焰、寒冰、闪电、奥术、治疗和物理打击。
- 在显示设置中选择关闭、低、中或高。启用减少动态效果时暂停战斗特效。

## v4.0.0-rc.4

- 为现有 PF1e 合集的 35 个法术补充图标、目标预览、施法结算和主持人裁定提示。
- 新增 MCP 工具 cast_spell，支持预览、释放与撤销。

## v4.0.0-rc.3

- 增加港口仓库、山隘哨堡和地下神殿。保留原有五张内置地图。
- 主持人可在场景中画出触发区，设置陷阱豁免、门锁、提示音、讲义和敌人显现，按路径实际穿越结算。
- 私密配置保留在主持人端，触发后的移动不能撤销。MCP 新增 manage_trigger。

## v4.0.0-rc.2

- 移动时显示路线和移动消耗，支持设置拐点、撤销最近一次移动。主持人可锁定队伍移动。
- 先攻条显示轮次、行动顺序和回合提醒。玩家只能看到敌人伤势概况。新增短休、长休和团体检定。
- 按 Ctrl+K 打开快搜。主持人可切换 NPC 发言，骰盘支持收藏常用骰式。
- 角色与合集支持多级目录，快捷栏支持分类、排序和翻页，物品可单独设置免消耗。

## v4.0.0-rc.1

- 预览版使用独立目录，解压后直接运行 RPGmap.exe。保留 v3.8.2 正式安装及其存档。
- 优化地图工具、角色卡与侧栏，支持调节侧栏宽度、界面缩放、高对比度和减少动态效果。
- 优化范围破坏预览、灯光和地图刷新，统一服务端和 MCP 的场景校验。
- 此阶段保留五张内置地图和全桌共享场景。分队独立场景将在后续阶段交付。

## v3.8.2

- 新建范围默认 10 ft。放置后可继续调整位置、大小和方向，地图预览显示破坏形状与命中目标。地形破坏简化为四档。
- 主持人可单独开启棋子伤害，勾选目标后输入固定值或骰式。全体共用一次结果，战报可撤销扣血、破坏与坠落。
- 修复扇形瞄准命中目标后界面停滞和友伤切换，调整焦土边缘、坑洞形状与连通水面的扩散表现。
- 民宅增加联机进出申请及主持人审批，修复动态返回门，调整门窗操作和可见范围。
- 光源控制并入视野面板，修复棋子设置、归属权限与合集库入口，补齐附属物和光源图标。
- 沿用 v3.8.1 内置的五张地图，增加从 v3.8.1 正式安装器覆盖升级的检查。

## v3.8.1

- GM 和玩家均可通过「附属物」投放光球、宠物、随从及召唤物。修复空字段导致的拒绝，并处理切图后迷雾更新引发的并发提交冲突。
- 同一角色的多位拥有者各自控制自己投放的附属物。撤销主人权限后控制权同步失效。切图遵守随行开关和主人归属。
- 修复目盲、隐身、真视及移除共享视野后的可见性。背包中的光源在删除或耗尽时熄灭，点亮期间修改照明范围即时生效。
- 修复窗板、翻窗和灯具破坏与恢复的场景同步。按所在楼层判断破坏范围，玩家跳坑、爬坑由服务器核验落点。
- 玩家可从楼板破洞主动跳落。服务器核验棋子控制权、所在楼层和距离，并根据仍存在的洞口决定落点。
- 补齐联机窗板、翻窗及四种灯具操作的请求映射，按实际目标核验灯具控制权限。
- 切图时停止原场景的音频并关闭讲义，同名讲义按场景分开保存。后台状态刷新时保留附属物表单中的输入与焦点。
- 保留兰州 1.3.0 和四张通用地图 1.0.1，恢复 3.7.0 原始指纹校验，阻止通过旧名称移除使用中的地图。升级时把确认来自历史版本的旧兰州程序归档保存到 ProgramRecovery。
- 更新构建依赖和 Windows 文件占用处理。候选构建增加从 3.7.0 和 3.8.0 升级的独立检查。

## v3.8.0

- 已知问题：Chrome 玩家投放光球时可能被客户端拒绝。召唤物表单和其他未完成的双端验收见 [v3.8.1 修复交接](文档/v3.8.1修复交接.md)。

- 北宋兰州城 1.3.0 使用永久区域 ID lanzhou-region，包含总览、城南坊市与懒克隆民宅。边境酒馆旅店、林间溪桥伏击战、荒野古遗迹营地、石砌地牢墓穴升级为 1.0.1，保留 1.0.0 供旧场景引用。溪桥北岸新增可破坏防洪堤。
- 引入多楼层、局部掀顶、楼板破洞、门窗与传送入口。五层递进破坏支持四档强度、元素贴花、深坑高程和静态灌水。
- 增加独立光源层、窗板与翻窗、光照及感知效果、附属物随行与共享视野。MCP 支持灯具、门窗和分队迁图。
- 预发布 Chrome 159 隔离组件测试中，连续破坏与灌水 90 帧由 8.11 FPS 提升至 99.65 FPS。移动光源 120 帧静态缓存命中 120 次，未命中 0 次。完整客户端表现取决于实际场景。
- 保持 World schema 4 和规则接口 1。保留独立 3D 骰子，Leaflet 动态导入和分包预算留待 v4 处理。

## v3.7.0

### Phase 0 — 分层资产规范与 46 张 WebP 高清素材入库
- 升级 `scripts/index-map-assets.mjs` 与 `素材库/资源索引.json`（`formatVersion: 2`），在保留原有 40 条索引基础上新增扫描顶层 `素材库/{L0,L1,L2,L3,L4}/` 并映射 `素材库/manifest.json` 元数据（`seamlessTile`、`isWater`、`blocksVision`、`defaultElevationFt`、`ruinTerrainTag` 等），总计 **86** 条资产零报错入库。

### Phase A — 引擎瘦身、5 层递进破坏、连续正负高程与静态灌水
- **移除不可交互动态居民（旧包无害兼容）**：删除 `src/render/street-life.js`、`maps/lanzhou/city-life.js`、`maps/lanzhou/street-art.js` 并清理相关挂载与 UI 开关；保留 `src/vision/atmosphere.js` 本机天气光照与 `src/ui/audio-engine.js` 环境音效；`src/packages/map-archive.js` 对旧版 `.rpgmap` 的 `ambience` 与残留精灵图静默跳过，确保历史 `Lanzhou-1.1.5.rpgmap` 无缝兼容。
- **5 层实时可破坏架构与严格递进打穿**：收敛为 L0（完全破坏区）→ L1（轻型破坏区）→ L2（标准地表与免疫陆地炸坑的水体）→ L3（实体专属废墟，`terrainTag: "rubble"`，无遮挡可通行）→ L4（完好实体，保留未损部分高度/遮挡/碰撞）。支持 `L4 → L3 → L1 → L0`、`L2 → L1 → L0`、`bridgeOverWater: true` 打穿直露 L2 水面，以及完全可逆幂等的 `undo` / `restore` / `reset`。
- **连续正负高程与 L0 深坑持续加深**：移除 `elevationMeters >= 0` 非负钳制，支持 `terrainElevationZones[]` 原生凹陷与可爬高地；L0 重复受击每次加深 `-5 ft`（`-1.524 m`）并逐级渲染暗化遮罩与等高阴影。
- **2D 圆柱视野与山顶俯视过滤**：默认视野与光照切换为 2D 平面圆测距（`distance2dMeters <= rangeMeters`）；光线投射忽略 `topElevationMeters <= observerElevation` 的低顶高障碍，避免山顶被脚下山体挡住视野。
- **事件驱动静态灌水（确定性 BFS）**：仅在破坏/撤销/恢复/加载时执行一次，从原生水体出发按 AABB 与邻接关系及挡水墙体阻隔判断连通低洼面片（`elevationMeters < waterLevelMeters`），渲染静态水面与湿岸描边并标记 `terrainTag: "flooded"`。
- **北宋兰州城 1.2.0 升级**：移除动态居民配置，补齐黄河水位、浮桥 `bridgeOverWater: true`、4 个命名出生点（`spawn_south_gate`、`spawn_pontoon_bridge`、`spawn_west_market`、`spawn_east_dock`），接入专属 L3 WebP 废墟贴图（`l3_01_song_brick_tile_rubble.webp` 与 `l3_03_fallen_timber_charred_woods.webp`）并清理 2 张未引用旧纹理（`texture-03.webp` / `texture-06.webp`）。

### Phase B — 跨图迁团、状态/光环归属修复与命名出生点排布
- **World / Scene 状态与 L1/L2 光环归属修复**：`Actor`、`prototypeToken` 与 `Token` 统一持久化 `auras` 可选字段（严守 `World schema 4`）；修复 `src/aura/engine.js` 与 `src/entities/index.js` 在光环源迁离后无法清理旧图残留 `aura:*` 状态的缺陷；验证链接 PC 的 HP/临时 HP/法术位/`customResources`/`effects`/`auras` 与非链接随行单位状态完整随迁。
- **命名出生点契约与队形排布**：扩展 `normalizeSpawnPoints`（`label`、`radiusMeters`、`facingDeg`、`defaultFormation`），在 `src/spatial/kernel.js` 新增纯函数 `allocateSpawnSlots` 支持紧凑/散开队形自动避障、避水、避墙、去重叠；`get_map_state` 显式透出 `spawnPoints` 列表。
- **原子化 MCP 跨图迁团工具 `transition_scene_tokens`（工具总数 37 → 38）**：支持 `scope: 'party' | 'selected'`、`includeCompanions`、`formation`、`activateTargetScene`、`endSourceCombat` 与 `tempBuffPolicy`（`keep` / `clear_encounter` / `advance_minutes`），保障「图 A → 图 B → 返回图 A」往返幂等（复用原 `actorId` 棋子零重复分身，源图破坏/深坑/灌水/门状态/迷雾 100% 保留）。

### Phase C — 自动化质量门禁、声明式制图装配器与制图 Skill
- 新增 `scripts/validate-map-source.mjs`（并集成进 `scripts/export-map-packages.mjs`）：打包前强制校验 L3 废墟配对与尺寸、包内资源引用（禁外链与 `<script>`）、多边形非退化/无自交/不越界、门宿主对齐、`spawnPoints` 至少 6 人无障碍落位与包体上限（25 MB 告警 / 80 MB 阻断）。
- 新增 `scripts/build-standard-map.mjs` 声明式标准地图装配器：从 `map-source.json` 生成静态分层 SVG（无缝 `<pattern><image>` 平铺与 `transparent_cutout` `<image>` 贴图，零脚本零动态居民）、打包引用 WebP 与 `artAssets.ruins` / `artAssets.doors`。
- 新增 `.agents/skills/rpgmap-map-authoring/SKILL.md` 并同步更新 `文档/开发与制图说明.md`。

### Phase D — 4 张内置通用战术地图、多图外置分发与端到端验收
- 基于 `build-standard-map.mjs` 新增并接入 46 张 WebP 分层素材的 4 张 PF/D&D 通用战术地图：
  - **边境酒馆旅店**（`frontier-tavern-inn@1.0.0`，24×18 格）
  - **林间官道与伏击木桥**（`forest-ambush-bridge@1.0.0`，25×35 格）
  - **荒野古遗址营地**（`ancient-ruins-camp@1.0.0`，25×25 格）
  - **洞穴入口与小型地城**（`cave-entrance-dungeon@1.0.0`，30×30 格）
- `scripts/release-map.mjs` 新增 `releaseMapsFor()`（`3.1.0–3.6.1` 保持单图 `1.1.5` 冻结不变，`3.7.0` 返回全部 5 张内置 `.rpgmap`），全部走 `resources/bundled-maps/` 外置分发（严禁混入 `resources/app/`）。
- 管理首页 `src/app/desktop-setup.js` 新增「重装全部缺失内置地图」快捷按钮（复用 `POST /api/manage/maps/restore-bundled`，不覆盖已有版本）。
- 新增 `tests/e2e-v370-campaign-flow.test.js` 真实加载全部 5 张导出 `.rpgmap` 跑通跨图迁团、室内破坏、炸桥灌水、分队侦查、往返幂等与多图重装验收。

## v3.6.1

### 桌面版实机体验热修
- **清除右下角重叠棋子摘要窗**：在 `src/ui/combat-hud.css` 添加 `body[data-combat-hud-active="true"] .selected-token-summary { display: none !important; }`，并在 `src/render/token-layer.js` 中检测战斗 HUD 激活态及监听 `rpg:combat-hud-layout`，彻底消除旧白底卡片遮挡新战斗栏的问题。
- **新建 / 导入角色统一阵营与类型选择器**：在 `src/actor/classification.js` 新增 `ACTOR_DISPOSITIONS`、`defaultDispositionForActorType`、`normalizeDisposition`、`resolveActorDisposition`；在 `src/ui/input-dialog.js`、`src/entities/index.js`、`src/entities/ui-live.js` 为新建角色和导入角色（XLSX / JSON 卡片）补齐 `pc`/`npc`/`monster`/`summon` 类型与 `friendly`/`neutral`/`hostile` 阵营倾向选择器（随类型自动给默认并支持手动覆盖）。角色卡概览区与编辑态分类栏支持 GM 随时调整阵营（独立实例仅更新该棋子实例，共享角色更新模板），`src/actions/targeting.js` 的 `isAlly()` 优先按阵营倾向准确区分敌我。
- **范围法术友伤双入口开关**：动作编辑器（`src/actions/ui/editor-modal.js`）文案明确为「允许友伤 / 包含友军（`includeAllies`）」与「包含自身（`includeSelf`）」；范围瞄准确认条（`.rpg-aim-confirm-bar`）新增实时切换胶囊按钮「友伤：开 / 关」，点击即刻反转当前施法会话并重算命中高亮与人数（且多人联机时覆盖旧保存动作）。瞄准控制器统一复用 `targeting.js` 的 `isAlly()`。
- **桌面端内置 PF1e / 无限跑团预设合集包与语义图标同步**：
  - 将 `packs/pf1e/`（8 个标准包）、`packs/infinite-horror/`（5 个标准包）以及 `artifact/pf1e-chm-packs/`（若存在）打包至 `resources/bundled-compendium/`（严禁混入 `resources/app/`），同步更新 `desktop/runtime-paths.cjs`、`desktop/main.cjs`、`desktop/builder.config.cjs`、`desktop/installer.nsh`、`scripts/build-desktop-runtime.mjs` 与 `scripts/verify-desktop-package.mjs`。
  - `deployment/local-server/compendium-store.mjs` 新增 `resolveDefaultBuiltinCompendiumsDir` 优先读取 `RPGMAP_BUNDLED_COMPENDIUM_DIR`，只读合并且绝不覆盖用户自建包，并在 `search()` 摘要透出 `icon` / `iconTone` 字段。
  - 为 `src/rulesets/pf1e/actions.js`（30 条）与 `src/rulesets/infinite-horror/actions.js`（3 条）补齐 `sem:*` 语义图标，并在目录卡片、动作预设弹窗、右侧快捷技能按钮与战斗 HUD 动作槽统一通过 `renderIconBadge()` 渲染（无 `icon` 的旧动作按 `category` 与名称自动回退）。

### MCP 阵营与友伤能力同步（工具总数 36 → 37）
- `spawn_token` 新增可选 `disposition`（`friendly` / `neutral` / `hostile`），未传时按 `actorType` 自动推导默认并写入 actor 与 token。
- `query_area_targets` 与 `cast_area_attack` 新增 `casterTokenId`（回退 `anchorTokenId`）、`includeAllies`（未传兼容 `true`，传 `false` 复用 `src/actions/targeting.js` `isAlly()` 排除友军）与 `includeSelf`（默认 `false`），并返回生效值及 `excludedAllyTokenIds`。
- 新增工具 `set_actor_disposition`（`actorId`/`tokenId` 二选一、`disposition` 必填、可选 `actorType` 与 `narration`），支持剧情中动态切换角色/独立棋子阵营并实时刷新前端画布与友伤判定。
- `get_map_state` 与 `get_actor_sheet` 摘要显式返回 `actorType` 与 `disposition`。

### 细分武器图标、1 号位主武器联动与弹药/负重系统
- **8 种细分武器 SVG 图标**：在 `src/ui/icon-catalog.js` 的 `BUILTIN_ICONS` 与 `SEMANTIC_ICON_MAP` 中补充 `greatsword`、`katana`、`dagger`、`spear`、`crossbow`、`staff`、`pistol`、`rifle` 线条矢量剪影及中英文名称自动识别规则，并同步更新 `src/rulesets/pf1e/actions.js` 与 `packs/pf1e/actions.json`（巨剑、匕首、短剑、标枪）。
- **战斗栏 1 号位自动绑定主武器**：在 `src/ui/combat-hud.js` 新增规则无关的 `resolvePrimaryWeaponAction()`，自动绑定 `category === 'weapon' && equipped && quantity > 0`（优先 `isPrimary`）；支持关联 `actionId` 或按 `weapon` 参数动态构造攻击动作；法杖无战斗参数默认 `1d6` 钝击，徒手回退规则集 `hud.defaultUnarmedAction`。格子右上角显示剩余弹药角标（`20` / `∞`），不足时标红提示。
- **武器/弹药负重与编辑器**：在 `src/actor/weapon-ammo.js`、`src/rulesets/pf1e/actor.js`、`src/rulesets/infinite-horror/actor.js` 支持 `weapon`、`ammo` 分类及可选 `weapon` 结构与 `isPrimary`（仅显式提供时写入，旧存档迁移字节级兼容），补齐常用武器/法杖/弹药预设并支持角色卡武器参数与弹药编辑。每次消耗或增减弹药实时重算负重总重与负重等级。
- **通用弹药消耗与全局无限弹药模式**：`action.cost` 支持 `type: 'ammo'` 与 `action.ammo`，`world.settings.patch` 新增 `infiniteAmmo` 全局开关（右上角设置菜单可一键切换），动作编辑器与施法确认窗支持单发/3连发/5扫射临时调整 `perShot`、0 弹药拦截与 GM 放行/无限弹药切换，归零保留条目并支持退回。
- **MCP 同步**：`get_actor_sheet` 新增透出 `primaryWeapon`、`ammo`、`encumbrance` 与 `infiniteAmmoMode`；`spend_resource` 在全局无限弹药模式下自动放行不扣弹药库存。

## v3.6.0

### Phase 0 — 语义图标引擎、三层技能槽与外置资产包底座
- 新增 `deployment/local-server/asset-pack-store.mjs` 通用外置资产包安全底座（`isValidPackId`、路径穿越与符号链接越界拦截、ETag / `304`、HTTP `Range` 分片支持），`dice-pack-store.mjs` 完全复用并保持 100% 向下兼容。
- 新增 `deployment/local-server/icon-pack-store.mjs` 并挂载 `/api/icon-packs`（`<= 512 KB`、SVG 安全正则校验与官方默认画册挂载位）。
- 完成语义图标引擎、三层技能槽（`icon-badge.js` / `icon-badge.css`）与全量规则无关 `sem:*` 图标打标（`artifact/pf1e-chm-packs/` 3,279/3,279、`packs/pf1e/` 96/96、`packs/infinite-horror/` 11/11）。

### Phase A — XP 成长轨、职业/变体合集与升级兼职向导
- 向后兼容扩展 `COMPENDIUM_PACK_CATEGORIES`（新增 `classes` / `archetypes`），补齐 `packs/pf1e/classes.json`（11 个核心职业）与 `archetypes.json`（8 个变体），全部使用 `sem:class.*` 图标。
- 在 `src/ruleset/contract.js` 新增可选 `progression` 契约，落地纯核心规则无关升级引擎 `src/progression/level-up-engine.js` 与懒加载向导 `src/ui/level-up-wizard.js`，支持同职业升级、兼职、变体替换、N 选 K 与无损回退。
- 新增 3 个 MCP 成长工具：`award_xp`、`preview_level_up`（只读）、`apply_level_up`。

### Phase B — 魔兽 III 风底部战斗 HUD、自定义动态资源条与高辨识度瞄准确认栏
- 在 `src/ruleset/contract.js` 新增 `ruleset.ui.hud` 声明式配置契约，补齐 `pf1e`（AC / 先攻 / 速度）与 `infinite-horror`（防御 / 先攻 / 移速）配置。
- 扩展 `customResources`（`color`、`effect: liquid | energy | flame | calm`、`showInHud`）与 `hudPins`（最多 10 项），并在角色卡资源区新增「＋ 添加自定义资源 / 计数器」编辑器。
- 新增 `src/ui/keyboard-guard.js` 与懒加载 `src/ui/combat-hud.js` / `combat-hud.css`（纯 CSS GPU 合成动画，遵守减动效降级），实现左头像 + 3 核心徽章、中流动性资源条 + Buff 条、右 4×3 双模式动作栏（首页 8 钉选 + 4 菜单 `9/0/-/=`，子菜单 11 项分页 + 槽 12 固定 `↩ 返回`）及顶部战斗先攻条。
- 升级 `src/actions/ui/aiming-controller.js` 并抽离纯函数 `src/actions/ui/aim-confirm-state.js`，提供高对比度四角准星锁定环与悬浮确认条（`Enter`/`Space` 确认、`Esc` 取消）。

### Phase C — L1/L2 光环引擎、双轨音频与 SMTC、Ping 与讲义弹窗
- 新增 `deployment/local-server/aura-pack-store.mjs`、`exchange-format.js` 的 `aura-preset` 交换格式，以及规则无关纯核心 `src/aura/engine.js`（进出圈自动挂/卸 `aura:<sourceTokenId>:<auraId>` Buff，不覆盖手动状态）。
- 新增 `deployment/local-server/audio-pack-store.mjs`（支持 HTTP `Range` 流式分发）、零字节 WebAudio 程序化底噪引擎 `src/ui/audio-engine.js`（`rain`/`wind`/`fireplace`/`tavern`）、双标签音频控制台 `src/ui/audio-panel.js`，以及可选 Windows SMTC 桥接 `deployment/local-server/smtc-bridge.mjs`（仅本机控制，不抓取第三方音频流）。
- 新增 `src/ui/handouts-panel.js` 讲义弹窗（`all` / `selected` / `gm` 三级权限隔离），并在 `mcp/src/runtime.mjs` 新增 4 个 MCP 工具：`list_audio_playlists`（只读）、`play_audio`、`push_handout`、`ping_map`（工具总数增至 **36**，只读 **9**）。

## v3.5.2

### 跨世界外置技能 / 法术合集库持久化

- 新增 `deployment/local-server/compendium-store.mjs`：外置合集包默认持久化至 `%LOCALAPPDATA%\RPGmap\UserData\compendiums\<rulesetId>\<packId>.json`（支持 `RPGMAP_COMPENDIUMS_DIR` 环境变量覆盖供单测隔离），与 `resources/app/` 完全隔离。
- 复用 `src/content/exchange-format.js` 的 `parseCompendiumPackJson`（`schemaVersion: 1`, `kind: 'compendium-pack'`）严格校验导入包，支持 `spells` / `actions` / `items` / `features` / `statuses` / `actors` / `monsters` / `mixed`，强制单包 `<= 8 MB` 上限并严格拦截路径穿越。
- 自动合并内置基础示例包（`packs/<rulesetId>/*.json` 只读基线）与用户外置导入包（同 `packId` 或 `item.id` 时用户外置包优先），导入一次即可在新建同规则世界中跨世界复用。
- 在 `deployment/local-server/server.mjs` 挂载完整 REST 接口：`GET /api/compendiums`、`GET /api/compendiums/search`、`GET /api/compendiums/item/:packId/:itemId`、`POST /api/compendiums/import`（仅 GM / 本机权限）与 `DELETE /api/compendiums/:rulesetId/:packId`（仅 GM，不影响内置基线）。

### 独立「技能 / 法术合集浏览器窗口」

- 新增 `src/ui/compendium-browser.js`（归入 `lazy-runtime-tools` 异步分包，首屏 `initialJsGzip` 零增长，100% 规则无关，样式遵循 `src/ui/design-tokens.css`），在顶部工具栏与侧边栏「通用合集」顶部提供「打开合集库」入口。
- 支持可拖拽大窗与 `Esc` 关闭，配备合集包下拉、分类切换、环位快速胶囊（存在 `cost.spellLevel` 条目时自动显示 `0环`–`9环`）、实时关键词搜索、导入/导出/删除外置包，以及左分页列表 + 右完整详情视图。
- 提供三大一键操作：**复制到选中角色**（遵循三态改卡权限）、**复制 JSON 模板**（便于玩家微调自创技能再导入）与 **导入至当前世界 / 直接施放**（GM 权限下支持加入世界共享库或直接拉起施放面板）。

### MCP 跑团全闭环工具集（29 个工具，栖羽终端免更新自动发现）

- **按需合集查库（3 个）**：
  - `search_compendium`（只读可用）：按关键词、分类、环位与合集包检索，仅返回 `<= 80` 字精简摘要，避免撑爆 AI 上下文；
  - `get_compendium_item`（只读可用）：按需返回单条完整结构化数据（`description`、`cost`、`targeting`、`check`、`effects`、`rangeMeters` 等）；
  - `grant_compendium_item`（写入工具，只读模式禁用）：将合集中的法术/动作/物品/专长或临时剧情小道具（`customItem`）直接赋予目标角色并提交权威世界变更。
- **过剧情与战斗全闭环（7 个新增 + 1 个增强，均纳入 `execute_operations` 原子批处理并更新 `initialize` 引导）**：
  - `get_actor_sheet`（只读可用）：按 `actorId` 或 `tokenId` 按需读取单张角色卡核心数值摘要（属性、豁免、技能、法术位、职业/自定义资源、背包与充能、专长、动作与状态）；
  - `post_narration`（写入）：向聊天栏发送剧情旁白、NPC 台词或系统提示（支持 `speaker`、`visibility: 'public' | 'gm'`）；
  - `spend_resource`（写入）：扣除或恢复角色的法术位（`spellLevel`）、职业/自定义资源（`resourceId`）或物品充能/数量（`itemId` + `delta`），并写入战报；
  - `rest_actor`（写入）：对一个或多个角色执行长休恢复（回满 HP、清除非致命伤、恢复法术位/资源/充能）；
  - `set_token_visibility`（写入）：切换棋子可见性（`public` / `gm` / `party`），支持伏兵现形与潜行隐身；
  - `add_marker` & `remove_marker`（写入）：在地图 `(x, y)` 放置或移除线索点/陷阱/路标/区域标记（支持 `public` / `gm` / `party`），并在 `get_map_state` 中返回场景 `markers` 列表；
  - 增强 `apply_hp_change`：支持 `tempHp`（`add` / `set` 临时生命）与 `nonlethal`（非致命伤害）模式，保持无限恐怖 `B/L/A` 100% 向后兼容。

## v3.5.1

### 跨应用自动发现握手协议

- 新增 `deployment/local-server/runtime-discovery.mjs`：服务端监听成功后原子写入 `%LOCALAPPDATA%\RPGmap\runtime-endpoint.json`（`schemaVersion: 1`，含 `version`、`pid`、`url`、`mcpEndpoint`、`userDataDir`、`worldId`、`startedAt`，严格白名单过滤，零密钥泄露），World 切换时自动刷新，进程退出时按 PID 归属安全清理（避免旧实例误删新实例）。
- 桌面主进程 `desktop/main.cjs` 启动就绪后自动原子写入 `install-manifest.json`，供外部跑团工作台在 RPGmap 未启动时定位并一键拉起。

### NSIS 原地覆盖升级体验优化

- 为 Windows NSIS 安装器配置固定 `guid` 并启用 `runAfterFinish: true`（升级完成默认勾选启动），保持 `perMachine: false`、`allowElevation: false` 与 `deleteAppDataOnUninstall: false` 安全红线。
- 增强 `desktop/installer.nsh` 的 `customInit`：检测到已安装旧版 RPGmap 时自动读取注册表 `InstallLocation` 回填安装目录，实现下载新版双击即可平滑原地覆盖升级，完整保留 `%LOCALAPPDATA%\RPGmap\UserData` 内全部世界、地图、骰子包与存档。

### 文档与生态联机补强

- 全面更新 `README.md`，新增面向玩家与主持人的「快速上手与常用按键/操作指南」「覆盖升级说明」「与栖羽终端（AI 主持人 / 多智能体工作台）联机」及「友情链接」章节。

## v3.5.0

### FVTT 风格 3D 物理自定义骰子系统

- 新增全屏透明 WebGL 3D 物理骰子覆层（纯 MIT 依赖 `three` 具名按需导入 + `cannon-es`，独立异步分包 `dice-3d-engine`，首屏 `initialJsGzip` 零增长），不阻挡 Leaflet 2D 地图拖拽缩放，支持 `webglcontextlost` 静默降级为 2D 即显。
- 落地“**先算结果，再演物理**”离线同步模拟与面材质/UV 重映射校准方案，100% 精准匹配服务端权威点数且无“落地硬拧”穿帮；完整支持 `d4`–`d20`、`d100`（自动拆分十位/个位双骰）、`dropped` 弃骰落地淡化、`isExplodedRoll` 爆骰二段延迟抛掷与单次同屏 24 颗上限截断。
- 骰盘内置「3D 骰子」「落地揭晓」「骰子音效」本机开关（持久化至 `localStorage`），开启落地揭晓时聊天栏新掷骰卡片先显示滚动占位并在落地回调后自动揭示完整点数。

### 四层外观继承、L1 捏脸编辑器、WebAudio 音效与暗骰防泄密

- 在规则契约 `prepareUiConfig()` 中新增声明式 `ui.dice` 插槽（分别为 `pf1e` 与 `infinite-horror` 注入规则风味配色），实现四层外观继承（系统默认 → 规则集 `ui.dice` → 角色卡 `actor.prototypeToken.dicePresetId` → 玩家本机偏好与「覆盖他人皮肤」开关），UI 与 3D 表现层保持 100% 规则无关。
- 新增 L1 程序化捏脸编辑器弹窗（内置「经典石板」「赤曜石」「翡翠秘银」「深海星辉」4 套纯程序化皮肤，支持材质粗糙度/金属度、配色、字体、逐面文字/安全 SVG 符号与小窗实时 3D 预览），并扩展跨端统一交换格式 `src/content/exchange-format.js` 新增 `kind: "dice-preset"`（保持 `schemaVersion: 1`）支持一键 JSON 导入导出。
- 新增原生 WebAudio 程序化碰撞音效合成器（零重音频资产），按物理模拟记录的桌面撞击与骰子互撞时间点及相对速度实时映射音量与音高。
- 服务端与客户端全面落地**暗骰防泄密“幽灵骰”**：暗骰（`blind: true` / `visibility: 'gm'`）仅向 GM 下发权威点数与聊天记录，非 GM 玩家仅收到脱敏 `ghostDiceHint` 并播放半透明无数字的幽灵骰动画，协议层零泄露。

### L2 `.glb` 自定义模型包、暴击特效与 MCP 双向暗骰联线

- 支持 L2 自定义 `.glb` 骰子模型包：桌面运行期外置存放于 `%LOCALAPPDATA%\RPGmap\UserData\dice-packs\<packId>\`（绝不混入 `resources/app/`），提供局域网只读静态分发路由 `/api/dice-packs` 与 `/api/dice-packs/:packId/:assetPath`（严格拦截路径穿越、符号链接穿越与超过 2 MB 的 `.glb`，附带 `ETag` 与不可变缓存头），并在外观编辑器内提供一键导入入口。
- 新增 `glb-loader.js`（归入异步 `dice-3d-engine` 分包），基于 manifest 的 `faceNormals` 计算局部修正四元数 `q_fix` 叠加渲染姿态，2000ms 超时或模型损坏时自动无缝降级为 `proceduralFallback` 程序化皮肤；同时为大成功（如 d20 自然 20 / 无限恐怖 10 爆骰）与大失败（自然 1）新增纯 Three.js 轻量落地光环/星尘粒子特效（受低配/降级开关控制），并预留桌面常驻拖拽甩骰交互钩子。
- 贯通 MCP `roll_dice` 暗骰参数（`blind` / `visibility: 'public' | 'gm' | 'blind'`），使栖羽终端与本地 AI 主持人的单骰/批量暗骰同样走服务端防泄密与幽灵骰广播；继续保持 **World schema 4**、**`RULESET_API_VERSION = 1`** 与内置兰州 `1.1.5` 地图完全向后兼容。

## v3.4.0

### Pathfinder 1e 内置规则集与战斗管线

- 新增内置 **Pathfinder 1e** 规则集（`pf1e@1.0.0`），原生支持 d20 高者胜、同类加值不叠加（增强/护甲/盾牌/天生/偏斜/抗力/士气等）与无类型/闪避可叠加结算、六维属性与调整值、AC/接触 AC/措手不及 AC、三豁免、BAB/CMB/CMD、0–9 环每日法术位与 DC 自动推导、能量抗力、DR/SR 以及黑暗/昏暗视觉感官模型；内置 30 条动作/法术与 12 套 PC/怪物预设模板。
- 全新 **4 段式技能/法术执行管线**（选择动作 → 地图瞄准/范围预览 → 命中/豁免掷骰与加值明细 → 伤害/治疗/状态落地），支持**自动结算**与 **GM 审批模式**切换，并在战斗记录卡中支持 **GM 任意战报撤回**（精确回滚 HP、法术位、充能与状态变更）。
- 全面支持距离单位 **`ft` / `m` 实时切换**（按规则集默认单位自动适配：PF1e 默认英尺 `ft`，无限跑团默认米 `m`），涵盖标尺、移动预算、光环/视野与动作射程展示。

### FVTT 风格工作台、目录合集与快捷交互

- 重构侧边栏为 FVTT 风格「**当前战役**（支持 PC / NPC / 怪物 / 技能法术 / 标记分组及子文件夹管理）」与「**通用合集（Compendium）**」双视图，支持一键导入战役、直接放上地图与快捷授予选中角色。
- 升级角色卡为可拖拽、可缩放、可同时多开的**浮动小窗**，并在画布底部新增 **1–9 动作快捷栏**（支持键盘数字键一键触发施法/攻击与先攻追踪）。

### 四层解耦现代 6 页签角色卡与三态改卡权限

- 落地**四层解耦架构**（整体 UI 层 / 运行交互层 / 规则层 / 地图打包层）并由 `tests/ruleset-boundaries.test.js` 持续守卫：UI 与运行层 100% 规则无关，规则差异全部通过 `ruleset.ui` 声明式配置注入。
- 全新现代 **6 页签角色卡**（概览 / 技能与检定 / 动作与法术 / 物品与负重 / 职业与专长 / 状态），内建**动态 N 边形属性雷达图**（自动适配 PF1e 6 维、无限跑团 9 维及未来 CoC 7e 8 维）、可消耗物品（`usable` + `charges` + `useEffect`）、被动修正自动聚合与全中文状态管理。
- 新增**三态改卡权限**与 GM 审批工作流（GM 直改 / 备团直改 / 开团修改暂存并提交 GM 审批）。

### 跨端统一 JSON 交换契约、DNN Excel 导入与 CHM 离线解析

- 新建跨端统一 JSON 交换契约 `src/content/exchange-format.js`（`schemaVersion: 1`，支持 `actor-card` 单卡与 `compendium-pack` 分类合集包），附标准规则示例包（`packs/pf1e/`、`packs/infinite-horror/`）与 `文档/数据交换格式说明.md`；角色卡顶栏新增「导出 JSON / 导入 JSON」（遵循三态权限），通用合集顶部新增「导入合集 JSON 包 / 导出当前合集」。
- 新增 PF1e《【DNN】PF人物卡 v2.0.xlsx》一键 Excel 导入器（`src/rulesets/pf1e/importers/xlsx.js`），解析`人物`、`主状态`、`特性`、`物品`、`法术` 5 张核心工作表并自动将武器转为攻击动作、将 0–9 环法术写入法术位与法术动作。
- 新增纯离线 CLI 脚本 `scripts/import-pf1e-chm.mjs`，可解包本地中文 PF1e CHM 规则书并输出标准 `compendium-pack` 分类 JSON（`spells.json`、`feats.json`、`monsters.json`、`manifest.json`），零前端包体开销。

### 自动化发版与兼容性

- 升级 `.github/workflows/publish-desktop-release.yml` 支持 **`push: tags: ['v*']` 自动触发发版**（自动校验 Tag 指向 `main` 最新提交、查找并轮询同提交 `desktop-candidate.yml` 冻结产物、校验三件套并从 `CHANGELOG.md` 提取发版说明），同时保留 `workflow_dispatch` 手动回退通道。
- 保持 **World schema 4**、**`RULESET_API_VERSION = 1`**、**`infinite-horror@1.1.0`** 与内置兰州 `1.1.5` 地图完全向后兼容，旧存档零破坏无缝升级。

## v3.3.0

### 通用掷骰模拟器与规则感知结算

- 新增零外部依赖通用掷骰引擎 `src/dice/`（仿 FVTT 词法/AST 解析与求值），支持任意面数与组合（如 `d2`–`d100`、`5d5`、`2d10+1d6+3`）、括号与加减乘除，以及 `kh`/`kl`/`dh`/`dl`/`cs`/`x`（保留/丢弃、成功数统计、爆骰重骰与安全上限）修饰符；输出结构化 `RollResult` 与每颗骰子原始点数及状态标记。
- 在规则契约（保持 `RULESET_API_VERSION = 1` 向后兼容）中新增可选 `dice` 分区，提供四种结算模式：**无限成功数**（`infinite-horror` 默认 `d10 >= 7`，支持自定义阈值、10 重骰与 10 双成功）、**高者胜**（`high-roll`，供 D&D/PF 使用，自动标注 d20 自然 20/自然 1 与 DC/AC 判定）、**低者胜**（`low-roll`，供 CoC 使用，自动标注常规/困难/极难/大成功/大失败）与**纯掷骰**（`raw`）。
- 服务端新增权威 WebSocket `dice.roll` 通道（由 `node:crypto.randomInt` 生成随机数、WAL 持久化、按会话权限投影广播并拦截玩家伪造 `roll` 事件），支持公开掷骰与仅 GM 可见的暗骰隔离（玩家盲投回执脱敏）。
- 聊天栏 `type: 'roll'` 升级为可展开的富文本掷骰结果卡片，展示公式、暗骰与规则判定徽章、总值/成功数及每颗骰子明细；游戏内主工具栏与记录栏旁新增轻量可收起**快捷骰盘**（`d2`/`d4`/`d6`/`d8`/`d10`/`d12`/`d20`/`d100` 左键连点累加、右键/长按递减、一键清空、自定义公式与修正值、模式与目标值切换）。
- `mcp/src/runtime.mjs` 的 `roll_dice` 复用同一套 `src/dice/` 解析器与规则结算器（保持旧入参完全向后兼容，新增可选 `mode`/`target`/`threshold`/`explodeOnTen`/`extraSuccessOnTen`），并在桌面打包阶段内联至 `resources/mcp/src/runtime.mjs` 以保持独立零依赖加载。

### 内置兰州 1.1.5 地图与三件套交付

- 将北宋兰州城 1.1.5 以 `.rpgmap` 归档形态内置于安装包 `resources/bundled-maps/Lanzhou-1.1.5.rpgmap`（严禁混入 `resources/app/` 或散装地图源码），并纳入 `INSTALL-MANIFEST.json` 校验与 NSIS 卸载清理范围。
- 首次启动自动将内置地图 seed 至 `%LOCALAPPDATA%\RPGmap\UserData\packages\maps` 并在 `config/bundled-content.json` 登记指纹；老用户升级（如 3.2.0 → 3.3.0）若已安装同版本同指纹地图仅补记 `preexisting`，不改动 `UserData/packages` 字节；用户卸载无引用内置地图后，重启或覆盖升级不会回流，可在管理首页“地图”页签点击 **“重装内置地图（北宋兰州城 1.1.5）”** 一键恢复。
- Windows x64 Release 交付与 CI 流水线由四件套精简为三件套：`RPGmap-Setup-3.3.0.exe`、`SHA256SUMS.txt` 与 `README.md`（使用说明），发布汇总直接校验暂存目录内的内置地图归档并记录至冻结凭据。World schema 保持 `4`，无限规则保持 `infinite-horror@1.1.0`，建议升级前先“保存并退出”并备份完整的 `%LOCALAPPDATA%\RPGmap\UserData`。

### 底座瘦身与预算调整

- 移除 `1.1.0–1.1.4` 历史快照、一次性美术审阅脚本以及旧离线入口 `standalone.html` / `src/main.js`，统一参考地图基线至兰州 1.1.5。
- 调整 v3.3.0 及以上前端构建体积预算为 `initialJsGzip <= 15,000 B`、`totalJsGzip <= 600,000 B`、`totalCssGzip <= 40,000 B`（`3.1.0–3.2.x` 预算保持不变）。

## v3.2.0

### 世界与场景管理

- 管理首页新增世界删除入口（世界列表快捷删除与详情页删除按钮，需二次确认），同步清理对应世界目录与历史恢复点；删除当前运行中的世界时安全停服并重启回到管理首页。地图库在地图仍被引用时提示先删除对应世界再卸载。
- 游戏顶栏“场景与地点”菜单新增“删除当前场景”按钮（至少保留 1 个场景，需二次确认）；删除当前活动场景时自动切换至其他场景，跨地图包回退前校验目标地图包并重新加载 Runtime。

### 独立原生 MCP 子项目（`rpgmap-mcp`）

- 新增零第三方依赖独立模块 `mcp/`（`rpgmap-mcp`），嵌入本地服务端提供 `/mcp` Streamable HTTP 端点，同时提供 `mcp/src/stdio.mjs` Stdio CLI 桥接，并在桌面安装器中随包分发至 `resources/mcp/`。管理首页“设置 → AI MCP 接入”直接展示并可一键复制 HTTP 地址与 Stdio 启动命令。
- 开放 19 个原生跑团地图工具：4 个只读工具（`get_map_state`、`query_area_targets`、`preview_move_path`、`roll_dice`）、14 个权威写入工具（移动、范围攻击与清理、Buff 增改删、生命伤害/治疗、开战/推进回合/结束战斗、召唤与移除棋子、开关门、切换场景）以及原子批量组合工具 `execute_operations`。
- 完整对接无限规则（`infinite-horror@1.1.0`）的普通 HP 与 B/L/A 伤势槽、权威碰撞/地形/预算寻路、状态修正项校验以及实时 WebSocket 广播与 WAL 落盘。
- 支持环境变量控制：`RPGMAP_MCP_ENABLED=0` 一键关闭 `/mcp`、`RPGMAP_MCP_READONLY=1` 启用只读模式（仅开放 4 个只读工具且禁止写聊天栏）、`RPGMAP_MCP_SECRET` 配置密钥鉴权并阻止不受信任外部网页 Origin 的跨站调用。

### 安装与交付

- Windows x64 正式下载文件仍为四件套：`RPGmap-Setup-3.2.0.exe`、`Lanzhou-1.1.5.rpgmap`、`SHA256SUMS.txt` 和 `README.md`（使用说明）。World schema 保持 4，无限规则保持 1.1.0，配套兰州地图仍为 1.1.5；升级前先保存退出并备份完整的 `%LOCALAPPDATA%\RPGmap\UserData`。

## v3.1.0

### 全城与游戏桌面

- 统一使用纯 2D 战术地图，不再加载立体视图或模型。兰州 1.1.5 保留原有 103 个地物和 55 栋建筑的几何、入口与命中边界。新增城市封面、8 个区域的 32 种摆件与 144 处布置。
- 主持人可在 18 处地点间跳转或返回上一视角。行人和车马沿街移动，不是棋子，不参与碰撞和探索。街景动画和晴朗、薄雨、风沙只影响本机画面；场景光照仍由主持人控制。
- 更新世界管理、加入房间、角色和实例卡、指示物、状态、先攻、聊天与资料页。手机可在地图下方操作所选棋子。范围预览、地物局部破坏、恢复与撤销继续使用场景记录。
- 修复玩家普通聊天遭拒和重复发送问题。在线名单、玩家目录和战斗记录按接收者权限裁剪，避免向未授权的玩家透露其他人的默认角色或隐藏棋子信息。

### 安装与存档

- Windows x64 下载文件为 `RPGmap-Setup-3.1.0.exe`、`Lanzhou-1.1.5.rpgmap`、`SHA256SUMS.txt` 和 `README.md`。安装器不内置地图；首次安装后从“地图”导入独立地图包，再创建世界。
- 升级前保存退出，备份整个 `%LOCALAPPDATA%\RPGmap\UserData`。World schema 保持 4，无限规则保持 1.1.0。已有世界和场景不会自动换图；要使用新美术，请保留原地图包并在新场景选择 1.1.5。
- 需要回退时，退出程序，保留当前数据副本，用原版安装器和升级前的完整数据备份恢复。程序恢复副本不含存档，不提供自动回滚。请勿将新地图改名覆盖旧版本。
- 本机同版覆盖安装和多浏览器功能测试不能替代跨版本升级、干净 Windows、安装中断或真实 VPN 多机验证。历史多人延迟与长任务问题仍待专项复测。

## v3.0.0

- 使用 Electron/NSIS Windows x64 桌面启动器，管理 World、地图、规则、恢复点、端口与后台生命周期；运行环境随安装器提供，用户数据与程序分离。
- 整理整体、运行、规则、地图四层，抽取无 DOM 命令/查询/订阅端口，保留权威 World、Document、权限、WAL、幂等和断线恢复；生产入口断线不回退离线裁决。
- 兰州作为独立 .rpgmap 导入，安装器不含运行地图资源；地图严格校验并按 ID、版本、指纹注册。World 固定规则，Scene 固定地图，支持多地图与同地图多版本切换。
- 规则支持受信任的 .rpgrules，外部模块按内容指纹隔离；无限规则仍为 1.1.0。兰州仍为 1.1.0，World schema 仍为 4，地图归档格式为 1。
- 新增“恢复地图环境”和“清空当前场景”，先保存恢复点再提交；旧数据在副本导入与迁移，不修改原目录。
- 增量废墟、导航、视野及投影缓存减少重复工作；角色面板只读规范化，不在打开时写回存档。跨地图重载恢复同来源身份，正确隔离同 ID 不同版本与各 Scene 状态。
- 制图源统一于 maps/，公共资源索引位于 素材库/；仅导出实际依赖。删除重复历史说明、候选报告和一次性诊断产物，保留长期测试、夹具与构建校验。
- 正式 Release 只提供安装器、Lanzhou-1.1.0.rpgmap、SHA256SUMS.txt、README.md；地图和说明使用英文下载名及中文显示标签，避免 GitHub 过滤文件名。正式包从最终提交独立构建，不复用改名的 RC 包。

### 验证边界

构建流程保留自动回归、应用体积限制及本地 GM 后端确认／提交更新 p95 不超过 60 ms 的门槛。按用户决定，没有特殊说明时仅检查本机 GM 单人操作延迟；多人功能回归保留，联机延迟等真实测试发现问题后再处理。权限、碰撞、WAL、Fog 和数据完整性仍必须通过。正式分发文件须验证实际安装、升级、地图导入、场景切换与恢复，并核对源提交和文件哈希。

本地 Chrome 无窗口单 GM（100 Actor、500 Token）普通／暗场各完成 118 次移动和输入，确认 p95 为 29.6／9.9 ms，输入 p95 为 15.8／15.5 ms，重启恢复一致。这些数据来自命名调整前、相同运行逻辑的冻结载荷，不替代可见窗口的性能结果。

可见 Chrome 曾记录最长约 4.7 秒的长任务，同时角色卡被关闭、暗场输入夹具不完整；该次测试未通过，原因未确认。此前七浏览器运行也曾超过 100 ms 长任务门槛。浏览器长任务与多人后端延迟按用户决定暂缓，不标为性能通过；这些本机结果不代表真实 VPN 多机表现。

干净 Windows（无 Node/仓库/缓存）、真实 VPN 多机、真实 NSIS 中断/回滚、原生文件选择器选文件及原生恢复点失败注入未执行；本机自动测试或管理 API 导入不替代这些验证。首版没有在线自动更新、完整 DND/COC、完整制图编辑器或每玩家独立活动场景。此前候选失败不改写为通过；细节可从 Git 历史查看。

## v2.5.x

- v2.5.5：完善局部/完整破坏、废墟与恢复的差量更新和包内运行验证；保留权限、WAL、重连及重启行为。
- v2.5.4：实时视野改为连续轮廓与阴影，优化视野、探索、投影、灯光和渲染缓存，保持空间与权限边界。
- v2.5.3：遮挡空间索引、有界缓存、分片探索、Worker 几何复用和异步服务端探索。
- v2.5.2：修复探索并发、旧任务回写、Worker 生命周期和关闭 LOS 的照明边界。
- v2.5.1：大范围视觉及沿途探索移至后台计算，减少主线程阻塞。
- v2.5.0：权威路径驱动动画，过期探索取消与地图遮挡能力分离。

## v2.4.x

World、Status、Access 与 Document operation 统一到 schema 4。新增米制高度与四种移动方式、服务端路径/预算验证、有限高度 LOS 和光源、授权门交互、状态结算解释、Journal、不可变内容存储及升级恢复事务。后续维护收紧权限、空间、运行时和发布边界。

## v2.3.x

联机改为轻量 Document Backend：界面提交白名单 intent，服务器鉴权、WAL 落盘，再逐会话广播安全 Document 差量。Actor Sheet V3 统一 Play/Edit 和 LIMITED/OBSERVER 权限；优化 Fog、Token、状态、聊天与移动渲染。

## v2.2.x

Actor 明确为共享模板，NPC/召唤物 Token 为独立 Synthetic Actor 实例；生命、状态和资源按 tokenId 隔离。完善 AudienceProjection、紧凑实例摘要、规则生命展示、移动权限、WASD 与感知范围。

## v2.1.x

恢复 Token 直接拖动、分段路线、范围手柄和通用地物交互；增加移动终点预览、权威路径动画、战斗回合起点幻影、保持相对队形的原子群组移动，以及聊天与范围绑定修复。

## v2.0.0 与 v1.x

建立 World/Scene、规则、地图契约和通用 Feature 能力，提供兰州与最小参考地图。早期版本逐步完成米制地图、破坏/废墟、局域网启动、角色实例和交互界面；逐次提交与历史发布保持在 Git 历史中。
