# 界面图标与跨规则复用

将一张 4 × 4 图集和同名 JSON 放进 `source/`。看图用行列坐标，查图用规则编号、类别和条目编号。**一格只导出一枚图，任意数量的条目都能引用它。** 共用一张图只表达用途相近，判定、前置条件、费用和效果仍来自各自的规则包。

## 合集库、规则卡、角色卡、战斗栏与攻击界面

[技能清单](../../文档/v4.3.0首批技能图标清单.md) · [角色卡图标](source/角色卡图标.md) · [战斗栏图标与坐标](source/战斗栏图标.md) · [角色与怪物肖像](source/portraits.md) · [程序生成的索引](index.json)

全库 47 张图集共有 **737 枚 128 × 128 WebP，合计 5,140,932 字节（4.90 MiB）**，覆盖 13,810 项默认关联和 927 项备选关联。同一成品文件跨规则、跨类别复用只计一次。这里统计成品文件大小，不含制作原图、索引、界面自带符号和预览。安装包增量与运行时内存需分别测量。

- 技能覆盖 PF1e 35 项、无限恐怖 11 项。46 项用 44 枚图，共 310,374 字节（303.1 KiB）。
- PF1e 另有 169 项职业与道途、1,161 个职业变体、7 个种族、9,731 个特性编号、1,761 个法术编号、389 个动作、172 件物品、74 个状态编号、6 项属性、3 项豁免、4 个角色和 163 个怪物编号。法术包含 12 个兼容旧编号。
- 无限恐怖另有 2 项特性、4 个动作、8 件物品、99 个状态编号、9 项属性及各 1 个角色和怪物。相同编号跨分类时单独查图。
- 2.3 角色卡新增 64 枚种族、血统、特性与专长图和 158 枚职业徽章。变体通过编号角标区分。2.4 战斗栏新增 25 张图集、400 枚 WebP，共 3,178,342 字节（3.03 MiB）。917 个特性编号更换默认图，原职业徽章保留作备选。详见[复用说明和逐格成品](source/战斗栏图标.md)。
- 2.6 为 73 个派生状态补上复用关系，未增加成品。运行 `node scripts/audit-ui-icons.mjs` 可从内置规则反查，见[分类统计和待核实项](../../文档/v4.3.0内置资源图标核对.md)。13,809 项通过，1 项术士血统暂用星盘。
- 本机可在仓库同级的 `RPGmap-4.3.0-UI视觉提案` 目录查看 `合集库-实机/合集库图标对照.html` 和 `战斗HUD-实机/战斗HUD实机对照.html`。

