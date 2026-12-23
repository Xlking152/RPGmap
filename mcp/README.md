# rpgmap-mcp — RPGmap 独立 MCP 子项目

`mcp/` 是 RPGmap 的独立、零第三方依赖 **MCP (Model Context Protocol)** 模块包，集中存放所有供 AI 操控跑团地图的工具定义、Streamable HTTP 路由鉴权、Stdio 桥接脚本以及独立单元测试，方便统一维护、升级或整体删减。

## 目录结构

```text
mcp/
├── package.json              # 独立包清单（零依赖，内置 bin 与 test 脚本）
├── index.mjs                 # 统一导出入口
├── README.md                 # 使用与维护说明
├── src/
│   ├── runtime.mjs           # JSON-RPC 2.0 服务端与地图操控和查询工具
│   ├── http-handler.mjs      # Streamable HTTP (/mcp) 路由、Origin 校验与鉴权中间件
│   └── stdio.mjs             # Stdio CLI 桥接器（适配 Claude / Cursor / Codex 等）
└── tests/
    └── mcp-server.test.mjs   # 独立单元测试与真实规则集/服务端集成测试
```

## 场景与操作回执

- 先用 `get_map_state` 读取 `worldId`、`activeSceneId` 和 `sceneId`。主持人可以传 `sceneId` 查看其他地图，这不会改变活动场景。另一个场景的查询结果不会套用当前战斗的先攻表。
- `execute_operations` 可传 `sceneId` 指明批次开始时预期的活动场景。批内的 `switch_scene` 只会影响后续步骤，任何一步失败都会取消整批变更。范围攻击、状态和回合操作必须在活动场景执行。`play_audio` 与 `push_handout` 也可传预期的活动场景，以免切图后误发。
- 提交世界操作后，保存回执中的 `operationId` 和 `revision` 以便核对。撤销范围战报使用 `resolutionId`。如果调用超时，先检查最新状态，重复调用会产生新的操作。
- 发生 `scene_not_active` 或 `world_changed` 时，重新读取当前地图并复核目标。遇到 `invalid_scene_id` 或 `scene_not_found` 时，请从场景列表选取有效 ID。`mcp_readonly` 表示当前连接无法提交写入。

## 角色、规则集与批量操作

- 用 `get_actor_sheet`、`grant_compendium_item`、`spend_resource` 操作角色时，可用原有的 `actorId` 指定角色，也可传 `tokenId` 指定棋子，跨场景另传 `sceneId`。同时提供两个 ID 时，棋子必须属于指定角色。
- 对独立怪物、NPC 和召唤物，请用 `tokenId`。例如给一只怪物发放药剂时调用 `grant_compendium_item`，参数为 `{"tokenId":"wolf-1","customItem":{"id":"potion","name":"药剂","quantity":2}}`。随后用 `spend_resource` 传 `{"tokenId":"wolf-1","itemId":"potion"}` 使用一瓶。查看模板本身可单独用 `actorId`。
- 只读检索可指定其他规则集，直接发放仅限当前世界的规则集。无限规则的资源使用 `resourceId` 或 `itemId`，不使用 PF1e 法术位。升级工具要求规则集支持成长。
- `execute_operations` 仅接受 `tools/list` 中 `calls.items.properties.tool.enum` 列出的工具。音频、推送讲义、地图提示必须独立调用。图鉴遭遇、施法预览和纯查询也应独立调用。

## 常用工具（完整契约以 tools/list 为准）

- `manage_party` 的 `list` 可查玩家、场景和组别。用 `assign` 建组并分配玩家，随行棋子需填写来源场景、目标场景和棋子列表。用 `return` 送回原场景，`disband` 回到共享视角。发旁白时 `channel` 可设为 public、scene 或 party，指定分队时填写 `groupId`。

- `cast_spell` 使用当前场景棋子已学的 PF1e 法术。传入 `casterTokenId`、`spellId` 和单体 `targetIds` 或模板 `targetPoint`。先用 `action: "preview"` 查目标、资源、错误和待裁定内容。默认执行一次结算，自动扣费，请勿重复调用 `spend_resource`。保留返回的 `resolutionId`，需要撤销时传入它与 `action: "undo"`，默认退还资源。
- 多职业卡先用 `get_actor_sheet` 读取 `castingSources`，用 `castingSourceId` 指定职业，准备型还可用 `preparedSlotId` 选定准备位。旧卡出现 `castingMigrationRequired` 时须先由 GM 核对分配。已学动作可用 `cast_spell` 的 `learn` 登记到职业，`prepare` 每次准备一份，`unprepare` 取消一个未使用的准备位。专属位准备时传 `poolId`。确认结算前先预览环位、施法等级和 DC。

