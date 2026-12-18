# RPGmap v3.2.0 开发与制图说明

应用、地图、规则和存档分别管理版本：应用 3.2.0；World 与 Operation schema 4；无限规则 infinite-horror@1.1.0；兰州 northern-song-lanzhou-1104@1.1.5；地图归档格式 1。正式版本须从最终源提交独立构建并验证，不改名复用候选安装器。

## 1. 四层与运行接口

| 主层 | 实现与职责 |
| --- | --- |
| 整体层 | desktop/ 生命周期；src/app/ 管理首页；src/ui/ 游戏界面；src/hosted-main.js 生产装配 |
| 运行层 | src/runtime/ 会话和地图装配；movement、spatial、vision、damage、render、world、documents 等专用核心与环境适配 |
| 规则层 | src/ruleset/ 契约与注册；src/rulesets/ 具体规则；外部受信任 .rpgrules |
| 地图层 | maps/ 制作项目；src/map-package/ 契约；外部只读 .rpgmap |

src/contracts/、src/adapters/ 和 deployment/local-server/ 支撑共享契约、网络、存储与环境适配，不增加第五个业务层。源码按职责拆分，发布可合并；不以文件越少为目标。

纯会话 src/runtime/core/session-base.js 不依赖 DOM，以显式注入的权威端口提供命令、只读查询、变更订阅和销毁。共享浏览器装配在 map-runtime-base.js，生产装配在 hosted-map-runtime.js。旧路径可转发，不能维护第二份 World 或物理地图。

生产 index.html 只启动服务器管理与运行环境；服务不可用时明确报错，不回退离线裁决。standalone.html、src/main.js 和离线适配继续承担旧兼容回归，不进入桌面生产载荷。新增 UI 通过权威 Document 命令修改数据，不直接改 World。

规则实例由 World 注入；Core 只消费通用能力和规则提供的派生、呈现、操作，不读取无限私有生命或感知字段。地图和规则不依赖 UI。

## 2. 权威数据、权限和空间

World 共享 Actor、规则、聊天和资料，包含多个 Scene；每个 Scene 固定地图 ID 与版本，保存独立 Token、featureStates、sceneEvents、Fog、标记和设置。服务端和浏览器加载相同版本、相同内容指纹的地图。缺失地图明确失败，不用兰州默认尺寸或仅边界地图代替真实碰撞。

同地图多 Scene 也必须隔离缓存身份；跨地图或同 ID 不同版本切换先取消旧输入、预览与 Worker，再重建 Runtime。首版所有玩家共用一个活动 Scene，不自动搬运 Token。

World schema 4 是唯一持久化权威。普通操作为 operation schema 4 的 Document batch，客户端只提交注册的 intent，不接受任意 JSON path。服务器重新校验权限、引用、地图碰撞及 precondition，WAL 持久化完成才 ACK，再按会话发送 Audience-safe create/update/delete/move/append。完整快照只用于初始化、恢复导入、无法续传、权限身份变化或跨地图重载。

保持 operationId 幂等、revision 连续、断线续传和错误边界；未知或损坏载荷必须失败。渲染失效信息是派生提示，不能成为另一份权威状态。受保护实体不能通过聊天、战斗、图片引用或查询旁路泄漏。

新增交互沿用同一运行层提交流程：一次移动提交完整路径和终点，服务端逐段裁决并持久化，客户端根据确认路径播放动画；动画帧不写 World。角色卡通过注册 intent 提交实际变更字段，同一次操作可组成一个 Document batch。只重算依赖这些变更的数据；经过验证且未变化的只读对象可复用，权限、地图、规则或身份变化时失效。UI、地图和规则无需各自维护同步协议。

Actor 是模板，Token 是场景实例。Linked Token 使用共享 Actor；怪物、NPC、召唤物强制 Unlinked，生命、资源、形态与效果写入自身 actorDelta。实例运行操作缺少 tokenId 必须报错。Actor OWNER 不自动获得非 PC 实例控制权；战斗按当前 tokenId 锁定普通玩家。

空间水平坐标由地图定义并通过 metersPerUnit 换算；高度、距离、速度和范围统一米。障碍判定为 Token 高度严格大于顶部才越过，等高仍受阻。navigation 与 vision 可有不同轮廓与高度；开门不能清除重叠的独立墙体。服务端逐段检查单人和群组路线、能力及回合预算，任一成员失败不提交整组。

Fog 按 Scene/队伍保存历史，每个会话仅一个实时视野来源；移动确认后才保存沿途探索。权限投影和视野来源不写回 canonical World。迷雾不承诺隐藏已经下载的地图底图。

