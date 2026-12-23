# 盘点、分包与回读

在本技能目录运行以下 PowerShell 命令。使用 Python 3.11+ 与 Node.js 24，脚本不依赖第三方库。将 `$repo` 设为可信 RPGmap 源码根目录。工具会从该目录加载实际的交换格式和本地服务模块，不能把下载的资料目录当作源码目录。示例按 RPGmap v4.0.0 验证。

```powershell
$repo = 'D:\work\RPGmap'
$work = Join-Path ([IO.Path]::GetTempPath()) ('rules-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work | Out-Null

python scripts/inventory.py assets/example/source --out "$work/book.json"
node scripts/packs.mjs build assets/example/records.json --repo $repo --ruleset cloudport-demo --inventory "$work/book.json" --out "$work/packs" --strict
node scripts/packs.mjs audit "$work/packs/manifest.json" --repo $repo --ruleset cloudport-demo --inventory "$work/book.json" --strict --roundtrip
```

预期为 4 包、4 条记录、1 份职业施法进度，`checks` 为空，`roundtrip` 为 `passed`。示例规则由工具自拟，`builtInRuleset` 为 false。样例原文和与之对应的[结构化数据](../assets/example/records.json)均已提供。扫描不会直接编写结构化内容。

## 盘点新版

```powershell
python scripts/inventory.py "D:\books\edition2" --previous "$work/book.json" --out "$work/book-v2.json"
```

- 输入可以是单个文件或目录。输出文件须全新、父目录已存在、位于来源树外。大文件也会完整计算 SHA-256。标题和编码取自前 256 KiB，HHC、HHK 索引各读至多 8 MiB。索引缩短、编码未知和跳过链接等情况见 `warnings`。
- 对公开格式的静态文本可直接编写提取器。CHM 原件只计算指纹，另用可信工具把静态内容提取到新目录并重新盘点。PDF、DOCX 等容器要先另做页面或段落提取，保存原文件和页码对应关系。
- 按相对路径、内容指纹和解析器版本复用上次结果。看 `files[].status` 和 `deleted`。变化的索引、共享职业法表或映射规则可能影响未变化的正文页。应重算受影响的关联，再把新旧结果合并成完整一版。相同字节的文件可能有不同出处，保留 `duplicateOf` 的指向。
- 两次核对同一本书时，输入根目录要对应同一级路径。索引会重读以更新标题。只有标题与编码等元数据由此脚本缓存，具体条目缓存由新书提取器维护。

## 做第一份包

顶层使用 `rulesetId`、`packId` 前缀、`name`、`version` 和 `categories`。需要可复现的文件摘要时固定 `generatedAt` 为这一版的 ISO 日期，并稳定排列条目。每一类下放条目数组。可用分类由源码的 `COMPENDIUM_PACK_CATEGORIES` 决定。生成时使用明确分类，现成混合包可直接审计。

每项用非空的 `id`、`name`。新 ID 优先从稳定的原书编号生成，避免把译名或排序号当唯一标识。旧 ID 保留映射。记录 `sourceFile` 相对路径和 `sourceAnchor`，也可填写 `sourceSha256` 供比对。外层包的 `spells` 与单个法术的 `category: "spell"` 用途不同。新书的特性、专长可整理到 `features`，在子类型中保留差异。使用项目已有角色模型时依据目标规则集的构造函数和测试，勿把其他职业的数值直接套用。

工具按服务端序列化后的字节数拆包，v4.0.0 的上限是 8 MiB。可用 `--max-bytes 65536` 测试更小的分包。单条超限时保留原始记录，另存长文及可定位的引用。不要静默截断。生成前检查整批数据，`--out` 必须是尚不存在的目录。清单记录实际文件、条数、分包 ID 和各包摘要。清单用于审核，导入时选择各个数据包 JSON。

## 看懂检查结果

- `audit` 接受单包或清单。规则集不符、重复 ID、非法路径、清单计数或摘要不符、单包过大均以非零状态退出。风险提示计入 `checks`，仅展示前 20 例。加 `--strict` 会把提示也转为失败，构建时不写输出。
- `noSourceFile` 表示未记录相对来源文件。项目手写预设、自建功能和去除个人资料的内置条目可能有意省略此字段。`unknownSource` 或 `sourceChanged` 需要检查清单版本与文件指纹。`unresolvedBaseClass`、`unresolvedSpellList` 要结合完整的同规则集包复查，单独检查扩展包可能缺少它依赖的基础数据。
- `--roundtrip` 在新建临时目录中用真实服务端存储类导入，另建读端逐页检索全部 ID，并验证另一个规则集检索不到它们。结束后移除该测试目录。此测试不访问玩家存档。它只覆盖本批提交的包。内置资料的登记状态看 `builtInRuleset`，玩法和联机验收另做。
- 原书清单可能含私人文件名和标题。对外提供摘要前先检查内容，保留个人资料的本机副本。
