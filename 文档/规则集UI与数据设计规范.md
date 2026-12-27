# 规则集 UI 与数据设计规范（防过拟合契约）

本文档定义 RPGmap 规则集扩展、角色卡 UI 与运行时交互的统一契约，确保后续接入 **CoC 7th**、**D&D 5e** 及与 **栖羽终端** 跨端对齐时，只需在规则层声明式传参配置，无需复制或分叉任何 UI 与运行框架代码。

---

## 一、四层解耦架构红线（强约束）

仓库严格遵循四层边界，并由 `tests/ruleset-boundaries.test.js` 持续自动化守卫：

1. **整体 UI 层**（`src/entities/sheet/*`、`src/status/ui.js`、`src/chat/controller.js`、`src/ui/*`）
   - **100% 规则无关**。严禁出现任何 `pf1e`、`infinite-horror`、`coc7` 等规则名硬编码分支或常量。
   - 版式、抗力与修正选项、雷达图轴和状态中文映射从 `ruleset.ui` 读取。规则书资源统一由合集库列出，角色卡使用 `catalogue.compendium.checks` 描述的技能表。
2. **运行交互层**（管线 `src/actions/*`、瞄准、战斗、审批、撤回、状态引擎 `src/status/model.js`）
   - **100% 规则无关**。只调用 `ruleset` 契约方法（`actor.derive`、`actor.applyRuntimeOperation`、`health.*`、`statuses.*`），绝不直接读写特定规则的私有字段。
3. **规则层**（独立 `.rpgrules` 或内置 `src/rulesets/<ruleset-id>/*`）
   - 所有规则差异的**唯一归属地**。通过 `prepareRuleset()` 导出标准化的 `actor`、`health`、`statuses`、`importers` 与声明式 `ui` 参数对象。
   - 独立规则可通过清单挂载界面和图标，沿用公共角色卡、合集、详情和战斗栏。所需字段与操作由规则模块提供。参阅[第四阶段界面配置与验收](通用规则引擎第四阶段界面配置与验收.md)。
4. **地图打包层**（`src/engine/*`、地图包 JSON/资源导出）
   - 保持纯地理、瓦片、遮挡、阻挡、光源与废墟数据，**绝不耦合任何规则逻辑**或角色属性公式。

---

## 二、跨规则公共骨架

所有规则使用相同的页签标识和操作接口。旧布局继续提供完整页签。独立布局可以按声明选用、排列和命名现有插槽。

### 1. 角色卡顶栏与六个页签插槽
- 声明 `ui.layout` 后，页签按 `tabs` 顺序展示，至少一个，标识限 `overview`、`checks`、`actions`、`inventory`、`features`、`status`。顶栏按当前规则和角色显示资源、形态、权限与适用操作。字段路径取自 `actor.derive`，隐藏的页签也不会由快捷键打开。
- 内置规则使用以下六个页签，页签名称可随规则变化。
  1. `概览`（动态 N 边形雷达图 + N 张属性卡 + 豁免/抗性区 + 核心战斗防御 + 活跃状态 + 职业/特殊资源 + 视觉感官行）
  2. `技能与检定`（完整技能表、受训与学习状态、搜索、加值、收藏和快捷检定）
  3. `动作与法术`（可选法术位条 + 动作/武器/法术执行管线）
  4. `物品与负重`（负重进度条 + 货币/点数栏 + 分类筛选 + 物品列表，统一支持 `usable`、`charges: { current, max } | null`、`useEffect`）
  5. `职业与专长`（职业/兼职或血统形态概览 + 专长/特质开关与被动修正）
  6. `状态`（合并后的单一「当前生效状态」卡片墙 + 「增益 Buff / 减益与控制 Debuff」可折叠状态库；严禁暴露原始 `token-UUID` 或 `system.*` 字段路径）
- **棋子设置**：不再占用独立第 7 页签，统一收口在场景棋子卡顶栏右上角的「棋子设置」按钮。

- 外部包只提供 `ui.skillPresets` 且没有新版检定表和添加接口时，保留原有技能添加方式。已有规则包提供的动作、装备、专长与模板通过合集库读取。
- 生命字段和模式由 `ruleset.health.presentation` 提供。只有存在多个模式才显示切换器。动作编辑和结算使用同一套类型对应，`actionSlot` 仅用于对接旧动作存储，`actionTag` 提供可选中文标注。不要把某条规则的伤势名称写入公共表单。

### 2. 战斗战报卡与骰子交互骨架
- 顶部显示结果徽章（`命中` / `重击 ×N` / `未命中` / `豁免通过/失败`）与大号高亮伤害/治疗数值 + `HP 变化` 胶囊。
- 骰子明细采用 FVTT 风格 `<details class="chat-fvtt-roll">` 折叠块：默认展示紧凑总值，点开后展示每颗骰子的独立点数徽章与加值来源明细。

### 3. 顶层视觉令牌（`src/ui/design-tokens.css`）
- 全站工具栏、侧边栏目录/合集头部、浮动窗口标题栏与战报卡统一使用 `var(--ui-*)` 令牌：
  - 色彩：`--ui-bg`、`--ui-surface`、`--ui-surface-alt`、`--ui-ink`、`--ui-muted`、`--ui-line`、`--ui-accent`、`--ui-accent-soft`、`--ui-danger`、`--ui-success`
  - 圆角与高度：`--ui-radius-sm (4px)`、`--ui-radius (6px)`、`--ui-radius-lg (10px)`、`--ui-btn-h (32px)`、`--ui-btn-h-sm (28px)`