- `manage_trigger` 仅在 GM 写模式开放，限当前活动场景。用 `action: "list"` 查询，用 `"get"` 和 `triggerId` 读取单个定义。用 `"upsert"` 传入 `trigger` 创建或替换定义，`"reset"` 和 `"delete"` 按 `triggerId` 重置触发记录或删除定义。查询独立调用，写入可加入 `execute_operations`。触发记录 `fired` 由服务器管理。

  ```json
  { "action": "upsert", "trigger": { "id": "gate-chime", "name": "入口钟声", "mode": "once", "rect": { "x1": 12, "y1": 10, "x2": 18, "y2": 13 }, "effects": [{ "type": "sound", "cue": "chime" }] } }
  ```

- `set_party_movement_locked` 接受布尔值 `locked`，控制当前场景的玩家移动。
- `get_map_state` 返回 `partyMovementLocked` 和可撤销路线的 `undoMove`。仅对本 MCP 身份最近一次仍有效的独立路线移动调用 `undo_move`，传入其中的 `sceneId`、`tokenId` 和 `moveId`。切换场景、重启或后续变更可能令凭据失效。
- `group_check` 对 1 至 32 个 `tokenIds` 执行 `formula` 公共骰式或 `check` 角色卡检定，支持可选难度 `dc`，并将结果写入战报。
- `rest_actor` 的 `kind` 可选 `short` 或 `long`（默认）。恢复内容取决于当前规则包。
- `spend_resource` 使用 `itemId` 和布尔值 `unlimited` 设置物品免耗。设置时不能提供 `delta`。
- `spend_resource` 配合 `actorId` 和 `itemId` 可以传 `use: true` 使用一件物品，或传 `equipped` 装备、卸下。每次只提交一种操作。已核准的治疗药水、魔杖会对持有者结算治疗。

