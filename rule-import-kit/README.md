# RPGmap 规则书导入工具包

[下载工具包 v1.0](https://github.com/Xlking152/RPGmap/raw/refs/heads/tools/rpgmap-import-rules/rule-import-kit/RPGmap-rules-toolkit-v1.0.zip) · [技能入口](rpgmap-import-rules/SKILL.md) · [命令与数据格式](rpgmap-import-rules/references/usage.md) · [规则接入检查表](rpgmap-import-rules/references/integration.md)

这套工具给 RPGmap 的规则维护者使用。可以让 Codex 阅读 `rpgmap-import-rules/SKILL.md` 后协助接入新书，也可以直接在终端运行两个脚本。解压即可使用，无需安装技能。

## PF1e 技能卡与角色卡联动交接

[v4.0.0 实测报告](pf1e-v4.0.0/README.md) · [后续开发建议](pf1e-v4.0.0/README.md#建议开发顺序) · [下载报告与 3 份 JSON 样例](https://github.com/Xlking152/RPGmap/raw/refs/heads/tools/rpgmap-import-rules/rule-import-kit/pf1e-v4.0.0/RPGmap-PF1e-card-tests-v4.0.0.zip)

报告记录了被动加值、法术消耗和实际扣血结果，列出了公式解析与批量更新中的已知问题。样例含 4 张动作卡、2 个被动专长和 2 张法师动作卡。请按报告中的步骤在测试数据目录复现，法师动作会消耗法术位。

## 先用示例走一遍

准备 Python 3.11 或更高版本、Node.js 24 和可信的 [RPGmap v4.0.0 源码](https://github.com/Xlking152/RPGmap/tree/v4.0.0)。扫描脚本可单独运行。分包脚本会读取源码中的交换格式和存储模块，不依赖正在运行的游戏。

在解压后的本说明所在目录打开 PowerShell。若使用完整工具分支，`$repo` 可设为上一级仓库根目录。只下载了工具压缩包时，请把第一行改为本地源码路径。

```powershell
$repo = (Resolve-Path 'D:\work\RPGmap').Path
$work = Join-Path ([IO.Path]::GetTempPath()) ('rpgmap-demo-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work | Out-Null
python ./rpgmap-import-rules/scripts/inventory.py ./rpgmap-import-rules/assets/example/source --out "$work/book.json"
node ./rpgmap-import-rules/scripts/packs.mjs build ./rpgmap-import-rules/assets/example/records.json --repo $repo --ruleset cloudport-demo --inventory "$work/book.json" --out "$work/packs" --strict
node ./rpgmap-import-rules/scripts/packs.mjs audit "$work/packs/manifest.json" --repo $repo --ruleset cloudport-demo --inventory "$work/book.json" --strict --roundtrip
```

看到 `"roundtrip": "passed"`、4 个包、4 个条目和 1 份施法进度就跑通了。示例是虚构的“云港小队”，`builtInRuleset` 为 false 符合预期。脚本在临时目录测试导入、重新加载、检索和隔离，不接触正在使用的世界。

## 换成下一本书

1. **盘点来源**　用 `inventory.py` 处理来源目录。再次导入同一本书时用 `--previous` 指向旧清单，先看新增、修改、删除、重复和异常编码。CHM 原件可记录指纹，正文要先静态解包。
2. **适配版式**　对照[示例原文](rpgmap-import-rules/assets/example/source/demo.md)与[结构化数据](rpgmap-import-rules/assets/example/records.json)，把新书的字段和特殊规则映射到同一输入结构。新书的正文提取器和玩法实现需要按实际规则编写。保留稳定编号和相对来源路径。
3. **分包与验证**　运行 `build` 和 `audit --roundtrip`。程序按目标版本的字节上限分包，并检查规则集、编号、文件摘要和职业关联。检查单个扩展包时，引用基础职业的提示应结合全套资料判断。
4. **接入游戏**　已有规则集可在备份后导入分包 JSON，清单文件不作为合集包导入。全新规则集还需注册角色模型、检定和服务端结算入口。参照接入检查表处理升级、撤销、MCP 和联机权限。

## 交给 Codex 的任务示例

> 请读取 rpgmap-import-rules/SKILL.md。我的目标规则集是〈名称和版本〉，源码在〈目录〉，新书在〈目录〉，旧清单在〈可选路径〉。请先比较来源，保留旧 ID，按本书的职业、法表和例外规则制作小样。通过回读后再生成全套本地包，列出未匹配条目、需要人工确认的规则和测试结果。

工具包只包含脚本、中文说明和自拟样例。原书、翻译、审计清单及存档由维护者本地管理。
