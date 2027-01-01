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
- 提交世界操作后，保存回执中的 `operationId` 和 `revision` 以便核对。撤销范围战报使用 `resolutionId`。如果调用超时，先检查最新状态。带原预览编号的武器攻击和法术可重读保留的战报，其他写入请勿盲目重发。
- 发生 `scene_not_active` 或 `world_changed` 时，重新读取当前地图并复核目标。遇到 `invalid_scene_id` 或 `scene_not_found` 时，请从场景列表选取有效 ID。`mcp_readonly` 表示当前连接无法提交写入。

## 角色、规则集与批量操作

- 用 `get_actor_sheet`、`grant_compendium_item`、`spend_resource` 操作角色时，可用原有的 `actorId` 指定角色，也可传 `tokenId` 指定棋子，跨场景另传 `sceneId`。同时提供两个 ID 时，棋子必须属于指定角色。
- 对独立怪物、NPC 和召唤物，请用 `tokenId`。例如给一只怪物发放药剂时调用 `grant_compendium_item`，参数为 `{"tokenId":"wolf-1","customItem":{"id":"potion","name":"药剂","quantity":2}}`。随后用 `spend_resource` 传 `{"tokenId":"wolf-1","itemId":"potion"}` 使用一瓶。查看模板本身可单独用 `actorId`。
- 只读检索可指定其他规则集，直接发放仅限当前世界的规则集。无限规则的资源使用 `resourceId` 或 `itemId`，不使用 PF1e 法术位。升级工具要求规则集支持成长。
- `execute_operations` 仅接受 `tools/list` 中 `calls.items.properties.tool.enum` 列出的工具。音频、推送讲义、地图提示必须独立调用。图鉴遭遇、施法预览和纯查询也应独立调用。

## 选择工具组

在管理首页「设置 → AI MCP 接入」或联机面板选择工具组再复制 MCP 地址。Stdio 的 `--url` 可传带查询参数的完整地址。端口以实际启动值为准。

| 用途 | 端点路径 | 完整权限下的工具数 |
| --- | --- | ---: |
| 跑团常用 | `/mcp?profile=play` | 16 |
| 规则与角色 | `/mcp?profile=rules` | 18 |
| 场景管理 | `/mcp?profile=scene` | 20 |
| 全部与旧客户端 | `/mcp` 或 `/mcp?profile=all` | 55 |

分组只影响 `tools/list` 和首次连接说明。访问控制仍由服务端处理。只读模式先限制为允许查询的 18 个工具，再与所选分组取交集。只读连接仍能使用 GM 查询能力，切换视角或分组不会创建一个玩家账号。

## 从读卡到实战

1. 调用 `get_map_state` 找到当前场景和棋子，再传 `focusTokenId` 查询附近的门窗、传送门、机关和候选目标。指定 `view:"public"` 查询公开视角。指定 `view:"player"` 和 `viewerUserId` 时按对应玩家的权限、所在场景、光照和视线投影。要测交互再传该玩家控制的棋子 ID。
2. 调用 `get_actor_sheet` 并传 `tokenId`。需要追溯来源时加 `includeSources:true`，查看 `featureReview`、数值来源与覆盖。摘要有 `truncated:true` 时，`omitted` 标明各列表省略的数量，传 `includeSources:true` 可展开完整列表。恐惧豁免加 `fear:true`。查询合集可在 `search_compendium` 中传 `includeIndex:true`，取 `categoryIndex` 里的分类、分组与计数，再按 `category`、`group` 过滤。
3. 只传 `tokenId` 调用 `preview_rule_card` 获取允许的属性、条件和 `example`。把样例或[自定义规则卡](../文档/PF1e规则卡与战斗结算.md)放在 `card` 再次预览。检查 `scope`、`state`、`changes` 和 `coverage` 后，保留原参数并附加 `previewId` 调用 `apply_rule_card`。修改已有卡加 `cardId`。停用用 `action:"toggle",enabled:false`，删除用 `action:"delete"`，均从预览开始。
4. 玩家按世界设置提交草稿。用 `review_actor_edit` 的 `list`、`get` 阅读变更，按需传 `actorId` 或 `tokenId` 筛选。审批时指定 `requestId`、`expectedRevision` 和 `approve` 或 `reject`。GM 直接用 `apply_rule_card` 时是直接写入。
5. 以武器为例，把下列三个 ID 换成实际棋子和 `primaryAttack.id` 或可用于 `weapon_attack` 的动作 ID。先单独调用 `weapon_attack`。

