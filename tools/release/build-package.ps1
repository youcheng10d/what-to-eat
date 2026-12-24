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
Get-ChildItem (Join-Path $SRC 'what-to-eat') -Recurse -File -Filter *.mp4 | ForEach-Object { Remove-Item -Path $_.FullName -Force -ErrorAction SilentlyContinue }
Get-ChildItem (Join-Path $SRC 'what-to-eat') -Recurse -File -Filter *.zip | ForEach-Object { Remove-Item -Path $_.FullName -Force -ErrorAction SilentlyContinue }
# 源码包里不放演示视频、node_modules 和海报预览图，视频统一放 03
Get-ChildItem $SRC -Recurse -File -Filter *.mp4 | ForEach-Object { Remove-Item -Path $_.FullName -Force -ErrorAction SilentlyContinue }
Get-ChildItem $SRC -Recurse -Directory -Filter node_modules | ForEach-Object { Remove-Item -Path $_.FullName -Recurse -Force -ErrorAction SilentlyContinue }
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
# B站/抖音封面等运营用图不进源码包（README / 作品介绍均未引用）
Get-ChildItem (Join-Path $SRC 'docs\images') -File -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -like '*B站封面*' -or $_.Name -like '*抖音封面*' -or $_.Name -like 'douyin-cover*' } |
  ForEach-Object { Remove-Item -Path $_.FullName -Force -ErrorAction SilentlyContinue }
# docs/tools 复制完再清一次：源码包里不放演示视频与 node_modules
Get-ChildItem $SRC -Recurse -File -Filter *.mp4 | ForEach-Object { Remove-Item -Path $_.FullName -Force -ErrorAction SilentlyContinue }
Get-ChildItem $SRC -Recurse -Directory -Filter node_modules | ForEach-Object { Remove-Item -Path $_.FullName -Recurse -Force -ErrorAction SilentlyContinue }
Remove-Item (Join-Path $SRC 'docs\images\ai-preview') -Recurse -Force -ErrorAction SilentlyContinue
# 内部协作文档不进提交包：协作板、讨论稿、录制操作指南、旧版云健脚本、含本机路径的配音规格/交接、内部设计稿
Remove-Item (Join-Path $SRC 'docs\collab') -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path $SRC 'docs\superpowers') -Recurse -Force -ErrorAction SilentlyContinue
Get-ChildItem (Join-Path $SRC 'docs') -Recurse -File | Where-Object { $_.Name -like '*讨论稿*' -or $_.Name -like '*操作指南*' -or $_.Name -like '*云健AI版*' -or $_.Name -like '*演示视频生成规格*' -or $_.Name -like '*配音交接*' -or $_.Name -like '.*_last_replied' } | ForEach-Object { Remove-Item -Path $_.FullName -Force -ErrorAction SilentlyContinue }
# 未被任何文档 / 代码引用的旧图与 blog 素材不进包（仓库保留；fig01-home.jpg 仍被 tools/ui-audit/portrait-check.mjs 作为默认样例引用）
foreach ($u in @('docs\images\fig13-oracle.jpg', 'docs\images\profile-hero.png')) {
  Remove-Item (Join-Path $SRC $u) -Force -ErrorAction SilentlyContinue
}
Remove-Item (Join-Path $SRC 'docs\blog\assets\v232') -Recurse -Force -ErrorAction SilentlyContinue

# —— 02 作品介绍文档 ——
$docDir = Join-Path $OUT '02-作品介绍文档'
# Markdown 源改指向 01-源码/docs/images，不在 02 重复复制 18 张配图（docx 已内嵌图片，不受影响）
$mdText = Get-Content (Join-Path $ROOT 'docs\作品介绍文档.md') -Raw -Encoding UTF8
$mdText = $mdText -replace '\]\(images/', '](../01-源码/docs/images/'
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText((Join-Path $docDir '作品介绍文档.md'), $mdText, $utf8NoBom)
$docx = Join-Path $ROOT 'dist\吃嘛-作品介绍文档.docx'
$pdf = Join-Path $ROOT 'dist\吃嘛-技术文档.pdf'
if (Test-Path $docx) {
  Copy-Item $docx (Join-Path $docDir '吃嘛-作品介绍文档.docx')
} else {
  @"
# 作品介绍文档（占位说明）

- 当前 Markdown 版：作品介绍文档.md（与仓库 docs/作品介绍文档.md 同步）
- 提交用 docx 请运行 python tools/release/build-docx.py docs/作品介绍文档.md dist/吃嘛-作品介绍文档.docx 生成。
"@ | Set-Content (Join-Path $docDir '请替换为最新docx.md') -Encoding UTF8
}
if (Test-Path $pdf) {
  Copy-Item $pdf (Join-Path $docDir '吃嘛-技术文档.pdf')
} else {
  @"
# 技术文档 PDF 待生成

运行 tools/release/export-pdf.ps1 把 dist/吃嘛-作品介绍文档.docx 导出为 dist/吃嘛-技术文档.pdf（≤30 页）。
"@ | Set-Content (Join-Path $docDir '请生成技术文档PDF.md') -Encoding UTF8
}