| 图集 | 原图 | 同名坐标表 | 已用格 | WebP 字节 |
| --- | --- | --- | ---: | ---: |
| [核心职业徽章](source/classes-01.md) | [classes-01.png](source/classes-01.png) | [classes-01.json](source/classes-01.json) | 11 | 43,686 |
| [武器、战技与装备](source/combat-01.md) | [combat-01.png](source/combat-01.png) | [combat-01.json](source/combat-01.json) | 16 | 118,068 |
| [两套规则对照](source/skills-01.md) | [skills-01.png](source/skills-01.png) | [skills-01.json](source/skills-01.json) | 16 | 107,790 |
| [行动与交互](source/skills-02.md) | [skills-02.png](source/skills-02.png) | [skills-02.json](source/skills-02.json) | 13 | 92,402 |
| [专业与知识](source/skills-03.md) | [skills-03.png](source/skills-03.png) | [skills-03.json](source/skills-03.json) | 13 | 96,678 |
| [基础法术](source/spells-01.md) | [spells-01.png](source/spells-01.png) | [spells-01.json](source/spells-01.json) | 16 | 118,964 |
| [进阶法术与常用武器](source/spells-02.md) | [spells-02.png](source/spells-02.png) | [spells-02.json](source/spells-02.json) | 16 | 122,410 |
| [视觉样稿复用](source/visual-01.md) | [visual-01.png](source/visual-01.png) | [visual-01.json](source/visual-01.json) | 14 | 89,440 |
| [种族、基因锁与血统](source/角色卡图标.md#lineage-01) | [lineage-01.png](source/lineage-01.png) | [lineage-01.json](source/lineage-01.json) | 16 | 132,966 |
| [血统与元素](source/角色卡图标.md#lineage-02) | [lineage-02.png](source/lineage-02.png) | [lineage-02.json](source/lineage-02.json) | 16 | 125,490 |
| [血统与专长](source/角色卡图标.md#lineage-03) | [lineage-03.png](source/lineage-03.png) | [lineage-03.json](source/lineage-03.json) | 16 | 129,660 |
| [作战与施法专长](source/角色卡图标.md#feats-01) | [feats-01.png](source/feats-01.png) | [feats-01.json](source/feats-01.json) | 16 | 121,254 |
| [职业徽章 2](source/角色卡图标.md#classes-02) | [classes-02.png](source/classes-02.png) | [classes-02.json](source/classes-02.json) | 16 | 65,128 |
| [职业徽章 3](source/角色卡图标.md#classes-03) | [classes-03.png](source/classes-03.png) | [classes-03.json](source/classes-03.json) | 16 | 66,032 |
| [职业徽章 4](source/角色卡图标.md#classes-04) | [classes-04.png](source/classes-04.png) | [classes-04.json](source/classes-04.json) | 16 | 65,700 |
| [职业徽章 5](source/角色卡图标.md#classes-05) | [classes-05.png](source/classes-05.png) | [classes-05.json](source/classes-05.json) | 16 | 67,256 |
| [职业徽章 6](source/角色卡图标.md#classes-06) | [classes-06.png](source/classes-06.png) | [classes-06.json](source/classes-06.json) | 16 | 64,710 |
| [职业徽章 7](source/角色卡图标.md#classes-07) | [classes-07.png](source/classes-07.png) | [classes-07.json](source/classes-07.json) | 16 | 68,742 |
| [职业徽章 8](source/角色卡图标.md#classes-08) | [classes-08.png](source/classes-08.png) | [classes-08.json](source/classes-08.json) | 16 | 67,070 |
| [职业徽章 9](source/角色卡图标.md#classes-09) | [classes-09.png](source/classes-09.png) | [classes-09.json](source/classes-09.json) | 16 | 66,548 |
| [职业徽章 10](source/角色卡图标.md#classes-10) | [classes-10.png](source/classes-10.png) | [classes-10.json](source/classes-10.json) | 16 | 67,888 |
| [职业徽章 11](source/角色卡图标.md#classes-11) | [classes-11.png](source/classes-11.png) | [classes-11.json](source/classes-11.json) | 14 | 64,708 |
| [近战武器与软兵器](source/战斗栏图标.md#combat-02) | [combat-02.png](source/combat-02.png) | [combat-02.json](source/combat-02.json) | 16 | 112,156 |
| [远程武器与弹药](source/战斗栏图标.md#combat-03) | [combat-03.png](source/combat-03.png) | [combat-03.json](source/combat-03.json) | 16 | 118,362 |
| [战技、冲锋与施治](source/战斗栏图标.md#combat-04) | [combat-04.png](source/combat-04.png) | [combat-04.json](source/combat-04.json) | 16 | 129,778 |
| [护甲、盾牌与随身装备](source/战斗栏图标.md#gear-01) | [gear-01.png](source/gear-01.png) | [gear-01.json](source/gear-01.json) | 16 | 123,096 |
| [天生武器与生物攻击](source/战斗栏图标.md#natural-01) | [natural-01.png](source/natural-01.png) | [natural-01.json](source/natural-01.json) | 16 | 140,246 |
| [职业特性与被动](source/战斗栏图标.md#passives-01) | [passives-01.png](source/passives-01.png) | [passives-01.json](source/passives-01.json) | 16 | 128,540 |
| [战斗状态与伤势](source/战斗栏图标.md#states-01) | [states-01.png](source/states-01.png) | [states-01.json](source/states-01.json) | 16 | 127,222 |
| [元素与力场](source/战斗栏图标.md#spells-03) | [spells-03.png](source/spells-03.png) | [spells-03.json](source/spells-03.json) | 16 | 131,122 |
| [防护、破除与复原](source/战斗栏图标.md#spells-04) | [spells-04.png](source/spells-04.png) | [spells-04.json](source/spells-04.json) | 16 | 134,764 |
| [变化与自然](source/战斗栏图标.md#spells-05) | [spells-05.png](source/spells-05.png) | [spells-05.json](source/spells-05.json) | 16 | 141,572 |
| [侦测、传讯与幻术](source/战斗栏图标.md#spells-06) | [spells-06.png](source/spells-06.png) | [spells-06.json](source/spells-06.json) | 16 | 125,182 |
| [心智、情绪与梦境](source/战斗栏图标.md#spells-07) | [spells-07.png](source/spells-07.png) | [spells-07.json](source/spells-07.json) | 16 | 122,972 |
| [死灵、诅咒与毒素](source/战斗栏图标.md#spells-08) | [spells-08.png](source/spells-08.png) | [spells-08.json](source/spells-08.json) | 16 | 121,470 |
| [召唤、传送与塑形](source/战斗栏图标.md#spells-09) | [spells-09.png](source/spells-09.png) | [spells-09.json](source/spells-09.json) | 16 | 139,398 |
| [附魔、属性与炼金](source/战斗栏图标.md#spells-10) | [spells-10.png](source/spells-10.png) | [spells-10.json](source/spells-10.json) | 16 | 131,404 |
| [角色与荒野生物](source/战斗栏图标.md#portraits-01) | [portraits-01.png](source/portraits-01.png) | [portraits-01.json](source/portraits-01.json) | 16 | 120,686 |
| [兽类与爬行动物](source/战斗栏图标.md#portraits-02) | [portraits-02.png](source/portraits-02.png) | [portraits-02.json](source/portraits-02.json) | 16 | 122,916 |
| [兽类、异植与昆虫](source/战斗栏图标.md#portraits-03) | [portraits-03.png](source/portraits-03.png) | [portraits-03.json](source/portraits-03.json) | 16 | 129,032 |
| [节肢动物与史前伙伴](source/战斗栏图标.md#portraits-04) | [portraits-04.png](source/portraits-04.png) | [portraits-04.json](source/portraits-04.json) | 16 | 125,886 |
| [海陆伙伴](source/战斗栏图标.md#portraits-05) | [portraits-05.png](source/portraits-05.png) | [portraits-05.json](source/portraits-05.json) | 16 | 127,064 |
| [古生物与大型兽类](source/战斗栏图标.md#portraits-06) | [portraits-06.png](source/portraits-06.png) | [portraits-06.json](source/portraits-06.json) | 16 | 126,252 |
| [龙类与珍稀伙伴](source/战斗栏图标.md#portraits-07) | [portraits-07.png](source/portraits-07.png) | [portraits-07.json](source/portraits-07.json) | 16 | 122,160 |
| [海陆动物与魔宠](source/战斗栏图标.md#portraits-08) | [portraits-08.png](source/portraits-08.png) | [portraits-08.json](source/portraits-08.json) | 16 | 128,372 |
| [魔宠、异植与构装体](source/战斗栏图标.md#portraits-09) | [portraits-09.png](source/portraits-09.png) | [portraits-09.json](source/portraits-09.json) | 16 | 127,842 |
| [额外预设、现代枪械与常用动作](source/战斗栏图标.md#field-01) | [field-01.png](source/field-01.png) | [field-01.json](source/field-01.json) | 16 | 120,848 |

## 为已有图标添加用途

先查 `index.json` 中的 `resources` 和 `icons`。找到合适的图标，打开对应图集的 JSON，在该格的 `uses` 数组末尾添加一条记录。无需复制 WebP。下例摘自第一组的 `cells`。

```json
{
  "2-1": {
    "iconId": "herbal-bandage",
    "label": "草药绷带",
    "path": "pf1e/skills/heal.webp",
    "uses": [
      { "name": "医疗", "rulesetId": "pf1e", "category": "skills", "id": "heal", "aliases": ["医术"] },
      { "name": "医学", "rulesetId": "infinite-horror", "category": "skills", "id": "medicine", "alternate": true }
    ]
  }
}
```

- **一图多用**　同一格可以登记多套规则，也可以同时登记技能 `skills`、法术 `spells` 和专长 `features`。用实际规则包的名称与编号。新条目不写 `alternate` 就将该格设为默认图。一枚图可同时成为多项资源的默认图。
- **一项多图**　每个条目在所有图集中只能有一个默认图。其他合适的格子写 `"alternate": true`。例如无限恐怖的「医学」已用 3-4 的急救箱作默认图，2-1 的绷带为备选。
- **搜索与显示**　`name` 是条目正式名称，`aliases` 是可选搜索词。`rulesetNames` 可给规则编号加显示名。修改译名不会改变条目编号。新规则正式接入前不猜测它的编号或公式。
- **兼容旧编号**　在条目上用 `legacyIds` 登记同一规则和类型下的旧编号。例如 `disableDevice` 的旧编号为 `disable_device`。导入时拒绝占用现有编号或将同一旧编号指向不同条目。兼容编号不会在列表中生成额外技能。

## 登记新图集

1. 按批次命名，例如 `source/spells-01.png` 和 `source/spells-01.json`。图集名与 `iconId` 可用英文字母、数字、连字符及下划线，以字母或数字开头。每枚图使用唯一、可长期沿用的 `iconId`。
2. 使用 `schemaVersion` 1，`grid` 填 `{"rows":4,"columns":4}`。从左上角 `1-1` 横向到 `1-4`，再从 `2-1` 排至右下角 `4-4`。每格都要列出，空格填 `null`，其余填图标编号、图案名称 `label` 和关联列表 `uses`。
3. 默认按等距网格居中取方形区域，边缘内收防串图。若接缝有偏移，可像第一组那样给出四列起点 `x`、四行起点 `y` 和边长 `side`，单位为原图像素。第一组明确写 `path` 以保留既有路径。新图省略它时默认存到 `shared/<iconId>.webp`。
4. 在仓库根目录运行下面的命令。写入时只对缺图或缺少原索引的文件调用本机浏览器核对或导出。修改关联不会重新绘制、转码或复制已登记的图标。

```powershell
node scripts/index-ui-icons.mjs --write
node scripts/index-ui-icons.mjs --check
```

`--check` 只读核验来源、坐标、关联、路径、内容摘要和 128 × 128 WebP 尺寸。导入使用本机 Chrome，可通过 `CHROME_PATH` 指定浏览器。发现已有图片和来源不一致时保留原件。如需换图，给新版本指定独立输出路径。

## 程序查图

- 由条目找图。用 `resources["pf1e/skills/heal"]` 得到 `iconId` 和 `alternatives`，再到 `icons` 按 `iconId` 取文件路径。同一图标只存一份。
- 兼容旧记录。先按 `legacyKeys[key] ?? key` 解析资源编号，再查询 `resources`。离线脚本可用 `findUiIcon(index, { rulesetId: 'pf1e', category: 'skills', id: 'sense_motive' })` 找到察言观色。此函数来自入库脚本，浏览器端只需使用生成的索引数据。
- 由图找条目。用 `icons` 中的 `batch` 与 `cell` 定位原图位置，`keys` 列出所有相关条目。原有单条目的平铺字段保留用于兼容，完整对应关系以 `keys` 与 `resources` 为准。
- 只编辑源 JSON，不手改生成的 `index.json`。用[规则包构建脚本](../../scripts/build-ruleset.mjs)按规则收录成品及文字索引。包内引用为 `icon.<category>.<id>`。不分发制作原图、提示词和审稿页。
- 合集库按需查找图标和同图关联。可以用「医术」搜到 PF1e 的「医疗」。备选关联不覆盖默认图。`family: true` 的条目只将名称与别名加入对应图标的搜索词，不将同职业的整套授予项列为相近用途。例如搜「弩手」能看到战士徽章，规则卡不会把这两项称为同一能力。选图器每页 60 枚，保留自选图和还原默认图入口。后续安排见[开发计划](../../文档/v4.3.0界面与全资源图标计划.md)。