```json
{
  "action": "preview",
  "casterTokenId": "hero-token",
  "targetTokenId": "foe-token",
  "actionId": "pf1e-longsword",
  "hand": "main",
  "fullAttack": false
}
```

- 核对 `attackBonuses`、目标防御、伤害、资源、`tacticalSources` 和 `tacticalNotes`。没有错误且确认目标后改用 `action:"resolve"` 并带上返回的 `previewId`。全回合攻击按 BAB 进行同武器迭代，双持连击、额外攻击和特殊职业资源需 GM 裁定。近战可选 `hand` 为 `main`、`two` 或 `off`。多种伤害类型任选时按 `weaponDamageTypes` 选择 `weaponDamageType` 后重试预览。远程用 `targetInMelee` 表示射入近战。近战 `powerAttack` 和远程 `deadlyAim` 可针对本次攻击覆盖默认开关。请核实角色是否有相应专长。
- 法术建议使用相同顺序，先 `action:"preview"`，再附 `previewId` 改用 `action:"cast"`。攻击范围法术的 `includeAllies` 控制是否波及友军。自动选取目标时省略 `targetIds`。手动给定的 `resolutionId` 要从预览开始保持一致。旧客户端仍可直接施放。带预览编号的施放要单独提交。
- 预览绑定世界、修订和参数。收到 `stale_preview` 后重新读取目标并确认。网络超时后仅原样重试带编号的攻击或施法。已有战报会返回 `repeated:true`，以当前 `status` 为准。撤销用相同工具传 `action:"undo"` 和 `resolutionId`。战报已被清理时，用角色状态核实结果。
- `add_buff` 可按 `changes` 中的 `target`、`value`、`bonusType` 添加临时修正，按 `remainingRounds` 设置持续轮数。使用 `update_buff` 切换 `enabled`，回合推进后查看 `expiredCount`。长期条件被动请用规则卡。
- `manage_affiliation` 先 `list` 获得主人和可选控制者。写入时传最新 `expectedRevision`。`bind` 绑定同层已有的独立棋子，`control` 设置控制者，`share` 调整共享视野。解除绑定并保留棋子用 `release`，移除附属物才用 `dismiss` 并明确传入 `confirm:true`。

## 用两个工具管理并使用规则卡

在 `play`、`rules` 或 `all` 组使用 `preview_rule_card` 与 `apply_rule_card`。只读连接可做预览与导出。以下示例中的棋子、动作、落点和资源 ID 需要换成本局的实际值。

**RPGmap v4.3.0 通用规则卡 v3**　对应[通用规则卡](../文档/通用规则卡使用说明.md)。`tokenId` 选择角色所在的实际棋子。旧的 v1/v2 命令继续可用。下表使用同一对工具，写入同样需要原参数和预览编号。

| 操作 | 参数与结果 |
| --- | --- |
| 查持有记录 | 预览 `action:"held"`，可带 `offset/limit`，每页最多 60 条。传 `instanceId` 可查一条的模板、原定义、角色选择及详情 |
| 学习 | 预览 `action:"import"`，`pack` 放完整的 [v3 示例](../文档/示例/纯文字见闻包.json)。需要选择时传 `selections` 数组，与包内卡片一一对应。每项可带 `bindings`，如 `{"resourceId":"角色本地资源编号"}`，无选择的项用 `{}` |
| 升版 | `action:"update"` 和新版 `pack`，须覆盖该来源已持有的所有定义。已持有的卡继续沿用原有绑定和个人设置。新增卡另行导入 |
| 管理 | `action:"manage"` 传 `instanceId` 和 `change`，取 `enable/disable/remove/customize`。`customize` 用 `overrides` 修改个人名称、描述或扩展值，空对象可还原 |
| 导出和执行 | `action:"export"` 逐份读取可分享定义。`held` 的 `actionId` 仅用于可执行动作。纯文字只读，主动技能仍用 `action:"use"` 预览、确认并结算 |

