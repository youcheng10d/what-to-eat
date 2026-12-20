# 重建参赛提交包：powershell -File tools/release/build-package.ps1
# 只打包运行与评审需要的文件，排除 data/raw、压缩包、测试产物和未跟踪目录。
$ErrorActionPreference = 'Stop'
$ROOT = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$OUT = Join-Path $ROOT '吃嘛-参赛提交包-v2.6.3'
$VERSION = 'v2.6.3 / build 20261220-a'

if (Test-Path $OUT) { Remove-Item $OUT -Recurse -Force }
$dirs = @('01-源码', '02-作品介绍文档', '03-演示视频', '04-离线体验', '05-界面截图', '06-数据采集素材')
foreach ($d in $dirs) { New-Item -ItemType Directory -Force (Join-Path $OUT $d) | Out-Null }

# —— 01 源码 ——
$SRC = Join-Path $OUT '01-源码'
Copy-Item (Join-Path $ROOT 'what-to-eat') (Join-Path $SRC 'what-to-eat') -Recurse
Remove-Item (Join-Path $SRC 'what-to-eat\data\raw') -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path $SRC 'what-to-eat\original') -Recurse -Force -ErrorAction SilentlyContinue
Get-ChildItem (Join-Path $SRC 'what-to-eat') -Recurse -File -Filter *.mp4 | Remove-Item -Force -ErrorAction SilentlyContinue
Get-ChildItem (Join-Path $SRC 'what-to-eat') -Recurse -File -Filter *.zip | Remove-Item -Force -ErrorAction SilentlyContinue
# 源码包里不放演示视频、node_modules 和海报预览图，视频统一放 03
Get-ChildItem $SRC -Recurse -File -Filter *.mp4 | Remove-Item -Force -ErrorAction SilentlyContinue
Get-ChildItem $SRC -Recurse -Directory -Filter node_modules | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path $SRC 'docs\images\ai-preview') -Recurse -Force -ErrorAction SilentlyContinue

foreach ($f in @('README.md', 'LICENSE', 'CONTRIBUTING.md')) {
  Copy-Item (Join-Path $ROOT $f) (Join-Path $SRC $f)
}
Copy-Item (Join-Path $ROOT 'tests') (Join-Path $SRC 'tests') -Recurse
Copy-Item (Join-Path $ROOT 'tools') (Join-Path $SRC 'tools') -Recurse
Remove-Item (Join-Path $SRC 'tools\staging') -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path $SRC 'tools\oracle-lab') -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path $SRC 'tools\ui-audit\report') -Recurse -Force -ErrorAction SilentlyContinue
Copy-Item (Join-Path $ROOT '.github\workflows') (Join-Path $SRC '.github\workflows') -Recurse
Copy-Item (Join-Path $ROOT '.github\ISSUE_TEMPLATE') (Join-Path $SRC '.github\ISSUE_TEMPLATE') -Recurse
# Worker 源码（只放 index.js 与 wrangler.toml，不含 .dev.vars / .wrangler 等本地密钥与缓存）
$AW = Join-Path $SRC 'ai-worker'
New-Item -ItemType Directory -Force $AW | Out-Null
Copy-Item (Join-Path $ROOT 'ai-worker\index.js') $AW
Copy-Item (Join-Path $ROOT 'ai-worker\wrangler.toml') $AW

# —— 文档 ——
Copy-Item (Join-Path $ROOT 'docs') (Join-Path $SRC 'docs') -Recurse
# 只保留 README / 作品介绍引用的图，去掉抖音封面等大图
$bigCovers = @('_ai-bg-cover.png', 'cover-douyin.png', 'douyin-cover-3x4.png', 'douyin-cover-v1.png',
  'poster-zine-dish.jpg', 'poster-zine-dish-close.jpg', '吃嘛-抖音封面.png', '吃嘛-抖音封面-3x4.png',
  '吃嘛-抖音封面-9x16.png', '吃嘛-抖音封面-备选.png', '吃嘛-抖音封面-印章版.png')