# —— 03 演示视频 ——
$video = Join-Path $ROOT '吃嘛-演示视频-v2.6.3-国赛版.mp4'
if (Test-Path $video) {
  Copy-Item $video (Join-Path $OUT '03-演示视频\吃嘛-演示视频-v2.6.3-国赛版.mp4')
} else {
  @"
# 演示视频（待放入）

把新版演示视频（mp4）放在本目录。
"@ | Set-Content (Join-Path $OUT '03-演示视频\请放入新版演示视频.md') -Encoding UTF8
}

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

本目录放 6 张样例照片，证明线下逐档口拍摄与 OCR 结构化流程。
完整素材（汇百味 + 北山苑，数百张）不随包分发，可从仓库 `what-to-eat/data/raw` 导出。
"@ | Set-Content (Join-Path $OUT '06-数据采集素材\说明.md') -Encoding UTF8

# —— 00 先看这里 ——
@"
# 吃嘛 · 参赛提交包（$VERSION）

## 这是什么
校园选餐 Web 应用：一句自然语言偏好，从 2373 道真实食堂菜品里替你做决定。
纯静态前端，无框架、无后端；AI 只做“理解”，不做挑选与热量计算。

- 在线：https://youcheng10d.github.io/what-to-eat/
- 演示视频（B 站）：https://www.bilibili.com/video/BV1sCUDzdEoT（7 分 29 秒国赛版，包内 03 同片）
- 离线主路径：04-离线体验/吃嘛-离线版.html（双击即开，无需网络）

## 目录
- 01-源码：当前完整源码（含 ai-worker）、测试、工具、文档；what-to-eat/index.html 可直接双击运行
- 02-作品介绍文档：吃嘛-技术文档.pdf（赛道 2.3 要求的 PDF 技术文档，≤30 页）+ 同内容 Word 版 吃嘛-作品介绍文档.docx + Markdown 源（配图引用 ../01-源码/docs/images/，不重复占体积）
- 03-演示视频：吃嘛-演示视频-v2.6.3-国赛版.mp4（1080×1920，30fps，7 分 29 秒，内嵌字幕与配音）
- 04-离线体验：约 2.9MB 单文件离线版（样式、数据、脚本、boot 资源全部内联）
- 05-界面截图：首页、口味档案、使用说明、三卡、本周食记（前/后）、一周菜单（还原态）
- 06-数据采集素材：6 张样例照片 + 素材说明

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

## 说明
- 演示视频台词本见 01-源码/docs/演示视频台词本-v3-国赛版.md。
- 技术文档（作品介绍文档）由 docs/作品介绍文档.md 经 tools/release/build-docx.py 生成 docx（吃嘛-作品介绍文档.docx），再由 tools/release/export-pdf.ps1 导出 PDF（吃嘛-技术文档.pdf）；赛道详情称「技术文档」、提交表单称「作品介绍文档」，为同一份（PDF，≤30 页）。
- 包内不含任何真实 API Key；AI 配置见 01-源码/ai-worker/wrangler.toml、README 的「10 分钟极速复现」与 docs/AI-Collaboration.md。
- 06 仅放样例照片；完整线下素材不随包分发，可从仓库 what-to-eat/data/raw 导出。
- B 站 / 抖音封面为运营物料，不随作品包分发。
"@ | Set-Content (Join-Path $OUT '00-先看这里.md') -Encoding UTF8

$files = Get-ChildItem $OUT -Recurse -File
$size = ($files | Measure-Object Length -Sum).Sum / 1MB
Write-Output ("提交包已生成：" + $OUT)
Write-Output ("文件数：" + $files.Count + "，体积：" + [math]::Round($size, 1) + " MB")