**先找可复用预设。** 只读查询示例，均传给 `preview_rule_card`。

```jsonl
{"tokenId":"hero-token","action":"catalog","kind":"spell","preset":"effect","query":"加速"}
{"tokenId":"hero-token","action":"catalog","kind":"feat","query":"法术专攻"}
{"tokenId":"hero-token","action":"catalog","ref":"chm-feat-法术专攻","query":"塑能"}
```

法术的 `preset` 取 `effect`（含数值或状态）、`helper`（仅检定、范围或计时）或 `record`（仅登记，自动效果待做）。用 `nextOffset` 继续翻页。按 `ref` 查看详情，复制返回的 `card`，必要时按 `choice.key` 填入选项的 `value`。职业特性随成长取得。没有合适预设时可参考[主动赋予被动](../文档/示例/主动赋予被动.json)，用声明式 JSON 编写自定义卡。导入前请玩家核对实际效果。

1. 给 `preview_rule_card` 传 `{"tokenId":"hero-token"}`。从 `activeTypes`、`statuses`、`damageTypes`、`costs`、`scaling`、`timedModifier` 选择可用项。`example` 是版本 1 单张被动，`packExample` 是版本 2 主动卡包。可以混合导入[示例包](../文档/示例/PF1e主动与被动.json)。
2. 每次写入前，先把下面的参数传给 `preview_rule_card`。核对角色、范围、目标、资源、报错和 GM 提示。确认后把**同一组参数**附上返回的 `previewId` 交给 `apply_rule_card`。两次调用中 `action` 取值相同。
3. 预览不会掷骰或扣费。参数、场景或世界修订变化后要重新预览。施放超时后原样重试，已有战报时返回 `repeated:true`，以当前战报状态为准。不要额外调用扣费、扣血或加状态工具。

| 操作 | 除 `tokenId` 外的参数 | 注意事项 |
| --- | --- | --- |
| 导入 | `action:"import"`、`pack` | 返回 `changed`、`skipped` 和前 60 项 `rows`，其余数量在 `omitted`。冲突时整包停止。无变化就无需确认 |
| 导出 | `action:"export"` | 只调预览。保存返回的 `pack` 对象。如果返回 `partCount`，按 `part` 从 1 起逐份取回，每份可单独导入。`unsupported` 列出无法转换的旧动作等条目 |
| 改自定义主动卡 | `action:"replace"`、`actionId`、`pack` | 包中只放要替换的同 ID 技能。`action:"remove"` 只传 `actionId` |
| 释放 | `action:"use"`、`actionId` 及选目标参数 | 用 `get_actor_sheet` 读取 `actions[].activeType`，加 `includeSources:true` 取 `activeCard`。使用地图上已学习该动作的实际棋子 |
| 撤回 | `action:"undo"`、`resolutionId` | 用原施放棋子和已结算战报的 ID。GM 核对后按预览确认，目标或资源已变化时按提示复核 |

例如，导入长剑和绊摔可先预览以下参数。角色已有相同动作时自动跳过。

```json
{
  "action": "import",
  "tokenId": "hero-token",
  "pack": {
    "version": 2, "ruleset": "pf1e",
    "cards": [
      { "mode": "active", "type": "weapon", "ref": "pf1e-longsword" },
      { "mode": "active", "type": "maneuver", "ref": "pf1e-trip" }
    ]
  }
}
```

以下四行分别是一次预览的参数。后两项假设已导入八张示例卡，且法师已经准备法术。

