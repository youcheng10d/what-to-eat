# 吃嘛 · 移动端食堂菜品智能推荐

[![CI](https://github.com/youcheng10d/what-to-eat/actions/workflows/ci.yml/badge.svg)](https://github.com/youcheng10d/what-to-eat/actions/workflows/ci.yml)
[![Deploy Pages](https://github.com/youcheng10d/what-to-eat/actions/workflows/pages.yml/badge.svg)](https://github.com/youcheng10d/what-to-eat/actions/workflows/pages.yml)
[![Release](https://img.shields.io/github/v/release/youcheng10d/what-to-eat?label=release&color=f76707)](https://github.com/youcheng10d/what-to-eat/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

<p align="center">
  <img src="docs/images/readme-hero.png" alt="吃嘛 · 说一句偏好，替你把今天这顿定了" width="100%">
</p>

**在线体验：<https://youcheng10d.github.io/what-to-eat/>**（手机浏览器打开效果最佳）
**Flash：<https://youcheng10d.github.io/what-to-eat/flash/>**（无 AI，纯规则引擎）
**AI 协作记录：[docs/AI-Collaboration.md](docs/AI-Collaboration.md)**（每次迭代的人机分工、Prompt 与返工记录）

v2.6.2 （全国计算机应用能力与数字素养大赛 & 第九届传智杯 AI 创新应用挑战赛参赛作品） · What to Eat

> 说一句偏好，替你把“今天吃啥”这顿定了。

“吃嘛”是一款面向大学生的移动端 Web 应用，用来解决每天最烧脑的终极问题——这么多档口和菜，到底吃什么？你写下自己的饮食偏好（例如“减肥、预算 15 元、不想吃辣”），点一下“替我决定！”，它就会从菜品库里筛出一道最合适的菜，并告诉你去哪个食堂、哪个档口。

名字来自初中好友的口头禅“嘛？”——他没听清或没听懂时，就回这一个字，意思是“什么”。

当前版本 v2.6.2：接入 AI，但只让它做「理解」，不做「挑选」也不做「计算」；2373 道菜的营养克数已在构建期预计算，运行时不依赖网络。同一仓库里同时维护 Flash（无 AI）与 Pro（AI 版）两个可运行版本。v2.5.1 做演示打磨，v2.5.2 把全库热量提前算完，v2.6.0 把顶部收成「推荐页 / 探索页」并上线四种探索玩法，v2.6.1 处理热量硬上限、小屏、焦点与发布，v2.6.2 按一位全栈开发者的体验报告修完 3 个 P0 与 7 个 P1；P0-3 改为健康探测 + 秒级降级，Worker 自有域名绑定待做。

- **AI 营养拆解**：构建期让模型多轮拆解取共识，运行时零网络；克数按食堂单份体检，热量由 126 条《中国食物成分表》逐项相乘，算式可展开逐行复核。**带置信度门禁**：多轮不一致、菜名主料没拆出来、套餐缺蛋白的条目标「低置信 · 仅供参考」，不进任何热量池（当前高置信 1056/2373 = 44.5%）；
- **拍照问诊**：照片 → 可见状态标签 → 硬约束 → 池内推荐，标签用户可改可删；
- **食堂罗盘**：任意荒诞输入 → 签文 + 约束 → 由 `hash(原话 + 日期)` 决定落点，同句同日结果固定；
- **探索玩法**：顶部只留「推荐页 / 探索页」两页。探索页里是罗盘、淘汰赛（全库随机抽签，3/5/7 人淘汰树 + 守擂）、本周食记（每日热量预算、按天补记与撤销、分享卡）、一周菜单（五天午餐一次排好，存住本周）；
- **断网可演**：无 AI 服务时自动降级为本地规则估算，界面明确标注来源，不假装是 AI。

推荐池为城科 2373 道 / 65 档口（已清洗掉加菜、配料、串串单串、营销话术，收敛了 200 条被两个来源重复录入的菜；本轮又删并 9 条同档口同价的重复套餐、把 55 条「其他」归类、给 49 条占位热量打上标记）。

---

## 两个版本

作品只能提交一个仓库，所以两个版本放在同一仓库的两个目录，各自独立访问：

| 版本 | 目录 | 线上地址 | 说明 |
| --- | --- | --- | --- |
| **Flash** v2.6.2 | `what-to-eat/flash/` | <https://youcheng10d.github.io/what-to-eat/flash/> | 无 AI，纯规则引擎；通用交互与 Pro 同步，不含 AI / 罗盘 / 拍照 |
| **Pro** v2.6.2 | `what-to-eat/` | <https://youcheng10d.github.io/what-to-eat/> | 同一份引擎与数据 + AI 理解层（营养预计算、拍照、罗盘） |

![Flash 与 Pro 首屏对比](docs/images/fig14-flash-pro.png)

*左边 Flash 是单页规则引擎，右边 Pro 顶部多了“推荐页 / 探索页”两页，罗盘与三个探索玩法都在第二页*

两个版本共用同一个版本号 v2.6.2。版本号一致不代表代码逐行一致：Pro 多 AI 层、拍照与罗盘，通用交互两版同步。

两者互不引用：Flash 目录里没有 `ai.js`、没有 AI 入口、没有摄像头调用、没有 Worker 地址。CI 里的 `tests/edition.test.mjs` 会逐项校验，任何一项被污染都会让流水线变红。

**同步方式**：通用逻辑（推荐引擎、数据、基础样式与交互）两版一起改，改完在 390 / 320 两种宽度回归；AI 专属功能（罗盘、拍照问诊、营养预计算）只改 Pro。`data/data.js` 两处必须保持逐字节一致，由 `edition.test.mjs` 兜底。

Flash 不是残版：完整推荐、口味档案、单卡/三卡、收藏悬浮窗与全部交互打磨都在。没有 AI 时它作为降级版本；Pro 的 AI 层出问题时，也可以用 `flash/` 覆盖根目录退回无 AI 版本。

---

## 背景

本项目为全国计算机应用能力与数字素养大赛 & 第九届传智杯 AI 创新应用挑战赛参赛作品，对应选题方向 ⑥“校园/垂直社区全栈 MVP 平台”。

形态是纯前端 + 静态数据：运行时零后端、零服务器、零框架；推荐数据与营养预计算都在构建期由脚本生成，前端只读静态文件。开发全程采用 AI 辅助编程，重点实践意图对齐、架构掌控与可复现演进。

### 关于“全栈”和“社区”的说明

- **服务端在 Worker，不在仓库里跑**：Cloudflare Worker 承担 AI 代理（`/nutrition`、`/portrait`、`/oracle`），前端只通过 `API.recommend` 一个契约取推荐；换成任何后端，只要实现同名接口即可，页面代码不用改。
- **数据端是构建期管线**：采集、清洗、去重、营养克数预计算都在 `tools/` 里完成，产物是静态 `data/*.js`，运行时零请求、零数据库。
- **社区指校园食堂这个垂直场景**：刻意不做账号、UGC、评论和地图社交，避免采集学生个人信息；把“社区”落在 2373 道真实菜品与 65 个档口的共享决策上。

---

## 版本进度

| 版本 | 内容 | 状态 |
| --- | --- | --- |
| v0.1 | 纯前端 MVP，50 道模拟菜品 | 已发布 |
| v1.0 | 接入“学府 e 生活”小程序接口，345 道真实菜品 | 已发布 |
| v1.1 | 线下逐档口拍照 OCR 录入 | 已发布 |
| v1.2 | 剔除商业街、推荐引擎重写，1055 道 / 47 档口 | 已发布 |
| v2.0 | 口味档案、正反馈、单卡与三卡、档口滑窗，1143 道 / 49 档口 | 已发布 |
| v2.1 | 推荐引擎修复：档口分层、面食判定、避雷档口、画像权重 | 已发布 |
| v2.1.1 | 补齐缺失档口与菜品，扩充至 1988 道 / 59 档口 | 已发布 |
| v2.1.2 | 采集脚本重写（两组在营状态 / 分页双保险 / 断点续采），全量重采 3033 道 / 65 档口 | 已发布 |
| v2.2.2 | 采集扩展到文理 e 生活（192 家店 / 8,355 道），城科复采校验脚本稳定性 | 已发布 |
| v2.3.2 | 口味改槽位制，63 组矩阵验收；数据清洗至 2582 道 / 65 档口 | 已发布 |
| v2.4.0 | AI 接入：营养拆解、拍照问诊、食堂罗盘；AI 只做理解不做挑选 | 已发布 |
| v2.4.1 | 称重计价按份换算，id 改内容哈希；2582 → 2382 道，重复收敛 198 组 | 已发布 |
| v2.5.0 | 一份代码两个版本：Flash / Pro 统一 v2.5.0，10 条断言；交互打磨、罗盘重写 | 已发布 |
| v2.5.1 | 演示打磨：启动页 A/C 与静态首帧、慢网兜底、罗盘 22 秒、四个只在第二个动作出现的 bug | 已上线 |
| v2.5.2 | 热量提前算：2382 道全量营养预计算、126 条成分表、份量体检与 7 处校正、运行时零网络 | 已上线 |
| v2.6.0 | 推荐页 / 探索页双导航；淘汰赛、本周食记、一周菜单上线，罗盘移入探索页，周边先修后下线 | 已上线 |
| v2.6.1 | 热量硬上限、食记一键出卡、375 小屏与焦点、发布脚本与发布包 | 已上线 |
| v2.6.2 | 外部评审修复：热量单一真源、置信度门禁、AI 健康探测与降级（自有域名待绑）、数据清洗（2382 → 2373）、意图解析与界面 | 当前版本 |

---

## 核心功能

| 功能 | 说明 | 状态 |
| --- | --- | --- |
| 偏好输入 | 自然语言输入，并提供快捷偏好标签 | 已完成 |
| 硬过滤 | 预算 / 热量 / 忌辣 / 荤素，不满足即出局 | 已完成 |
| 逐级放宽 | 热量 → 荤素 → 预算 → 忌辣，卡片明确提示放宽项 | 已完成 |
| 软打分 | 口味、品类、关键词，仅用于同池内排序 | 已完成 |
| 结果卡片 | 菜名、价格、卡路里估算、推荐理由、档口、楼层与食堂 | 已完成 |
| 换一个 | 复用当前偏好并排除已推荐过的菜 | 已完成 |
| 草稿保留 | 偏好存 localStorage，刷新不丢 | 已完成 |
| 口味档案 | 首次使用弹窗，本地存储，不做非黑即白选项 | v2.0 |
| 正反馈 | “就这个”只做正向记录，不因“换一个”扣分 | v2.0 |
| 多卡堆叠 | 单卡与三卡横滑，一组内强制不同档口 | v2.0 |
| 冲突处理 | 条件自相矛盾时实时提示，按后写优先裁决，可“两种都看看” | v2.0 |
| 试试新的 | 按陌生度优先推荐近期未出现过的档口 | v2.0 |
| 口味槽位 | 每张卡先定主角口味，多选口味按轮转分配，欠账制补探索位 | v2.3 |
| AI 营养拆解 | 构建期多轮共识 + 份量体检，运行时零网络；热量由成分表算出，算式可展开 | v2.5.2 |
| 拍照问诊 | 照片 → 状态标签 → 硬约束，标签可改可删，不做医疗诊断 | v2.4 |
| 食堂罗盘 | 荒诞输入 → 签文 + 约束 → seed 决定落点，与正经引擎分离；v2.6.0 起从顶部移入探索页 | v2.4 |
| 淘汰赛 | 全库 2373 道随机抽签，排除今日已吃与当前卡；3/5/7 人通用轮空淘汰树；守擂模式连胜计数 | v2.6.0 |
| 本周食记 | 点过的菜自动落一条；每日热量预算四档、超支提示、按天展开、删除撤销、今天补记、导出分享卡 | v2.6.0 |
| 一周菜单 | 周一到周五午餐一次排好，带总价 / 总热量 / 档口数；「按这周吃」存住本周，同周再开自动还原 | v2.6.0 |
| 断网降级 | 无 AI 服务时切本地规则估算，界面标注来源，不伪装 | v2.4 |
| 称重计价 | 牌面单价与每份估价分开存，卡片标注“元·估”，预算按份价过滤 | v2.4.1 |
| 版本隔离 | 同一仓库两个可运行版本，10 条断言防止 AI 代码混入 Flash | v2.5.0 |
| 收藏夹 | 可拖动悬浮窗、5 秒撤销、旧 id 自动归并，不会重复收藏 | v2.5.0 |
| 使用说明 | 按钮与玩法图解：Pro 8 条（含 AI 热量、换一个、罗盘、探索页），Flash 5 条 | v2.5.0 |

## 界面速览

| 首页 | 一键决定 | 冲突处理 | 口味档案 | AI 营养拆解 |
| --- | --- | --- | --- | --- |
| <img src="docs/images/fig18-home.png" width="170"> | <img src="docs/images/fig02-card.jpg" width="170"> | <img src="docs/images/fig04-verdict.jpg" width="170"> | <img src="docs/images/fig08-profile.jpg" width="170"> | <img src="docs/images/fig12-nutrition.jpg" width="170"> |

| 食堂罗盘 | 探索页 | 淘汰赛 | 本周食记 | 一周菜单 |
| --- | --- | --- | --- | --- |
| <img src="docs/images/fig19-oracle.png" width="170"> | <img src="docs/images/fig15-explore.png" width="170"> | <img src="docs/images/fig16-pk.png" width="170"> | <img src="docs/images/fig17-diary.png" width="170"> | <img src="docs/images/fig20-menu.png" width="170"> |

---

## 推荐流程

```
① 解析：预算 / 热量 / 忌辣 / 荤素 / 菜名关键词
② 硬过滤：不满足即出局；无解时逐级放宽并提示
③ 软打分：口味、品类、关键词 —— 只负责排序
④ 全池 softmax 抽样（T = 1.5）→ 档口滑窗限频 → 渲染卡片
```

设计原则：硬条件决定“能不能出现”，软偏好决定“谁排前面”。

AI 只接在两端，不进入中间的抽签环节：

```
输入侧：照片 → 可见状态标签 → 标签映射表 → 一句人话写进输入框
输出侧（构建期）：菜品 → 模型多轮拆解取共识 → 份量体检 → data/nutrition.js
运行时：直接按本地成分表相乘求和 → 展示算式与差额
```

模型不接触菜品池，也不接触热量计算。所以它既不会编出不存在的菜，也不会让同一道菜出现两个热量值。

---

## 数据来源

- 小程序接口：从“学府 e 生活”（api-order.lcsw.cn）抓取入驻档口菜单，作为线下数据的补充。脚本为 tools/collect-lcsw.ps1，token 有效期 3 小时，需在本地手动运行
- 线下实拍：逐档口拍菜单照片，多模态 OCR 结构化为 tools/staging/*.json，OCR 阶段覆盖汇百味、北山苑两个食堂的 49 个档口（合并后最终数据中 manual 来源为 48 个档口）
- 清洗合并：tools/build-manual.ps1 清洗 OCR 数据，tools/build-data.ps1 合并两路数据、去重并生成 data/data.js；tools/clean-data.mjs 再做一轮幂等清洗（菜名截断、同档口同价重复、营销词与旧热量、「其他」归类、占位热量标记），清洗后共 2373 道 / 65 个档口
- 已剔除：商业街门店（古茗、古春堂）与便利店，只保留食堂正餐档口

数据只取事实信息——菜名、价格、档口、品类、辣度、荤素——不含用户评论与个人信息。

---

## 数据处理与管线

数据在构建期生成，前端只读一份 JSON；同一份输入重建，结果一致。

```
小程序接口（LCSW） ─┐
                     ├─→ tools/build-data.ps1 → what-to-eat/data/data.js → 前端只读
线下实拍 OCR JSON ───┘
```

构建脚本做四件事：剔除加菜与配料条目、收敛两个来源的重复菜、把「元/50g」的称重单价换算成每份估价、用 `hash(档口|菜名)` 生成稳定 id。每一步都在本地可复跑，不依赖网络。

营养管线独立于菜品数据：

```
菜品 id ─→ tools/build-nutrition.mjs（每道 3 次拆解取共识）
        ─→ tools/nutrition-rules.mjs（油 / 糖 / 肉 / 主食份量体检）
        ─→ what-to-eat/data/nutrition.js → 运行时按成分表算热量
```

`tools/sanitize-nutrition.mjs` 可对已有结果做离线复检，不需要模型 Key。

---

## 技术实现

- 纯静态：HTML + CSS + 原生 JavaScript，零框架、无前端构建，双击 index.html 即可运行
- 数据层：mock.js 为 50 道模拟数据兜底，data/data.js 为真实菜品数据，前端优先读取后者
- 服务层：api.js 提供 API.recommend({ text, profile, feedback, excludeIds, recentStalls, mode, novelty }) 异步接口，签名与返回结构对齐未来后端
- AI 层：ai.js 是唯一的热量计算入口与 AI 调用闸门，负责预计算命中、缓存、超时、降级与来源标注；data/ingredients.js 是 126 条食材成分表，data/nutrition.js 是 2373 道菜构建期预计算结果
- 营养管线：tools/build-nutrition.mjs 多轮拆解取共识 → tools/nutrition-rules.mjs 份量体检 → data/nutrition.js；tools/sanitize-nutrition.mjs 可离线复检已有结果
- 代理层：ai-worker/ 是 Cloudflare Worker，Key 存服务端，前端拿不到；三个端点 /nutrition /portrait /oracle，契约层禁止模型返回热量
- 视图层：app.js 负责状态管理与 DOM 渲染，图标统一使用 Lucide 内联 SVG
- 动效：分组淡入、卡片弹入、加载骨架屏，收藏悬浮窗拖动、关键按钮轻捏，并适配 prefers-reduced-motion

---

## 目录结构

```
吃嘛/
├── README.md
├── docs/
│   ├── AI-Collaboration.md    # AI 协作与 Prompt 链记录
│   ├── api-recon.md           # 小程序接口侦察记录
│   └── blog/                  # 开发日志 01-17
├── ai-worker/
│   ├── index.js               # Cloudflare Worker：营养 / 拍照 / 罗盘
│   └── wrangler.toml
├── tests/                     # 纯 Node 回归测试，无框架依赖
├── tools/
│   ├── collect-lcsw.ps1       # 小程序 API 采集
│   ├── build-manual.ps1       # 线下 OCR 数据清洗
│   ├── build-data.ps1         # 合并两路数据生成 data.js
│   ├── clean-data.mjs         # 幂等数据清洗（重复对 / 截断名 / 营销词 / 归类 / 占位标记）
│   ├── build-nutrition.mjs    # 构建期营养预计算（多轮共识）
│   ├── nutrition-rules.mjs    # 份量体检规则（油 / 糖 / 肉 / 主食封顶）
│   ├── sanitize-nutrition.mjs # 已有预计算数据的离线复检
│   └── staging/               # OCR 结构化中间数据
└── what-to-eat/               # 应用本体
    ├── index.html
    ├── styles.css
    ├── mock.js                # 模拟数据（兜底）
    ├── data/data.js           # 真实菜品数据
    ├── data/ingredients.js    # 126 条食材成分表
    ├── data/nutrition.js      # 2373 道预计算营养（原料 + 克数）
    ├── ai.js                  # AI 胶水层：缓存 / 超时 / 降级 / 来源标注
    ├── api.js                 # 推荐服务层
    ├── app.js                 # 状态管理与渲染
    ├── flash/                 # Flash 版（无 AI），与根目录共用 data/data.js
    └── assets/
```

---

## 10 分钟极速复现

### 1. 跑起来（1 分钟，零依赖）

直接双击打开 `what-to-eat/index.html` 即可，无需安装环境或依赖。

如需以本地服务器方式预览：

```bash
cd what-to-eat
python -m http.server 8080
# 浏览器访问 http://localhost:8080
```

此时全部功能可用。营养拆解已随仓库预计算，断网也能出结果；仓库内置了一个演示 Worker 地址，联网时用于拍照、罗盘与营养校准，断网或超时则自动降级为**本地估算**，界面会标注来源。要用自己的服务，见下一步在页脚覆盖。

### 2. 换成自己的 AI 服务（3 分钟，可选）

```bash
cd ai-worker
npm i -g wrangler
wrangler login
wrangler secret put AI_KEY        # 默认接硅基流动；换服务商改 wrangler.toml 里的 AI_BASE / TEXT_MODEL
wrangler deploy
```

拿到 `https://<name>.<account>.workers.dev` 后，打开应用 → 页脚「AI 服务」→ 填入地址覆盖内置演示地址 → 测试连接。

拍照用的是同一把 Key 下的视觉模型（默认 `Qwen/Qwen3-VL-8B-Instruct`）。要换模型，改 `wrangler.toml` 里的 `VISION_BASE` / `VISION_MODEL`；`VISION_KEY` 留空时回落到 `AI_KEY`。`VISION_MODEL` 留空则 `/portrait` 返回 502，前端自动隐藏拍照入口。

**环境变量模板**

| 变量 | 位置 | 说明 |
| --- | --- | --- |
| `AI_BASE` | wrangler.toml `[vars]` | 默认 `https://api.siliconflow.cn/v1` |
| `TEXT_MODEL` | wrangler.toml `[vars]` | 默认 `zai-org/GLM-5.3-Flash` |
| `NUTRITION_MODEL` | wrangler.toml `[vars]` | 营养拆解专用，默认 `Qwen/Qwen3.6-35B-A3B` |
| `VISION_BASE` | wrangler.toml `[vars]` | 默认同 `AI_BASE` |
| `VISION_MODEL` | wrangler.toml `[vars]` | 默认 `Qwen/Qwen3-VL-8B-Instruct` |
| `AI_KEY` | secret | 文本与营养模型 key |
| `VISION_KEY` | secret | 视觉模型 key，留空回落到 `AI_KEY` |

### 3. 跑回归（2 分钟）

```bash
node tests/edition.test.mjs
node tests/recommend.test.mjs
node tests/smoke.test.mjs
node tests/integration.test.mjs
node tests/golden.test.mjs
node tests/flavor-matrix.mjs
node tests/mutation.mjs
node tests/reason-consistency.mjs
node tests/nutrition-gate.mjs
node tests/ai-health.mjs
node tests/data-lint.mjs
node tests/parse-intent.mjs
```

纯 Node 脚本，无测试框架依赖，共 12 个。`flavor-matrix` 会跑 63 组口味组合矩阵，约 30 秒；`mutation` 注入 10 个变异体（全部注入），检查用例是否真的能抓到回归。CI 运行其中除 `flavor-matrix` 外的 11 个，加上数据契约校验与语法检查，共 13 个步骤。

### 4. 重建数据与营养预计算（可选）

```bash
powershell -File tools/build-data.ps1
```

同一份输入会生成同一份 `data/data.js`，构建过程无网络请求。

营养预计算已随仓库提供 `data/nutrition.js`，只做份量复检不需要网络：

```bash
node tools/sanitize-nutrition.mjs --dry
```

要从模型重新生成（先小规模试跑）：

```bash
node tools/build-nutrition.mjs --limit 30
```

### 5. 验证 AI 契约（可选）

```bash
curl https://<your-worker>/health
# {"ok":true,"text":true,"vision":false}
```

`text` / `vision` 如实反映是否配好，没配就是 `false`，不会假装成功。

---

## Roadmap

v2.0：

- [x] 首次使用口味档案（localStorage 本地存储）
- [x] “就这个”正反馈记录
- [x] 单卡与三卡横滑，档口滑窗限频
- [x] “试试新的！”按陌生度排序
- [x] 依据 24 份问卷结论校准软打分权重

v2.4 系列已完成：

- [x] AI 营养拆解：模型给克数，成分表算热量，算式可展开
- [x] 拍照问诊：照片 → 标签 → 约束，标签可改可删
- [x] 食堂罗盘：荒诞输入 → 签文 → seed 决定落点，与正经引擎分离
- [x] 断网降级：无 AI 服务时标「本地估算」，不伪装
- [x] 称重计价菜品按份换算，修正 ¥1.98 这类单价展示
- [x] 重复收敛与内容哈希 id，重建不再漂移

v2.5 已完成：

- [x] Flash / Pro 同仓库分目录，10 条断言守住边界
- [x] 交互打磨：焦点陷阱、引擎切换过渡、收藏悬浮窗与 5 秒撤销、关键按钮轻捏、帮助说明
- [x] 通用交互同步 Flash：帮助、收藏悬浮窗、轻捏、44px 按钮命中区
- [x] 罗盘两段式转动，落点词回正，首屏位移降到 0.0004

v2.5.1–v2.6.0：

- [x] 启动页 A/C、静态首帧、慢网兜底，罗盘单独 22 秒超时
- [x] 营养预计算全量 2382 道：多轮共识 + 份量体检 + 成分表 7 处校正
- [x] 顶部导航收为「推荐页 / 探索页」，罗盘降级为探索页入口
- [x] 淘汰赛：全库 2382 道随机抽签，3/5/7 人轮空淘汰树，守擂模式
- [x] 本周食记：每日热量预算、按天展开、补记与撤销、本周分享卡
- [x] 一周菜单：纸质周计划版式，带总价 / 总热量 / 档口数，「按这周吃」按周存档
- [ ] 周边美食：定位与 POI 方案先搁置，等真实定位体验稳定后再上

v2.6.2：

- [x] 热量单一真源：理由无条件剥离 desc 旧热量，全库 × 两版 0 矛盾
- [x] 置信度门禁：低置信不冒充 AI 拆解、不进热量池（高置信 1056/2373 = 44.5%）
- [x] AI 可达性：/health 探测，离线不空等，恢复后不被缓存锁死（Worker 自有域名待绑）
- [x] 数据清洗：2382 → 2373，55 条「其他」归类，49 条占位热量标记
- [x] 意图解析：想喝汤、正餐完整性、无标点冲突、辣度两种都看看、首卡不探索
- [x] 界面与文案：拍张照看状态、分享卡预览、44px 命中区、375 首屏
- [x] 新增 5 个回归测试，共 12 项全绿

v2.6.1：

- [x] 数字热量硬上限，放宽时不再丢上限
- [x] 食记一键出卡、补记/删除同步今天吃过与次数
- [x] 375×667 首屏、帮助吸底、食记键盘焦点恢复
- [x] 发布脚本（SSH/443、Pages 自动重跑）与发布包重建

v2.5 之后：

- [ ] 采集脚本通用化，支持 LCSW 平台的其他高校
- [ ] 定位与“校内吃 / 校外吃”切换
- [ ] 推荐结果分享、历史记录
- [ ] 移动到主屏（PWA）

---

## 数据说明

菜品与价格来自线下实拍与小程序入驻档口接口，可能随档口调整而变化。

热量分三层：Pro 优先使用构建期预计算结果（`data/nutrition.js`，2373 道全覆盖），未命中时回退本地规则估算，在线 AI 只做校准与覆盖。卡片数字与展开面板同源；面板会给出与「品类参考」的差额，并标注「AI 拆解」或「本地估算」。Flash 没有 AI 层，卡片沿用采集时的品类估算值。预计算克数由模型多轮拆解取共识，再经份量体检（油 / 糖 / 肉 / 主食按食堂单份封顶）；热量由成分表计算，属于**估算**，不是实验室测定，不构成营养或医疗建议。

**置信度门禁**（`ai.js` 的 `judge`）：多轮拆解不足 2 次一致、菜名点名的主料没拆出来、套餐缺蛋白或原料少于 3 种、菜单热量是按品类补的占位值——任一命中即判「低置信」。低置信条目照常显示算式，但徽章写明「AI 拆解 · 低置信」并给出原因，卡面热量标 `kcal·估`，且**不参与任何热量过滤**（硬上限与「低卡 / 清淡」软上限一视同仁）。当前高置信 1056/2373（44.5%）。判定由 `tests/nutrition-gate.mjs` 守住，覆盖率低于 30% 或高于 70% 都会让测试变红。

数据清洗由 `tools/clean-data.mjs` 幂等执行、`tests/data-lint.mjs` 断言：菜名括号必须配对、不允许「其他」品类、不允许同档口同价的「裸名 + 括号明细」重复对、name/desc 不留 emoji 与营销词、desc 不留旧热量（理由里的热量只来自成分表计算值，见 `tests/reason-consistency.mjs`）。

称重计价菜品（麻辣烫 1.98 元/50g、自选健康餐 1.78 元/50g）在构建期被识别并换算：`price` 存按 400g 估的每份价，用于预算过滤；`unitPrice` 存牌面单价，卡片上两者并列显示，并注明“实际以称重结算”。识别规则见 `tools/build-data.ps1` 第 6.95 步（称重计价）。

---

## 开发记录

开发日志系列（docs/blog/）：

- [01 · v0.1：从一句 Prompt 到第一个上线项目](docs/blog/blog-01-v0.1.md)
- [02 · v1.0：从 50 道模拟菜到 345 道真实菜品](docs/blog/blog-02-v1.0.md)
- [03 · v1.2：推荐引擎重写，以及一个名字的由来](docs/blog/blog-03-v1.2.md)
- [04 · v2.0：27 份问卷，和一次按答案做的换代](docs/blog/blog-04-v2.0.md)
- [05 · v2.1：一句“不吃面”，和它的三层防线](docs/blog/blog-05-v2.1.md)
- [06 · v2.1.2：一次数据补采，和四个旧账](docs/blog/blog-06-v2.1.2.md)
- [07 · v2.2.2：学府e生活菜单采集：一次跨校实验](docs/blog/blog-07-wenli.md)
- [08 · v2.3.2：口味改成槽位，和一千二百六十张卡的验收](docs/blog/blog-08-v2.3.2.md)
- [09 · v2.4.0：AI 只做理解，不做挑选，也不做计算](docs/blog/blog-09-v2.4.0.md)
- [10 · v2.4.1：一块九的麻辣烫，和会漂的 id](docs/blog/blog-10-v2.4.1.md)
- [11 · v2.5.0：一份代码，两个版本](docs/blog/blog-11-v2.5.0.md)
- [12 · v2.5.0：把上一版的账还完](docs/blog/blog-12-v2.5.0.md)
- [13 · v2.5.1：把演示现场当成网络很差](docs/blog/blog-13-v2.5.1.md)
- [14 · v2.5.2：2382 道菜的热量，提前算完](docs/blog/blog-14-v2.5.2.md)
- [15 · v2.6.0：从两排 tab 到两个页面](docs/blog/blog-15-v2.6.0.md)
- [16 · v2.6.1：把 300 kcal 当真](docs/blog/blog-16-v2.6.1.md)
- [17 · v2.6.2：当一位全栈开发者用了我们的应用](docs/blog/blog-17-v2.6.2.md)