foreach ($img in $bigCovers) {
  Remove-Item (Join-Path $SRC ('docs\images\' + $img)) -Force -ErrorAction SilentlyContinue
}
# docs/tools 复制完再清一次：源码包里不放演示视频与 node_modules
Get-ChildItem $SRC -Recurse -File -Filter *.mp4 | Remove-Item -Force -ErrorAction SilentlyContinue
Get-ChildItem $SRC -Recurse -Directory -Filter node_modules | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path $SRC 'docs\images\ai-preview') -Recurse -Force -ErrorAction SilentlyContinue
# 讨论稿与录制操作指南是内部协作文档，不进提交包
Get-ChildItem (Join-Path $SRC 'docs') -Recurse -File | Where-Object { $_.Name -like '*讨论稿*' -or $_.Name -like '*操作指南*' } | Remove-Item -Force -ErrorAction SilentlyContinue
Copy-Item (Join-Path $ROOT 'docs\作品介绍文档.md') (Join-Path $OUT '02-作品介绍文档\作品介绍文档.md')
@"
# 作品介绍文档（占位说明）

- 当前 Markdown 版：作品介绍文档.md（与仓库 docs/作品介绍文档.md 同步）
- 提交用 docx 请按此 Markdown 重新导出，并确认文中的版本号、导航名称、探索玩法截图已更新。
"@ | Set-Content (Join-Path $OUT '02-作品介绍文档\请替换为最新docx.md') -Encoding UTF8
@"
# 演示视频（待放入）

把新版演示视频（mp4）放在本目录，建议 3 分钟内，顺序：
推荐 → 三卡 → 营养算式 → 罗盘 → 淘汰赛 → 本周食记 → 一周菜单 → 双击离线包。
"@ | Set-Content (Join-Path $OUT '03-演示视频\请放入新版演示视频.md') -Encoding UTF8

# —— 04 离线体验 ——
Copy-Item (Join-Path $ROOT 'dist\吃嘛-离线版.html') (Join-Path $OUT '04-离线体验\吃嘛-离线版.html')

# —— 05 界面截图 ——
$shots = @('home-375.png', 'profile-375.png', 'diary-after-go.png', 'menu-restored.png',
  'three-card-200.png', 'help-375-fixed.png', 'diary-before-go.png')
foreach ($s in $shots) {
  $p = Join-Path $ROOT ('dogfood-output-2\screenshots\' + $s)
  if (Test-Path $p) { Copy-Item $p (Join-Path $OUT ('05-界面截图\' + $s)) }
}

# —— 06 数据采集素材（样例，完整素材沿用旧包） ——
$photoDir = Join-Path $ROOT '吃嘛-参赛提交包\04-数据采集素材\2楼汇百味餐厅'
if (Test-Path $photoDir) {
  Get-ChildItem $photoDir -File | Select-Object -First 6 | Copy-Item -Destination (Join-Path $OUT '06-数据采集素材')
}
@"
# 数据采集素材说明

本目录只放 6 张样例照片，证明线下逐档口拍摄与 OCR 结构化流程。
完整素材（汇百味 + 北山苑，数百张）沿用旧包 `吃嘛-参赛提交包\04-数据采集素材`，
或从仓库 `what-to-eat/data/raw` 重新导出。
"@ | Set-Content (Join-Path $OUT '06-数据采集素材\说明.md') -Encoding UTF8

# —— 00 先看这里 ——
@"
# 吃嘛 · 参赛提交包（$VERSION）

## 这是什么
校园选餐 Web 应用：一句自然语言偏好，从 2373 道真实食堂菜品里替你做决定。
纯静态前端，无框架、无后端；AI 只做“理解”，不做挑选与热量计算。

- 在线：https://youcheng10d.github.io/what-to-eat/
- 离线主路径：04-离线体验/吃嘛-离线版.html（双击即开，无需网络）

## 目录
- 01-源码：当前完整源码（含 ai-worker）、测试、工具、文档；what-to-eat/index.html 可直接双击运行
- 02-作品介绍文档：Markdown 版 + docx 占位说明（需重新导出）
- 03-演示视频：待放入新版 mp4
- 04-离线体验：约 2.3MB 单文件离线版
- 05-界面截图：375/390 首屏、食记、菜单、三卡、帮助
- 06-数据采集素材：6 张样例 + 完整素材说明

## 本版重点（$VERSION）
- 档口直达：输入档口名（完整名或唯一前缀）提示已选档口，只推荐该档口菜品；其他条件照常放宽
- 罗盘：在线直等 AI 解签并显示已等秒数；解签换 DeepSeek-V4.1-Flash（端到端约 2–4 秒）；Worker 多 Key 轮转 + 429 并发对冲，前端 502 重试
- 冲突提示按输入实际先后输出；数据仍为 2373 道 / 65 档口
- Pages 部署：升级 v5 动作、排队不取消、重跑清理重复产物、自动重试 2 次
- 顶部导航：推荐页 / 探索页；探索页：食堂罗盘、淘汰赛（3/5/7 + 守擂）、本周食记、一周菜单
- Pro / Flash 双版本、12 个 Node 测试、CI 13 步、离线包

## 验收
``````bash
node tests/recommend.test.mjs
node tests/smoke.test.mjs
node tests/golden.test.mjs
node tests/flavor-matrix.mjs
node tests/mutation.mjs
node tests/edition.test.mjs
node tests/integration.test.mjs
node tests/reason-consistency.mjs
node tests/nutrition-gate.mjs
node tests/ai-health.mjs
node tests/data-lint.mjs
node tests/parse-intent.mjs
``````

## 仍需替换
1. 02 的 docx：按 Markdown 重新导出
2. 03 的视频：按新功能重录
3. 06 的完整照片：如评委会要求完整素材，从旧包复制
"@ | Set-Content (Join-Path $OUT '00-先看这里.md') -Encoding UTF8

$files = Get-ChildItem $OUT -Recurse -File
$size = ($files | Measure-Object Length -Sum).Sum / 1MB
Write-Output ("提交包已生成：" + $OUT)
Write-Output ("文件数：" + $files.Count + "，体积：" + [math]::Round($size, 1) + " MB")