```jsonl
{"tokenId":"hero-token","action":"use","actionId":"pf1e-longsword","targetIds":["foe-token"]}
{"tokenId":"hero-token","action":"use","actionId":"pf1e-trip","targetIds":["foe-token"]}
{"tokenId":"hero-token","action":"use","actionId":"rc-burst","targetPoint":{"x":41.5,"y":40}}
{"tokenId":"hero-token","action":"use","actionId":"pf1e-spell-resist-energy","castingSourceId":"wizard","energyType":"fire","targetIds":["hero-token"]}
```

武器与战技指定一个目标。自身技能可省略目标。范围技能或法术按情况传地图落点 `targetPoint` 和方向 `headingDeg`。法术可传 `castingSourceId`、`preparedSlotId`，需选择能量时从 `energyOptions` 取 `energyType`（`fire`、`cold`、`electricity`、`acid`、`sonic`）。需要全回合攻击、双手持用、地形破坏等额外选项时，用原有的 `weapon_attack` 或 `cast_spell` 单独预览确认，避免重复结算。

### 选择环位与持续效果

- 先按原环预览。环位不足时列出可用的 `slotOptions`，让玩家决定是否代付、升阶或放弃。玩家选定后按该行设置 `slotLevel`、`heighten`、`prepareOnCast`、`preparedSlotId` 和 `metamagic` 中适用的参数，重新预览。普通代付不会提高有效环级，补准备需要确认准备条件。
- 用 `effectChoice` 选择预览列出的模式，用 `powerValues` 传入能力要求的数值。多枚飞弹可按 `targetIds` 顺序传 `projectiles`。有后续次数的法术用 `repeatOf` 续用，沿用原结算的环级和选择，不再传新环位。材料和器材见 `components`，金额仅供核对。
- 赋予被动时，`effects.modifier.rounds` 填正整数，或填 `null` 持续到解除。`recipient` 取 `target` 或 `caster`。PF1e 的轮数只在持有者参战且进入下一轮时扣减，脱战保留剩余轮数。GM 可用 `remove_buff` 提前移除。

## GM 精确编辑场景环境

用 `query_area_targets` 预览。外层 `shape` 取 `environment`，内层填写本次环境操作。下面的例子只选边境酒馆旅店 1.1.0 二楼的 202 房门，保留脚下楼板和屋顶。

```json
{
  "shape": "environment",
  "environment": {
    "mode": "remove",
    "scope": "one",
    "featureId": "tavern-2f-room-nc-door",
    "floorId": "L4-2",
    "origin": { "x": 18.4, "y": 11.975 }
  }
}
```

1. 核对 `floorIds`、`changed`、`skipped`、`lights`、`depths` 和 `landings`。只读身份可预览。若 `canApply` 为假，先处理 `conflicts` 或调整选区。
2. 确认后向 `cast_area_attack` 传完全相同的参数，并在最外层加上返回的 `previewId`。预览后场景或参数发生变化，重新预览。环境操作需单独提交，不接受 `execute_operations` 批处理、伤害公式、状态和角色目标。
3. 收到 `resolutionId` 后可用 `clear_area_attacks` 单独传 `undoResolutionId` 撤销。只在后续变化允许时回退关联的环境和落点。编辑本身不消耗法术位，不计算角色伤害，也不会新增范围模板。

将示例的 `mode` 换成 `repair` 并加 `entire: true` 可预览整扇门的修复。恢复基准 `baseline` 可选 `original` 或 `opening`。局部开口用 `breach`。内层 `shape` 可填 `circle`、`rectangle`、`sector` 或 `polygon`。坐标使用地图单位，半径、长度、宽度及深度使用米。多边形用 `points` 提供 3 至 256 个坐标对，`subtract` 最多扣除 16 个轮廓。按 `exclude`、`categories` 和 `materials` 保护构件。桥岸策略 `only` 只拆桥面，`protect` 保留桥和水，`include` 按实际相交范围处理。

向下破坏两层用 `scope: "down"`、`layers: 2`、`slabs: true`，起始层计入层数。逐层选择用 `scope: "custom"` 和 `floors`。屋顶通过 `roof` 显式选择。`to_rubble` 和 `obliterate` 会影响整个竖向范围。只动地面用 `pit` 或 `deepen`。后者仅加深与已有坑重叠的部分。完整参数见[环境工具定义](src/environment.mjs)。