### 4. 跨端通用数据契约（对齐栖羽终端）
- **Actor 基础结构**：`{ id, type, rulesetId, name, avatarDataUrl, organization, ownership, system, effects }`
- **物品通用扩展字段**（向下兼容）：`{ id, name, category, quantity, weight, equipped, usable, charges, useEffect, description, modifiers }`
- **被动修正通用结构**：`{ target, value, bonusType, mode, label }`

---

## 三、规则集插槽扩展点（可变）

规则层通过 `ruleset.ui`（由 `src/ruleset/contract.js` 中 `prepareUiConfig()` 标准化并冻结）驱动所有可变表现：

| 插槽字段 (`ruleset.ui.*`) | 类型与语义 | PF1e 映射示例 | 无限恐怖映射示例 | 未来 CoC 7th 映射示例 |
| :--- | :--- | :--- | :--- | :--- |
| `sheetStyle` | `'score-mod'` \| `'rating'` \| `'percent'` | `'score-mod'`（大字显示修正值，小字总值） | `'rating'`（大字显示评级点数） | `'percent'`（大字显示百分值，小字困难/极难值） |
| `healthStyle` | `'bar'` \| `'track'` | `'bar'`（HP 进度条 + 临时/非致命 + ±1/±5） | `'track'`（按当前模式显示普通 HP 条或 B/L/A 伤势槽） | `'bar'`（HP 进度条 + 额外资源槽展示 SAN / MP / 幸运） |
| `radar` | `{ scaleBase, scaleStep, showModifier, axisDefs }` | 6 边形：`STR/DEX/CON/INT/WIS/CHA`，`scaleBase: 24, step: 4` | 9 边形：心智/生理/社交 9 属性，`scaleBase: 5, step: 5` | 8 边形：`STR/CON/SIZ/DEX/APP/INT/POW/EDU`，`scaleBase: 100, step: 20` |
| `features` | 区块开关对象（`saves`, `resistances`, `spellSlots`, `classes`, `forms`, `currency`, `sensesRow`, `fullEditGrid`, `defaultRollMode`） | 启用豁免、抗力、法术位、兼职、货币、感官行、`d20` | 启用形态切换（`forms: true`）、奖励点/支线、`pool-d10` | 禁用豁免/法术位/形态，启用资源条（SAN/MP/幸运）与 `d100` 检定 |
| `modifierTargetOptions` | `[path, 中文标签][]`（被动修正目标下拉） | 6 属性 + AC/接触/措手不及 + 三豁免 + 攻击/CMB/CMD/HP | 9 属性 + 防御/先攻/速度 | 8 属性 + DB/体格/闪避/护甲/移动力/SAN上限 |
| `bonusTypeOptions` | `[type, 中文标签][]`（加值叠加类型） | 无类型/增强/护甲/盾牌/天生/偏斜/闪避/抗力/士气等 | 无类型/强化/装备/血统/减值 | 无类型/奖励骰/惩罚骰/装备/减值 |
| `resistanceOptions` | `[key, 中文标签][]`（能量抗力下拉） | 火焰/寒冷/闪电/强酸/音波 | `[]`（不展示抗力行） | `[]`（或按需配置护甲/特殊免疫） |
| `catalogue.compendium.skills` | 合集技能条目，由 `checks` 与 `skillPlan` 提供检定和添加行为 | 35 项，兼容原 17 项的编号与名称 | 11 项基础技能 | 由规则包提供 |
| `itemPresets` | 合集物品数组，保留 `usable` 和 `charges` | 治疗轻伤药水、治疗轻伤魔杖（50/50）、链甲衫、抗力斗篷等 | 止血喷雾、高纯度恢复药剂（3/3）、战术防弹衣、强光手电 | 急救包（3/3）、左轮手枪（6/6）、煤油灯、笔记本 |
| `featPresets` | 合集专长与特质数组 | 精通先攻、钢铁意志、闪避、强力攻击等 | 第一阶基因锁、快速拔枪等 | 背景特质、神话典籍领悟、职业专精等 |
| `statusChangeLabels` | `Record<string, string>`（状态路径中文翻译表） | `system.defense.loseDexToAc -> 失去敏捷 AC` 等 | `system.combat.defense -> 防御` 等 | `system.resources.san -> 理智值 SAN`、`system.combat.dodge -> 闪避` 等 |

---

## 四、新增规则集自检清单

接入新规则（例如 CoC 7th）前，需依次核对：
1. 独立规则按[规则包清单与静态校验](规则包清单与静态校验.md)准备可信入口、界面与资源文件，预检后用隔离世界安装和切换。无需为普通新包修改内置注册表。
2. 未修改 `src/entities/sheet/*`、`src/status/ui.js`、`src/chat/controller.js` 中任何硬编码规则分支。
3. 运行 `node --test tests/ruleset-boundaries.test.js` 全绿，确保四层边界未被破坏。
4. 覆盖该规则实际支持的属性、状态、物品或资源操作，以及 Actor JSON 往返。检查无相应能力时隐藏控件、查看详情不扣费、相同角色编号在不同世界独立恢复。