## 3. 地图与素材契约

地图包是 ZIP 格式的 .rpgmap，单包对应一个只读模板，可创建多个 Scene：

~~~text
manifest.json
map.json
map.svg
assets/
preview.webp    可选
README.md       可选
~~~

manifest 记录身份、版本、兼容信息、文件清单及校验。map.json 保存稳定 featureId、几何、能力、导航、视线、高度、默认门状态、宿主和废墟绑定；map.svg 按同一地物 ID 绑定画面。不包含 Actor、Token、探索、战斗和进度，不执行制图脚本。

地物的 capabilities.destructible、navigation.blocks / blockingPolygon / blockingHeightMeters、vision.occluder 及对应轮廓、高度应显式声明；实际嵌套结构以 src/map-package/contract.js 与 maps/minimal/package.js 为准。门洞必须贯穿宿主阻挡几何。外观、碰撞、视线轮廓可以不同，不能仅凭一张扁平 PNG 自动补出破坏后的地面。

默认声明在地图包，临时门状态和 GM 覆盖在 Scene featureStates，破坏/恢复/撤销在 sceneEvents，Token/探索在 Scene。剩余几何、导航和当前视野为可重建缓存。废墟和原物体沿用同一个地物 ID，不创建第二游戏实体。

SVG 中地物使用稳定 data-feature-id，图层使用 data-layer；运行时状态钩子包括 data-feature-state、data-feature-damaged 和 data-interaction-open。地图自己的中文分类在 featureTaxonomy 中提供，Core 对未知分类显示原 ID，不按兰州类别分支处理。

常用逻辑层为 base、terrain、liquid、structure、special、destructible、labels，可通过 layerPlan.sourceLayers 映射真实 SVG 层。兰州历史 terrain 子层可嵌套于 base，不要求扁平重排画面。

SVG 必须静态，使用标准 SVG namespace 和必要的 xlink/xml 前缀。脚本、动画、外部资源、非标准 namespace 和带转义的 CSS 会被拒绝；从绘图工具导出普通 SVG，资源引用仅指向包内。导入检查路径、哈希、兼容性、重复 ID、几何、门宿主和废墟绑定，再暂存、原子安装与注册。

地图注册按 ID+版本+指纹管理：同版本同内容复用，同版本不同内容拒绝，多版本并存。Scene 固定版本，安装新版不自动迁移。卸载检查 World、Scene 和恢复点引用，不自动删存档。制作内容改变必须升地图版本；不要把游玩状态导出为新默认。

maps/lanzhou/ 是唯一兰州制作源，导出使用固定 runtime.json、runtime.svg 和 assets.js；maps/minimal/ 为解耦、多地图及包导入的长期夹具。公共素材索引为 素材库/资源索引.json，记录稳定 ID、尺寸、SHA-256、用途、来源和废墟对应；只将实际依赖复制进地图，不打包素材全集。

新地图从最小项目参考制作，使用 buildMapArchive({data,svg,assets,metadata}) 导出，inspectMapArchive 校验。包内 Feature 只声明内容与能力，不复制 Movement、Damage、Navigation 或 Interaction 系统。地图行为由共用 Runtime 执行。

## 4. 规则包、恢复与更新

规则 .rpgrules 由清单、契约兼容要求、规则入口、必要资源及迁移声明组成。首版仅支持信任作者的本项目契约代码，不提供第三方沙箱或 FVTT 插件兼容。