## 预览楼板破坏和跨层命中

先调用 `query_area_targets`。以下示例从二楼向下破坏一层，预览时已计入本次攻击打开的缺口。请用当前地图的实际楼层 ID 和坐标替换示例值。

```json
{
  "shape": "circle",
  "origin": { "x": 12, "y": 16 },
  "radiusMeters": 1.5,
  "floorId": "L4-2",
  "destructionEnabled": true,
  "destructionMode": "progressive",
  "destructionLayers": 1,
  "damageFloorMode": "auto"
}
```

确认后将相同参数传给 `cast_area_attack`，按需补充 `damageAmount` 或 `damageFormula`。可用 `targetTokenIds` 限定受伤目标。即使排除了某枚棋子，失去支撑时它仍会下落，坠落伤害由 GM 另算。

- `damageFloorMode` 默认 `auto`，逐个目标检查已有或本次产生的洞口。`local` 仅限起点楼层，`all` 供 GM 强制跨层。
- `destructionMode` 可选 `none`、`progressive`、`to_rubble`、`obliterate`，对应无破坏、破坏指定层数、炸成废墟、完全摧毁。完全摧毁时，新坑深度为零，`deepenMeters` 只加深已有坑洞。按楼层破坏时省略旧版材质参数 `maxMaterialTier`。

## 常用工具（完整契约以 tools/list 为准）

- `manage_party` 的 `list` 可查玩家、场景和组别。用 `assign` 建组并分配玩家，随行棋子需填写来源场景、目标场景和棋子列表。用 `return` 送回原场景，`disband` 回到共享视角。发旁白时 `channel` 可设为 public、scene 或 party，指定分队时填写 `groupId`。

- `cast_spell` 使用当前场景棋子已学的 PF1e 法术。传入 `casterTokenId`、`spellId` 和单体 `targetIds` 或模板 `targetPoint`。先用 `action: "preview"` 查目标、资源、错误和待裁定内容。默认执行一次结算，自动扣费，请勿重复调用 `spend_resource`。保留返回的 `resolutionId`，需要撤销时传入它与 `action: "undo"`，默认退还资源。
- 多职业卡先用 `get_actor_sheet` 读取 `castingSources`，用 `castingSourceId` 指定职业，准备型还可用 `preparedSlotId` 选定准备位。旧卡出现 `castingMigrationRequired` 时须先由 GM 核对分配。已学动作可用 `cast_spell` 的 `learn` 登记到职业，`prepare` 每次准备一份，`unprepare` 取消一个未使用的准备位。专属位准备时传 `poolId`。确认结算前先预览环位、施法等级和 DC。

- `manage_trigger` 限当前活动场景。只读连接允许查询。用 `action: "list"` 查询，用 `"get"` 和 `triggerId` 读取单个定义。用 `"upsert"` 传入 `trigger` 创建或替换定义，`"reset"` 和 `"delete"` 按 `triggerId` 重置触发记录或删除定义。查询独立调用，写入可加入 `execute_operations`。触发记录 `fired` 由服务器管理。

  ```json
  { "action": "upsert", "trigger": { "id": "gate-chime", "name": "入口钟声", "mode": "once", "rect": { "x1": 12, "y1": 10, "x2": 18, "y2": 13 }, "effects": [{ "type": "sound", "cue": "chime" }] } }
  ```