| 工具名 | 只读 | 说明 |
| --- | --- | --- |
| `get_map_state` | 是 | 读取世界、活动场景、角色目录、棋子坐标/HP/伤势槽/Buff、当前战斗先攻与轮次、可交互门列表、范围覆盖层与状态定义目录 |
| `get_actor_sheet` | 是 | 读取角色或指定棋子的生命、豁免、技能、已学动作、法术、资源、背包及状态 |
| `search_compendium` | 是 | 按关键词或分类检索合集。职业与变体可用 classes、archetypes 或 classes_archetypes，怪物可按 CR、生物类型和伙伴类别筛选 |
| `get_compendium_item` | 是 | 按 itemId 和可选的 packId 读取条目详情 |
| `preview_level_up` | 是 | 预览目标职业升级的数值差异与待选项目 |
| `list_audio_playlists` | 是 | 列出可用环境音及音频包曲目 |
| `query_area_targets` | 是 | 只读范围预演：按 `circle` / `sector` / `rect` 计算命中棋子与距离 |
| `preview_move_path` | 是 | 只读移动路径预演：复用服务端真实碰撞、阻挡、地形代价与行动预算校验，返回是否可达、路径点、移动距离与受阻原因 |
| `roll_dice` | 是* | 掷骰检定：支持 `1d20+5`、`2d6-1`、`d100` 及多组表达式，返回每颗骰子明细与总和；可选 `postToChat: true` 写入聊天栏（*只读模式下禁止写入聊天栏） |
| `move_token` | 否 | 移动指定棋子（`walk` / `jump` / `fly` / `teleport` / `forced`、`waypoints` 多段路径及 `reposition` 重定位） |
| `set_party_movement_locked` | 否 | 锁定或放开当前场景的玩家移动 |
| `undo_move` | 否 | 撤销仍符合条件的最近一次独立移动 |
| `combat_maneuver` | 否 | 执行或撤销 PF1e 战技，按回执处理后续裁定 |
| `cast_spell` | 否 | 预览、执行或撤销 PF1e 施法，按当前角色的可用来源结算 |
| `group_check` | 否 | 同时对一组棋子进行检定并记录结果 |
| `manage_party` | 否 | 查看或调整分队、迁移队员与归队 |
| `manage_trigger` | 否 | 查看、设置、重置或删除当前场景的机关 |
| `post_narration` | 否 | 按频道和可见范围发送旁白 |
| `grant_compendium_item` | 否 | 发放法术、动作、物品、专长或自定义剧情物品 |
| `spend_resource` | 否 | 调整法术位、资源、物品数量或充能，也能设置单件物品免耗 |
| `rest_actor` | 否 | 为指定角色结算短休或长休 |
| `award_xp` | 否 | 发放经验或触发里程碑 |
| `apply_level_up` | 否 | 提交职业升级和选项 |
| `cast_area_attack` | 否 | 用 `damageAmount` 指定固定值，或用 `damageFormula`（如 `3d6+5`）共享一次掷骰。支持 B/L/A 伤势、附加状态和地形破坏。`targetTokenIds` 只能从实际命中名单里选取。 |
| `clear_area_attacks` | 否 | 传 `areaId` 删除覆盖层，不传参数则清空覆盖层。单独传 `undoResolutionId` 可以撤销带 `resolutionId` 的范围战报，保留覆盖层。 |
| `add_buff` | 否 | 添加或叠加 Buff/Debuff（不存在的自定义状态会自动创建定义并生效，修正项使用 `{ target, mode, value }`） |
| `update_buff` | 否 | 更新已存在状态的层数、启用状态或剩余轮数备注 |
| `remove_buff` | 否 | 移除指定棋子或角色上的 Buff/Debuff |
| `apply_hp_change` | 否 | 对一个或多个棋子造成伤害（`health.damage`）或治疗（`health.healing`），支持普通 HP 与无限规则 `B`/`L`/`A` 伤势槽 |
| `start_combat` | 否 | 开启战斗并按先攻（`initiative`）排序生成行动条 |
| `next_turn` | 否 | 推进至下一位行动者（末尾自动进入下一轮并结算状态持续时间） |
| `end_combat` | 否 | 结束当前战斗并清空先攻条 |
| `spawn_token` | 否 | 复用角色或创建指定生命值的棋子。PF1e 图鉴模式可传 encounter 预览或放置最多 16 个实例 |
| `remove_token` | 否 | 从当前场景移除指定棋子 |
| `set_actor_disposition` | 否 | 更改角色或棋子的阵营倾向 |
| `set_token_visibility` | 否 | 设置棋子为公开、限主持人或仅同队可见 |
| `add_marker` | 否 | 在指定坐标添加标记 |
| `remove_marker` | 否 | 按 ID 删除标记 |
| `play_audio` | 否 | 调整全桌音乐或环境音 |
| `push_handout` | 否 | 向全员、指定玩家或主持人推送讲义 |
| `ping_map` | 否 | 提示指定坐标或棋子位置，可选同步镜头 |
| `manage_lights` | 否 | 操作场景光源，使用 get_map_state 返回的光源 ID |
| `set_window_shutter` | 否 | 按 featureId 设置窗板 shuttered 布尔值 |
| `traverse_window` | 否 | 使用 tokenId、featureId 翻窗 |
| `list_scene_portals` | 是 | 查询楼梯及跨区入口 |
| `use_portal` | 否 | 使用传送入口 |
| `transition_scene_tokens` | 否 | party 或 selected 迁图，includeCompanions 为真时按主人和 followOnTransition 筛选附属物 |
| `use_door` | 否 | 打开或关闭指定门/闸门（`open` / `close`） |
| `switch_scene` | 否 | 切换当前世界的活动场景 |
| `execute_operations` | 否 | 原子批量组合执行多个写入工具，支持跨步骤草稿态同步，任一步失败则整批不提交 |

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
- **只读模式**下，设置环境变量 `RPGMAP_MCP_READONLY=1` 后，`/mcp` 仅开放上表标为“是”或“是*”的 10 个工具。`roll_dice` 只能掷骰，禁止写聊天栏。
- **鉴权与 Origin 保护**：默认允许本机回环非跨站连接，自动拒绝外部网页 `Origin` 的跨站预检与请求；如需密钥校验，可设置 `RPGMAP_MCP_SECRET=你的密钥`（及可选 `RPGMAP_MCP_ALLOW_LOOPBACK=0`），客户端通过 `Authorization: Bearer <密钥>` 或 `--secret <密钥>` 传入。
