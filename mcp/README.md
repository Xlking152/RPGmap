# rpgmap-mcp — RPGmap 独立 MCP 子项目

`mcp/` 是 RPGmap 的独立、零第三方依赖 **MCP (Model Context Protocol)** 模块包，集中存放所有供 AI 操控跑团地图的工具定义、Streamable HTTP 路由鉴权、Stdio 桥接脚本以及独立单元测试，方便统一维护、升级或整体删减。

## 目录结构

```text
mcp/
├── package.json              # 独立包清单（零依赖，内置 bin 与 test 脚本）
├── index.mjs                 # 统一导出入口
├── README.md                 # 使用与维护说明
├── src/
│   ├── runtime.mjs           # JSON-RPC 2.0 服务端与 17 个地图操控工具
│   ├── http-handler.mjs      # Streamable HTTP (/mcp) 路由与鉴权中间件
│   └── stdio.mjs             # Stdio CLI 桥接器（适配 Claude / Cursor / Codex 等）
└── tests/
    └── mcp-server.test.mjs   # 零依赖独立单元测试
```

## 可用工具列表（共 17 个）

| 工具名 | 说明 |
| --- | --- |
| `get_map_state` | 读取世界、活动场景、角色目录、棋子坐标/HP/Buff、当前战斗先攻与轮次、可交互门列表、范围覆盖层与状态定义目录 |
| `move_token` | 移动指定棋子（`walk` / `jump` / `fly` / `teleport` / `forced`、`waypoints` 多段路径及 `reposition` 重定位） |
| `query_area_targets` | 只读范围预演：按 `circle` / `sector` / `rect` 计算命中棋子与距离 |
| `cast_area_attack` | 释放范围攻击：绘制可视化范围覆盖层、判定命中、可选同步伤害/附加状态/地形破坏与战报 |
| `clear_area_attacks` | 移除指定范围覆盖层或清空当前场景全部范围标记 |
| `add_buff` | 添加或叠加 Buff/Debuff（不存在的自定义状态会自动创建定义并生效） |
| `update_buff` | 更新已存在状态的层数、启用状态或剩余轮数备注 |
| `remove_buff` | 移除指定棋子或角色上的 Buff/Debuff |
| `apply_hp_change` | 对一个或多个棋子造成伤害（`damage`）或治疗（`heal`） |
| `start_combat` | 开启战斗并按先攻（`initiative`）排序生成行动条 |
| `next_turn` | 推进至下一位行动者（末尾自动进入下一轮并结算状态持续时间） |
| `end_combat` | 结束当前战斗并清空先攻条 |
| `spawn_token` | 在指定坐标召唤/放置新棋子（可复用已有角色或自动创建召唤物/怪物/NPC 模板） |
| `remove_token` | 从当前场景移除指定棋子 |
| `use_door` | 打开或关闭指定门/闸门（`open` / `close`） |
| `switch_scene` | 切换当前世界的活动场景 |
| `execute_operations` | 原子批量组合执行多个写入工具，任一步失败则整批不提交 |

## 安装与接入方式

### 1. Streamable HTTP 直连（推荐）

启动 RPGmap 后，原生 MCP 端点默认运行在：

```text
http://127.0.0.1:30000/mcp
```

（若修改了端口，可在管理首页 **设置 → AI MCP 接入** 一键复制当前地址。）

### 2. Stdio 桥接（Claude Desktop / Cursor / Codex / 本地 Agent）

- 在 RPGmap 源码仓中运行：`npm run mcp`
- 或在 `mcp/` 目录中独立运行：`node src/stdio.mjs --url http://127.0.0.1:30000/mcp`
- 桌面安装包安装后，完整 `mcp/` 目录同样位于安装目录的 `resources/mcp/`，配置方式完全一致：

```json
{
  "mcpServers": {
    "rpgmap": {
      "command": "node",
      "args": [
        "mcp/src/stdio.mjs",
        "--url",
        "http://127.0.0.1:30000/mcp"
      ]
    }
  }
}
```

## 维护、测试与删减

- **运行独立测试**：`cd mcp && npm test`（或在仓库根目录运行 `npm run test:mcp`）。
- **增减 AI 工具**：只需编辑 `mcp/src/runtime.mjs` 中的 `MCP_TOOLS` 与 `compileSingleAction`，无需修改主程序其他文件。
- **临时关闭 MCP**：启动服务时设置环境变量 `RPGMAP_MCP_ENABLED=0` 即可一键关闭 `/mcp` 端点。
- **鉴权密钥**：默认允许本机回环连接；如需密钥校验，可设置 `RPGMAP_MCP_SECRET=你的密钥`（及可选 `RPGMAP_MCP_ALLOW_LOOPBACK=0`），客户端通过 `Authorization: Bearer <密钥>` 或 `--secret <密钥>` 传入。