- `set_party_movement_locked` 接受布尔值 `locked`，控制当前场景的玩家移动。
- `get_map_state` 返回 `partyMovementLocked` 和可撤销路线的 `undoMove`。仅对本 MCP 身份最近一次仍有效的独立路线移动调用 `undo_move`，传入其中的 `sceneId`、`tokenId` 和 `moveId`。切换场景、重启或后续变更可能令凭据失效。
- GM 在整格地图上读取 `get_map_state` 时，可从 `scene`（`compact: true` 时在顶层）取得 `gridMode`、`gridSnap`、`gridSizeMeters`、`gridOrigin`、`gridRotationDeg` 和 `metersPerUnit`。棋子的 `diameterMeters` 是直径。玩家和公开视角的返回范围保持不变。
- `gridSnap: "cell"` 地图要求普通移动终点对齐占格中心。每边占格数为 `ceil(diameterMeters / gridSizeMeters)`。单格边长换算成地图单位是 `gridSizeMeters / metersPerUnit`。奇数格棋子落在格心，偶数格棋子落在格线交点。对齐时先在网格内计算，再按 `gridRotationDeg` 旋转并加上 `gridOrigin`。旧图没有整格限制时可继续使用小数坐标。
- 先用 `preview_move_path` 只读预演，再将相同参数交给 `move_token`。直线传 `x`、`y`，折线按顺序传 1 至 64 个 `waypoints`（含终点，省略起点）。返回的 `path` 含起点。拐点可以偏离格心，沿途逐段检查碰撞与代价。`distanceMeters` 表示水平路径长度，`costMeters` 表示移动代价。预演受阻时看 `reachable: false`、`blockedCode` 和 `blockedReason`，若有 `segmentIndex`，从 0 起算。
- 终点偏离占格中心会返回 `movement_grid_misaligned`，直接调用和批量 `execute_operations` 都不会写入这次移动。确需 GM 传送时，传 `movementMode: "teleport"` 和目标 `x`、`y`。传送、强制移动和显式 `reposition: true` 属于重定位，后续普通移动仍须落在占格中心。
- `group_check` 对 1 至 32 个 `tokenIds` 执行 `formula` 公共骰式或 `check` 角色卡检定，支持可选难度 `dc`，并将结果写入战报。
- `rest_actor` 的 `kind` 可选 `short` 或 `long`（默认）。恢复内容取决于当前规则包。
- `spend_resource` 使用 `itemId` 和布尔值 `unlimited` 设置物品免耗。设置时不能提供 `delta`。
- `spend_resource` 配合 `actorId` 和 `itemId` 可以传 `use: true` 使用一件物品，或传 `equipped` 装备、卸下。每次只提交一种操作。已核准的治疗药水、魔杖会对持有者结算治疗。

