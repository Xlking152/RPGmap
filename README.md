# RPGmap

RPGmap 是面向桌面跑团的自托管战术地图工具。主持人从 Windows x64 桌面启动器管理 World 和场景，玩家用浏览器加入。安装器自带运行环境，无需安装 Node.js。

“北宋兰州城” 1.1.5 以内置 `.rpgmap` 归档随 Windows 安装包提供（位于 `resources/bundled-maps/Lanzhou-1.1.5.rpgmap`，不混入 `resources/app/`）。首次启动时自动装入用户数据目录，开箱即可创建世界；无引用的地图可以卸载，重启或覆盖升级程序不会强制重装，可在管理首页“地图”页签点击“重装内置地图（北宋兰州城 1.1.5）”一键恢复。

## 安装与游玩

请从[正式发布页](https://github.com/Xlking152/RPGmap/releases)选择同一个版本的文件。v3.4.0 对应以下三份下载，实际可用版本以发布页为准：

- RPGmap-Setup-3.4.0.exe
- SHA256SUMS.txt
- README.md（使用说明）

1. 核对 `SHA256SUMS.txt`。已有存档时，先“保存并退出”并备份完整的 `%LOCALAPPDATA%\RPGmap\UserData`，再运行安装器。
2. 打开桌面 RPGmap，首次启动自动装载内置“北宋兰州城 1.1.5”地图（如需其他地图，可在“地图”中点“导入地图”）。
3. 在“世界”中点“新建世界”，选择规则和起始地图，创建后启动世界。已有世界可以单独创建使用新版地图的场景。
4. 把玩家地址和加入码发给玩家，在游戏顶栏打开“房间与玩家”，批准申请并分配角色。不要分享主持人入口或密钥。

游戏使用纯 2D 战术地图。兰州 1.1.5 提供 18 处地点跳转、街区布景和街景动画。主持人可以在“场景与地点”切换镜头，玩家用“找到我的棋子”定位角色。街景动画和本机天气不影响战斗、寻路或其他玩家的画面。世界升级不会替换旧场景的地图版本。

同一 World 固定规则版本，包含多个独立 Scene；GM 可带全体玩家切换。角色模板在 World 共享，Token、门、破坏、探索和场景设置分别保存。World schema 仍为 4。

用户数据默认保存在 %LOCALAPPDATA%\RPGmap\UserData，与程序目录分离。覆盖安装和卸载保留用户数据。旧版 map/ 通过桌面导入向导复制和校验，原目录不改动。

详细操作见[操作指南](文档/操作指南.md)，分层、包契约及构建见[开发与制图说明](文档/开发与制图说明.md)，版本摘要见[CHANGELOG](CHANGELOG.md)。

## 源码与资源

| 目录 | 职责 |
| --- | --- |
| desktop/、src/app/、src/ui/ | 桌面生命周期、管理首页、游戏界面 |
| src/runtime/ 及各专用核心 | 运行会话、移动、视野、破坏和渲染调度 |
| src/ruleset/、src/rulesets/ | 规则契约、版本注册与具体规则 |
| maps/ | 地图制作源与实际依赖资源 |
| 素材库/ | 公共制图素材和稳定资源索引 |
| src/contracts/、src/adapters/、deployment/local-server/ | 共享契约、环境适配、网络与存储 |
| mcp/ | 零依赖独立原生 MCP 子项目（19 个地图工具、`/mcp` HTTP 与 Stdio 桥接） |
| tests/、scripts/ | 回归测试、必要夹具和构建检查 |
| 文档/ | 当前用户和开发说明 |

生产入口为 src/hosted-main.js。地图和规则包不能反向依赖 UI，UI 不直接改写 World。

## 本地开发

构建基线为 Node.js 24.19.0、npm 11.17.0，依赖严格使用 package-lock.json。

~~~powershell
npm ci
npm test
npm run test:mcp
npm run dev
npm run build
npm run check:bundle
npm run package:desktop -- --skip-client-build
npm run export:maps -- --map-version 1.1.5
~~~

地图默认导出到 artifact/content-packages（默认 `npm run export:maps` 导出 `北宋兰州城-1.1.5.rpgmap` 并校对 1.1.5 内容指纹）。兰州 SVG 与 WebP 仅以 `.rpgmap` 归档形态交付（内置于安装包 `resources/bundled-maps/Lanzhou-1.1.5.rpgmap`，不混入 `resources/app/`）。桌面运行库单独统计，应用体积按仓库的预算脚本检查。完整构建、汇总和校验命令见开发说明。

性能默认使用本机 Chrome 的单主持人会话测量；多人功能、权限与持久化另做回归。历史多人延迟、浏览器长任务及未测环境见 CHANGELOG。安装器、截图、性能记录和测试房数据不提交到源码仓库。