无限规则 infinite-horror@1.1.0 随应用维护，拒绝同 ID/版本的外部覆盖。新增内容用新版本，World 固定引用，不自动迁移。外部 entry.mjs 可引用包内 modules/*.mjs，服务端按内容指纹隔离整个模块图；卸载检查 World 与恢复点引用，卸载后保留同版本指纹冲突保护。

地图“恢复环境”和“清空场景”分别使用 scene.environment.reset 与 scene.clear；正式 UI 不使用旧 scene.reset。先成功建立恢复点再权威提交，备份失败不执行。恢复环境保留实例、标记、模板、战斗和设置，重置门/破坏/覆盖/探索；清空还移除场景内容和关联战斗并恢复设置。二者保留 Scene 身份、地图版本及其他 World 数据；重置后取消旧任务并重建空间缓存，冲突 Token 由 GM 调整。

用户数据在 %LOCALAPPDATA%\RPGmap\UserData，程序目录仅保存安装清单列出的程序文件。旧 map/ 导入只允许桌面受限接口选择目录，复制原 World、WAL、权限、上传和备份，在副本迁移校验后登记；不修改原目录。网页没有任意磁盘路径权限。

需要格式迁移时先完整恢复点，在副本迁移与校验后切换；恢复使用可恢复多文件事务。安装更新只按 PROGRAM-FILES.txt 清理旧程序，并保留旧程序恢复副本，不删用户数据。首版下载安装器覆盖更新，没有在线自动下载或 NSIS 自动回滚。

## 5. 构建与正式交付

固定构建基线 Node.js 24.19.0/npm 11.17.0；Electron、electron-builder、Vite 等精确版本由 lockfile 锁定。安装版用户无需这些开发工具。

~~~powershell
npm ci
npm test
npm run test:mcp
npm run build
npm run check:bundle
npm run package:desktop -- --skip-client-build
npm run check:desktop -- --installed=artifact/desktop/win-unpacked
npm run export:maps -- --map-version 1.1.5
powershell -NoProfile -File scripts/desktop-installer-smoke.ps1 -Installer artifact/desktop/RPGmap-Setup-3.2.0.exe -Map artifact/content-packages/北宋兰州城-1.1.5.rpgmap
~~~

地图和规则默认输出 artifact/content-packages；导出夹具时额外传 --fixtures，最小地图和规则放 fixtures/，不进入正式 Release。地图不内嵌到安装器。省略 --map-version 仍导出 3.0.0 配套的兰州 1.1.0，不能代替 3.2.0 配套的 1.1.5。安装检查只在隔离的 Windows x64 环境执行，不对已有用户安装进行测试。

正式交付使用以下入口，源提交必须是完成测试与审查的干净提交：

~~~powershell
$commit = git rev-parse HEAD
node scripts/desktop-release.mjs assemble --version=3.2.0 --commit=$commit --installer=artifact/desktop/RPGmap-Setup-3.2.0.exe --map=artifact/content-packages/北宋兰州城-1.1.5.rpgmap --instructions=文档/操作指南.md --receipt=artifact/desktop-build-receipt.json --stage=artifact/desktop-stage --output=artifact/frozen/delivery --frozen-receipt=artifact/frozen/evidence/desktop-release-receipt.json
node scripts/desktop-release.mjs verify --directory=artifact/frozen/delivery --receipt=artifact/frozen/evidence/desktop-release-receipt.json --stage=artifact/desktop-stage --version=3.2.0 --commit=$commit
~~~

最终目录恰好包含 RPGmap-Setup-3.2.0.exe、Lanzhou-1.1.5.rpgmap、SHA256SUMS.txt、README.md。英文下载名避免 GitHub 过滤中文文件名，地图和说明保留中文显示标签；地图制作导出的中文文件名可保留，正式汇总工具统一命名并生成匹配的 SHA 清单。构建记录和冻结凭据放 artifact/，测试附件和报告不随 Release 分发。INSTALL-MANIFEST.json 记录源提交、dirty 状态、工具版本及载荷校验，PROGRAM-FILES.txt 约束清理范围。先验证实际构建文件并冻结，再发布同一字节；发布阶段不能重新构建。

3.1.0 及以上构建预算：首屏 JS gzip 仍不超过 11,726 B；总 JS gzip 不超过 355,000 B，总 CSS gzip 不超过 18,500 B。统计口径不变，Electron 运行库单独统计。第 6 节保留旧预算及当时的超标记录。

测试保留核心权限、碰撞、Actor/Token、多地图版本、导入安全、恢复、WAL、幂等和升级回归。按用户决定，没有特殊说明时只测本机 GM 单人操作延迟；CI 使用实际桌面运行包执行本地 GM 的 60 ms 后端门槛，多人功能仍在回归套件中验证。`benchmark:lan` 默认一个 GM、零玩家，显式传 `--multiplayer` 才运行原六玩家计时；`benchmark:browser` 默认本地 Chrome、一个 GM 会话，环境变量仍支持明确要求的多人测试。大范围多人基准及原严格断言保留，暂缓不标作通过。GM 另用实际安装器验证拖动与存档恢复。后端确认、提交更新与真实浏览器输入和帧率是不同指标，本机回环不能称为 VPN 多机。长任务失败和未测环境的当前说明见 CHANGELOG。

暂缓时的性能定位记录：源提交 d222406c36ccb3906ec28e120620d94089e1d122，本机原五轮加一轮预热、100 Actor／500 Token／六名玩家夹具，单视野源确认／最终广播 p95 为 9.431／14.171 ms，六来源并发为 85.364／86.719 ms，后者未通过 60 ms 目标。保留路径整次提交、动画本地播放、权威持久化后确认与按会话裁剪；后续先分析后台 Fog 分配及重复投影，不让 UI、地图或规则各自增加同步协议。

增量失效从权威 Document changes 与提交前后数据推导受影响对象和区域，聊天及名称变化不触发空间更新；未知变化完整重建。视野按真实影响区域计算，不能仅局部重画门周围。缓存键包含 World、Scene、地图 ID、版本、内容及相关计算版本，销毁时释放 Worker、监听器和资源。

过程日志、旧候选目录、性能 trace 和一次性诊断数据不属于源码。长期回归测试、夹具、性能门槛和构建校验工具必须保留。清理目录链接或基线工作树前先核对路径和 Git 登记，不递归跟随目录链接删除目标。

## 6. UI 与地图美术早期检查记录（历史）

本节只记录 `codex/ui-ux-refresh` 基于 3.0.0 的开发检查点，不代表 3.1.0 验收结果。当前构建与实房检查请看第 5、7 节。早期检查点新增统一工作区、管理页、对象检查、游玩角色卡和视野面板；侧栏切换保持唯一活动面板，聊天未读状态跟随实际激活，快捷状态沿用原作用域并原子提交，避免 Token 已有状态被重复添加到共享 Actor。

兰州美术样板新增树冠、土石地表、石板路和院落纹理，生成提示词与来源说明保留在 `maps/lanzhou/assets/`。地图 ID、55 栋建筑及全部地物的位置、入口、碰撞、导航和 LOS 不变。1.1.1 样板冻结，第二轮显式导出 1.1.2；默认正式导出仍使用原 1.1.0 内容。样板不能覆盖旧安装或自动迁移用户 Scene。详见 [兰州制作说明](../maps/lanzhou/README.md)。

开发检查分为不连接游戏服务器的内存预览和独立真实房间，不能把前者当作 LAN 验收：

~~~powershell
npm run dev
# UI 内存预览：/scripts/ui-refresh-preview.html
node scripts/export-map-packages.mjs --out output/art-map-slice-v2 --map-version 1.1.2
npm run build -- --outDir output/ui-art-session-1.1.2/app
node scripts/ui-local-session.mjs --art-version 1.1.2
# 保持上一个服务运行，在另一个终端执行：
node scripts/ui-local-session-smoke.mjs --art-version 1.1.2
node scripts/ui-art-session-review.mjs --art-version 1.1.2
~~~

真实房间只使用对应 `output/` 下的独立数据与动态端口。`session.json`、凭据、World、截图、日志和浏览器配置不提交。开发 Vite 忽略仓库根生成目录的文件监听，以免 Windows 目录句柄阻止地图原子安装；不改变生产安装校验，也不忽略 `src/`、`maps/`、`scripts/` 的热更新。

本轮验证：2,040 项自动化测试、709 个 JavaScript/MJS/CJS 文件语法检查及构建通过；本地 Chrome 的桌面及 390px UI 检查通过；真实 GM 房间的地图资源、角色卡、状态停启、LOS 像素、移动端和建筑破坏/恢复共 8 个场景通过，控制台与资源请求错误为 0。此处是本机 GM 验收，不代表玩家 Audience、多机 VPN 或正式安装器已重新验收。当前机器 Node 24.14.1 低于正式工具链要求，不能据此发布。

当时未关闭的事项：

- 当前构建 initial JS gzip 为 8,572 B（上限 11,726 B）；总 JS 为 340,848 B（上限 328,432 B），CSS 为 18,059 B（上限 7,429 B），严格预算仍失败。后续修改以实际测量为准，不能放宽门槛、转移 CSS 统计或称为 CI 全绿。
- 地图仍采用原建筑密度和街巷布局，材质升级不等于标准概念图的高密度街区。地物详情等旧界面仍需继续统一，尚未完成全部界面的最终美术验收。
- Fog 保留原权威遮罩和探索网格，只调整显示配色及操作面板。内缘柔化实验因视觉收益有限、连续移动额外开销约 2.54 ms/帧而撤回，没有宣称边缘柔化已交付。
- 旧 `syntheticActor` 状态兼容写入仍走 `world.commit`，接着进行 Token 局部 Document 更新时可能读取过时缓存。已观察到 World 中 Effect 保留而 Token 读取缓存丢失，未发现持久数据丢失。后续应保留目标校验并优先走 canonical operation，不扩大到 Core 重写；本轮未修改此旧兼容路径。

该次检查点仅上传开发分支，未合并 `main`、未创建 Tag、安装器或 Release。

## 7. 二维全城与实房检查

3.1.0 统一使用 Leaflet 和原有的 SVG 地物。生产与独立客户端都不加载立体渲染器，开发服务使用相同的地图入口。高度、遮挡、门、探索和伤害继续由原有米制空间规则和场景数据决定，不能通过移除渲染层改变结算。

兰州 1.1.5 使用全城二维美术，保留 103 个地物。街区细节和街景动画不产生新地物。新导出不含模型。新建世界或场景时显式选择该版本；已安装的 1.2.0 测试包仍按原始指纹校验，保留原地图引用；客户端只使用它原有的 SVG 与二维资源，不替换地图或重写存档。

### 7.1 隔离房间

在工程目录执行以下命令，使用环境中的 Node 24.19.0、本地 Chrome 和 Playwright Core。若 Playwright Core 不在工程中，设置 `RPGMAP_PLAYWRIGHT_CORE` 指向其本地安装目录。

~~~powershell
node scripts/export-map-packages.mjs --out output/city-2d-package-115 --map-version 1.1.5
npm run build -- --outDir output/city-check-city115/app
node scripts/ui-local-session.mjs --city check --run city115 --art-version 1.1.5
# 在另一终端执行：
node scripts/northgate-room-review.mjs city-check --run city115 --art-version 1.1.5 --review-suite
~~~

自动化只能操作指定的隔离 World。交给用户试玩时，另用 `output/city-play-city115/app` 和 `--city play --run city115 --art-version 1.1.5`。两个目录分别保存测试与试玩数据，不要混用。不要分发主持人入口、密钥、会话文件、存档或验收截图。

### 7.2 验证边界

检查桌面和 390px 下的身份申请、审批、角色控制、棋子定位、视野、重连，以及控制台和资源请求。运行 `npm run check:bundle -- --dist output/city-check-city115/app` 检查构建预算。浏览器接收的压缩字节仅用于评价实际网络流量，不能替代完整构建的 JS/CSS 体积门槛。

### 7.3 全城美术与历史对照

1.1.3 为西市对照版，1.1.4 为纯二维全城试玩版，1.1.5 在全城版上增加街区细节和地图预览。三版保持相同的地物、命中几何、道路和初始镜头，不批量替换现有 World 引用。地图包内的美术资源通过包内相对路径引用。

- `maps/lanzhou/quarter-art.js` 为 8 个区域的 144 处细节复用 32 张二维素材。预览图使用 `maps/lanzhou/art/cover-115.webp`，包内为 `preview.webp`。

- `maps/lanzhou/city-art.js` 使用 72 张透明 WebP，分别为地面 8、官署及神祠 8、军营及工坊 10、马厩及仓廪 8、民居 12、城防 6、山石植被 10、农田河岸 6、渡口 4。跟随地物受损的物件放在对应地物组内。近景小件共用接触阴影，避免各自创建模糊滤镜表面。
- `city-life.js` 复用西市版 8 套人物、车马帧，21 条路线共 64 人、8 车。可选的 `lane` 表示路线中心两侧偏移（0 至 3 地图单位），`stops` 是最多 8 个不重复的路线点下标。街景在客户端本地运行，不产生棋子、权限、碰撞、探索、存档或网络操作。远景降频，拖动、缩放或页面隐藏时暂停。门、断桥和弹坑读取当前场景的权威数据。
- `viewpoints.js` 定义地图坐标取景框。可选 `viewpoints` 数组包含 1 至 32 个 `{id,name,bounds:[left,top,right,bottom]}`。ID 唯一，边界不得越出地图。只有已连接的主持人可用，返回历史只保留一次，跨场景及身份切换时丢弃。

用独立且未使用过的运行名执行下列示例。对照版使用 `1.1.3`、`city-2d-package-113` 和 `baseline`，全城版使用 `1.1.4`、`city-2d-package-114` 和 `candidate`，不要混用目录。

~~~powershell
node scripts/export-map-packages.mjs --out output/city-2d-package-114 --map-version 1.1.4
npm run build -- --outDir output/city-check-candidate/app
node scripts/ui-local-session.mjs --city check --run candidate --art-version 1.1.4
# 在另一终端执行。--atlas 会移动测试棋子、破坏并恢复测试地物，仅供隔离房间。
node scripts/northgate-room-review.mjs city-check --run candidate --art-version 1.1.4 --atlas
# 两版都已通过验收后，从截图及镜头元数据生成本地对照页。
node scripts/city-compare.mjs baseline candidate
~~~

对照页在 `output/city-art/index.html`，需保留两个检查房对应的 `output/playwright/city-check-*/atlas` 截图目录。页面只引用本地相对路径。试玩须另建 `city-play-<运行名>/app`，分别使用 `--city play` 和 `city-play`，禁止把测试数据目录交给玩家。