| 工具名 | 只读 | 说明 |
| --- | --- | --- |
| `get_map_state` | 是 | 读取世界、活动场景、角色目录、棋子坐标/HP/伤势槽/Buff、当前战斗先攻与轮次、可交互门列表、范围覆盖层与状态定义目录 |
| `get_actor_sheet` | 是 | 读取生命、豁免、技能、动作、法术、资源、装备、状态与 PF1e 攻防。includeSources 可查来源与覆盖 |
| `preview_rule_card` | 是 | 查字典、导出卡包，预览主动与被动卡的导入、编辑、释放及撤回 |
| `apply_rule_card` | 否 | GM 确认改卡、导入、释放或撤回，必须附同参数的 previewId |
| `review_actor_edit` | 是* | 按角色或棋子列出申请、查阅原变更。GM 可批准或驳回 |
| `manage_affiliation` | 是* | 查询主人和附属物。GM 可绑定、释放、指派控制者、切换共享视野或明确确认后移除 |
| `weapon_attack` | 是* | 只读限 preview。GM 可按已学动作进行单击、同武器连续攻击和撤销 |
| `search_compendium` | 是 | 按关键词或分类检索合集。职业与变体可用 classes、archetypes 或 classes_archetypes，怪物可按 CR、生物类型和伙伴类别筛选 |
| `get_compendium_item` | 是 | 按 itemId 和可选的 packId 读取条目详情 |
| `preview_level_up` | 是 | 预览目标职业升级的数值差异与待选项目 |
| `list_audio_playlists` | 是 | 列出可用环境音及音频包曲目 |
| `query_area_targets` | 是 | 按 `circle` / `sector` / `rect` 计算命中棋子与距离，或用 `environment` 只读预览环境变化 |
| `preview_move_path` | 是 | 只读移动路径预演：复用服务端真实碰撞、阻挡、地形代价与行动预算校验，返回是否可达、路径点、移动距离与受阻原因 |
| `roll_dice` | 是* | 掷骰检定：支持 `1d20+5`、`2d6-1`、`d100` 及多组表达式，返回每颗骰子明细与总和；可选 `postToChat: true` 写入聊天栏（*只读模式下禁止写入聊天栏） |
| `move_token` | 否 | 移动指定棋子（`walk` / `jump` / `fly` / `teleport` / `forced`、`waypoints` 多段路径及 `reposition` 重定位） |
| `set_party_movement_locked` | 否 | 锁定或放开当前场景的玩家移动 |
| `undo_move` | 否 | 撤销仍符合条件的最近一次独立移动 |
| `combat_maneuver` | 否 | 执行或撤销 PF1e 战技，按回执处理后续裁定 |
| `cast_spell` | 是* | 预览、执行或撤销 PF1e 施法，按当前角色的可用来源结算 |
| `group_check` | 否 | 同时对一组棋子进行检定并记录结果 |
| `manage_party` | 是* | 查看或调整分队、迁移队员与归队 |
| `manage_trigger` | 是* | 查看、设置、重置或删除当前场景的机关 |
| `post_narration` | 否 | 按频道和可见范围发送旁白 |
| `grant_compendium_item` | 否 | 发放法术、动作、物品、专长或自定义剧情物品 |
| `spend_resource` | 否 | 调整法术位、资源、物品数量或充能，也能设置单件物品免耗 |
| `rest_actor` | 否 | 为指定角色结算短休或长休 |
| `award_xp` | 否 | 发放经验或触发里程碑 |
| `apply_level_up` | 否 | 提交职业升级和选项 |
| `cast_area_attack` | 否 | 纯环境编辑凭 `previewId` 提交。范围攻击用 `damageAmount` 指定固定值，或用 `damageFormula`（如 `3d6+5`）共享一次掷骰。支持 B/L/A 伤势、附加状态和地形破坏。`targetTokenIds` 只能从实际命中名单里选取。 |
| `clear_area_attacks` | 否 | 传 `areaId` 删除覆盖层，不传参数则清空覆盖层。单独传 `undoResolutionId` 可以撤销带 `resolutionId` 的范围战报，保留覆盖层。 |
| `add_buff` | 否 | 添加或叠加 Buff/Debuff（不存在的自定义状态会自动创建定义并生效，修正项使用 `{ target, mode, value }`） |
| `update_buff` | 否 | 更新已存在状态的层数、启用状态或剩余轮数备注 |
| `remove_buff` | 否 | 移除指定棋子或角色上的 Buff/Debuff |
| `apply_hp_change` | 否 | 对一个或多个棋子造成伤害（`health.damage`）或治疗（`health.healing`），支持普通 HP 与无限规则 `B`/`L`/`A` 伤势槽 |
| `start_combat` | 否 | 开启战斗并按先攻（`initiative`）排序生成行动条 |
| `next_turn` | 否 | 推进至下一位行动者（末尾自动进入下一轮并结算状态持续时间） |
| `end_combat` | 否 | 结束当前战斗并清空先攻条 |
| `spawn_token` | 是* | 复用角色或创建指定生命值的棋子。PF1e 图鉴模式可传 encounter 预览或放置最多 16 个实例 |
| `remove_token` | 否 | 从当前场景移除指定棋子 |
| `set_actor_disposition` | 否 | 更改角色或棋子的阵营倾向 |
| `set_token_visibility` | 否 | 设置棋子为公开、限主持人或仅同队可见 |
| `add_marker` | 否 | 在指定坐标添加标记 |
| `remove_marker` | 否 | 按 ID 删除标记 |
| `play_audio` | 否 | 调整全桌音乐或环境音 |
| `push_handout` | 否 | 向全员、指定玩家或主持人推送讲义 |
| `ping_map` | 否 | 提示指定坐标或棋子位置，可选同步镜头 |
| `manage_lights` | 否 | 使用场景光源 ID。toggle 省略 state 时逐盏反转，回执 lightStates 列出新状态。指定 lit 或 extinguished 可统一开关。损毁的灯须先 repair |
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

## 本地 MCP 自动测试

在已安装项目依赖的源码目录运行。脚本在本机随机端口启动独立服务，使用临时世界和一次性密钥。它通过管理接口新建和切换世界，其余操作通过 HTTP 和 Stdio 客户端向 MCP 发送请求。无需打开游戏、登录 GitHub 或调用模型。

| 用途 | 在仓库根目录运行 | 检查范围 |
| --- | --- | --- |
| 日常回归 | 双击 `一键MCP测试.bat` 或运行 `npm run test:mcp:e2e -- --build` | 临时构建桌面程序，核验发布清单的八个地图包，在打包后的服务和桥接程序上测试 |
| 快速调试 | `npm run test:mcp:e2e` 或 `.\一键MCP测试.bat --source` | 直接运行源码服务，使用源码目录现有的地图归档 |
| 本机生成安装器 | 双击 `本地打包.bat` | 使用本机 Electron 和打包工具，核验生成的程序目录并在该目录的服务上测试，成功后保留独立的 `RPGmapDev-Setup-<版本>.exe` |
| 正式安装器 | `一键测试.bat` 或 `npm run test:mcp:e2e -- --release [目录或安装器路径]` | 校验同版三件套，在临时目录解包安装器并运行 MCP 验收，详见[测试与发布](../文档/测试与发布.md) |
| 已解包的开发构建 | `npm run test:mcp:e2e -- --packaged` | 核对干净工作区、提交、文件摘要、ASAR 和版本，在本机 `artifact/dev/desktop/win-unpacked` 上测试。CI 对正式载荷使用 `artifact/desktop/win-unpacked` |

开发桌面使用动态回环端口。单独启动 Stdio 桥时必须用 `--url` 指向本次开发会话发现文件给出的 mcpEndpoint，不使用正式版默认端口或凭据。自动化脚本在自己的临时服务上核对上表的工具名、分组与只读范围。在酒馆和兰州实测开门、移动、撤销、机关、传送、灯光、翻窗、附属物和独立 NPC。PF1e 场景会建卡升级、导入和导出卡片、核对命中与豁免、区分高环代付和真正升阶、核对消耗和撤回，再跨重启检查脱战暂停、只读拦截和恢复计时。每个工具至少有一条成功路径，不代表所有参数组合或所有法术都已实战验证。分队和改卡审批只查询列表，音频只验证服务回执。界面显示、音效和安装升级仍由各自的验收流程检查。

结束后清理本次的临时世界和构建文件。`artifact/mcp-acceptance/` 按模式覆盖一份 JSON 报告，记录源码提交、是否有未提交修改、步骤耗时、工具调用、拒绝原因和漏测清单。进程退出码 0 表示通过。失败时先查看对应报告的 `failure`，再用同一模式复测。维护工具时同步修改上表与 `scripts/mcp-*-checks.mjs` 中的调用场景。新增工具未被调用会导致验收失败。

## 维护、测试与删减

- **运行独立测试**：`cd mcp && npm test`（或在仓库根目录运行 `npm run test:mcp`）。
- **增减 AI 工具**时，更新 `mcp/src/runtime.mjs` 中的登记与处理逻辑，核对分组、只读权限、文档和对应的自动测试。
- **临时关闭 MCP**：启动服务时设置环境变量 `RPGMAP_MCP_ENABLED=0` 即可一键关闭 `/mcp` 端点。
- **只读模式**下，设置环境变量 `RPGMAP_MCP_READONLY=1` 后，`/mcp` 仅开放上表标为“是”或“是*”的 18 个工具。标星工具只开放查询或预览。`roll_dice` 只能掷骰，禁止写聊天栏。
- **鉴权与 Origin 保护**：默认允许本机回环非跨站连接，自动拒绝外部网页 `Origin` 的跨站预检与请求；如需密钥校验，可设置 `RPGMAP_MCP_SECRET=你的密钥`（及可选 `RPGMAP_MCP_ALLOW_LOOPBACK=0`），客户端通过 `Authorization: Bearer <密钥>` 或 `--secret <密钥>` 传入。
