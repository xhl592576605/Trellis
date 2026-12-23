---
name: trellis-feature-doc
description: >-
  Generate feature documentation for testers and end users after a feature is
  implemented. Read relevant Trellis task PRDs and acceptance criteria first.
  Verify the final behavior in the target version and document only delivered
  outcomes, user actions and expected results. Exclude development history. Covers
  UI interaction changes, data structure changes and business logic without
  implementation details. Supports one or multiple feature modules merged into
  a single document. Triggers: "write feature docs", "提测文档", "功能文档",
  "feature doc", "写一份给测试的文档", etc.
---

Before executing Trellis commands, read .treills.conf.json in the current code checkout. Resolve storage/project (expanding ~) and use that project's real scripts and data paths. Keep command cwd in this checkout. The .trellis browse link is optional. If the locator changed since installation, resolve the current paths before using the examples below.


# Feature Documentation Generator

## Overview

面向测试人员和普通用户，说明目标版本能做什么、怎么操作、会得到什么结果。优先阅读关联 Trellis TASK，用需求和验收标准组织文档，用目标版本的实际行为核实每一项。支持纯文本、Markdown、HTML，单模块和多模块合并输出。

**所有格式和聊天摘要都只写最终交付结果。** 保留用户操作流程、处理中反馈、失败恢复和可验证的限制。开发过程、讨论和对账仅供内部核实，不写进总览、正文、测试关注点、流程图或附录。

## When to Use

用户说"写功能说明""提测文档""功能文档""给测试看的文档"时触发。

## Step 0：询问文档风格（必须）

**在生成任何内容之前，必须先问用户：**

> 需要生成哪种风格的文档？
> - **纯文本**：极简，适合粘贴到聊天、邮件、TAPD 描述
> - **Markdown**：适合 Git 仓库、Wiki，支持表格和列表
> - **HTML**：单文件，可浏览器打开，带色彩、流程图、交互动效

询问后等待用户选择，再进入收集→生成流程。

## Step 0.5 确定范围并发现模块（单模块和多模块都执行）

### 0.5.1 先读 TASK，再归纳功能

1. 以用户指定的任务、版本、包和比较范围为界。读取仓库根目录 `.treills.conf.json`，展开 storage 中的用户主目录，定位 `<storage>/<project>/tasks/`。旧项目可查实际存在的 `/Users/xuhuale/.trellis-wiki/Trellis/tasks/`。不要为了生成文档创建、激活、修改或归档任务。
2. 优先打开点名的任务。未点名时，结合当前任务、版本、业务关键词和版本清单，在活跃目录及 `archive/<YYYY-MM>/` 中查找相关 `task.json`。必要时用分支、提交引用、变更文件补查。当前任务为空、提交字段为空或父任务未完成，都不能作为跳过检索的理由。
3. **必须阅读全文**。沿 `parent`、`children` 跨活跃和归档目录读取相关父任务与范围内各子任务的 `prd.md`，包括文末补充、更正、验收标准和排除项。只看标题、状态、摘要或搜索命中片段不够。单个子任务的文档只借父任务理解背景，不扩展到其他子任务。
4. 先从 TASK 提取业务名称、使用场景、入口、权限、前置条件、操作、成功与失败结果、边界和验收点。按需查 `design.md`、`implement.md` 和引用资料，核实最终取舍。同一需求多次调整时，按最终生效的决定合并，每个行为只保留一条当前规则。内部逐项记录需求与核实结果，防止遗漏低频场景。
5. 点名的任务找不到、已配置的存储不可读或关键需求资料缺失时，先在对话中说明缺口并确认来源或替代范围。无 Trellis 或确无关联 TASK 时，沿用设计文档、版本清单、用户描述和 Git 变更生成。

### 0.5.2 用目标版本核实最终行为

结合发布约定、目标标签、包版本文件和分支名确认版本。最近的历史标签可能属于上一版。版本冲突或无法确定时询问用户，允许无版本的任务文档使用功能名。

核实比较基线和目标引用。分支比较可用 `git log BASE..TARGET` 和 `git diff BASE...TARGET`，版本快照直接用 `git diff BASE TARGET`。将占位符换成实际引用。仅在范围包含工作区时检查暂存、未暂存和新增文件。

按 TASK 的验收点逐项检查目标版本的实际入口、可见字段、业务规则、测试断言和可用的运行结果。以目标版本最终可达的行为判定交付，不能仅凭 PRD、归档状态、提交描述或测试文件存在就宣称已实现或实测通过。被撤回、覆盖、回滚的中间改动不列为功能。

### 0.5.3 确认模块范围

用 TASK 的业务场景归组，合并多个任务或提交涉及的同一功能。版本清单用于核对覆盖面和约定名称，Git 用于发现遗漏。没有 TASK 时按实际功能归组。向用户展示简短的模块名与最终效果，允许增删改，确认后再生成。

### 0.5.4 确认后按多模块文档结构处理

用户确认模块列表后，将所有模块合并为一份文档：
- 顶部增加"版本变更总览"章节，列出所有功能模块概述
- **变更总览必须使用以 1 开头的顺序编号（纯文本 `1、`，Markdown/HTML `1.`），且编号与模块序号一一对应**：`1、` 对应「模块一」，`2、` 对应「模块二」，以此类推；禁止使用 `·`、`-` 等无序符号
- 每个模块独立成章，章内按六章节展开
- "测试关注点"放在最后，按模块分组列出

## Step 0.6 交叉核对需求与实际交付

有版本清单时按项目约定读取本版本文件（如 `docs/versions/<版本>.md`）的总览、关联资料和最终决策。无清单时仍核对 TASK 与实现。

- 双向核对需求和实际变更。遇到标完成却缺少实现、实现未登记、暂缓后仍有改动或证据冲突时，先检查基线和目标代码。仍影响文档范围的疑点仅在对话中请用户裁决。经授权才回填清单，范围变化时重新确认。对账记录与文档分开。
- 只收录目标范围内已交付的行为。部分交付只写可用部分和实际限制。排除待办、暂缓、取消、未来计划、开发阶段、方案演变、修复轮次、提交记录、测试执行历史及任务元数据。不要附未完成项或开发时间线。
- 将验收条件改写为「前置条件 → 操作 → 预期结果」。保留用户真正会看到的进度、提示和重试步骤。业务流程图也只画用户操作和系统反馈。

例如，需求曾从单选改为多选，试过上限 20 项，最终允许 10 项且超限时禁用提交。正文只写「每次最多选择 10 项。选中第 11 项后，提交按钮不可用。减少到 10 项后可继续提交。」

## Document Structure（每个模块的六章节）

无论哪种风格，每个功能模块均按以下六章节组织：

### 1. 功能概述
- 用 1-2 句话说明这个功能解决什么问题，用户能获得什么收益。
- 站在使用者视角写，不出现"新增了XX组件""重构了XX模块"等技术描述。

### 2. 功能入口与操作
- 列出每个功能入口的位置、操作步骤、操作后的效果。
- 如有前置条件（如：仅在某种特定模式下出现），必须说明。

### 3. UI 交互变化
- 无图形界面时说明用户可见的命令、输入输出或反馈变化。确实无变化的章节标注「无变化」，不虚构内容。
- 新增/修改了哪个页面的什么元素（按钮、菜单项、弹窗、toast 等）。
- 交互反馈：loading 状态、成功/失败提示、禁用态。

### 4. 数据结构变化
- 只列用户能看到或测试能验证的业务字段、状态和取值。省略内部结构调整和迁移经过。
- 用表格说明字段名、类型、含义、默认值。

### 5. 业务逻辑梳理
- 核心流程用自然语言描述。
- 关键判断条件、过滤规则、边界情况。

### 6. 测试关注点
- 从 TASK 或清单的验收标准提炼可复现的操作与预期结果。缺少验收标准时根据已核实的行为补充测试建议。
- 单模块文档：独立章节
- 多模块文档：统一放在文档末尾，按模块分组

## Style A：纯文本

**格式规范：**
- 顶层用 `===== 版本 vX.X.X 功能说明 =====` 作为文档标题
- 模块标题用 `【模块一：XXX】` 加 `=====` 分隔线
- 章节标题用 `【X、XXX】` 加 `-----` 分隔线
- 条目用 `·` 开头，无嵌套
- 表格用等宽字符对齐
- 每句不超过一行，段落间空一行
- 不使用任何 Markdown 符号（无 `#` `*` `-` `|`）

**示例结构（多模块）：**
```
===== 版本 v1.6.0 功能说明 =====

本次版本包含以下变更：
1、登录鉴权：支持账号密码登录，登录状态自动延长
2、搜索优化：支持关键词联想与结果高亮

=====
【模块一：登录鉴权】
=====

-----
【一、功能概述】
-----
解决用户无法安全登录系统的问题。登录后会话自动续期，避免频繁重新登录。

-----
【二、功能入口与操作】
-----
入口1：登录页"登录"按钮
·位置：打开应用 → 登录页
·操作：输入账号密码后点击登录
·前置条件：账号已开通
```

**文件扩展名：** `.txt`

## Style B：Markdown

**格式规范：**
- 文档标题用 `#`，模块标题用 `##`，章节标题用 `###`
- 单模块时省略"版本变更总览"和模块标题，直接以六章节开始
- 多模块时增加"版本变更总览"和模块标题层级

**示例结构（多模块）：**
```markdown
# 版本 v1.6.0 功能说明

## 版本变更总览
1. **登录鉴权**：支持账号密码登录，登录状态自动延长
2. **搜索优化**：支持关键词联想与结果高亮

## 模块一：登录鉴权

### 功能概述
解决用户无法安全登录系统的问题...

### 功能入口与操作
...

## 测试关注点

### 登录鉴权
- ...
```

**文件扩展名：** `.md`

## Style C：HTML

生成单文件 HTML，所有 CSS/JS 内联，双击即可浏览器打开。

**视觉与交互规范：**
- 配色：浅灰背景 (#f5f7fa)，白色卡片，蓝色主色调 (#4a90d9)
- 每个章节/模块渲染为一张独立卡片，带圆角 (12px) 和细微阴影
- 卡片悬浮效果：`transform: translateY(-2px) scale(1.02)` 配合 `box-shadow` 加深，`transition: 0.3s ease`
- **必须包含左侧固定目录导航（sidebar）**（若项目已有 HTML 功能文档，可参考其目录样式；否则按下述规范实现）：
  - `position: fixed`、宽 224px、高 100vh、白底 + 右侧 1px 边框，顶部留约 70px 避开吸顶栏
  - 顶部标题「目录」，每个模块一条链接（中文序号 + 模块简称），末尾附「测试关注点」
  - 当前视口所在模块高亮：浅色底 + 左侧 3px 主色条 + 加粗；hover 同款浅色底
  - `body` 设 `padding-left: 224px`，内容区在剩余宽度内居中（`max-width: 900px`）
  - 视口 ≤1180px 时隐藏侧边栏并取消左侧留白，顶部横向导航恢复显示
- 页面顶部保留吸顶栏（sticky）：左侧品牌/版本，右侧主题切换按钮；桌面端不重复列目录（目录在侧边栏），窄屏才显示横向目录
- 滚动高亮（scroll spy）：`window.scrollY + 90` 判定当前模块并切换 `active`；滚动到页面底部时强制高亮最后一项
- 锚点偏移：`section[id], header[id] { scroll-margin-top: 70px; }`，避免标题被吸顶栏遮挡
- 业务逻辑章节用 CSS 绘制水平/垂直箭头连接步骤卡片，形成简易流程图效果（用 `::after` 伪元素 + `border` 实现箭头）
- 表格：交替行色 (#f9fafb / #ffffff)，表头蓝色底白字
- 文档顶部用 hero 区域：版本号大标题 + 模块列表 + 渐变背景，并设置 `id="overview"` 作为目录首项锚点
- 多模块时，模块之间用不同色调的卡片区分（主模块蓝色、次要模块绿色/紫色）
- 移动端响应式：卡片宽度自适应，`max-width: 900px` 居中
- 主题色切换：右上角增加主题色切换功能，可切换浅色或深色，默认浅色，主题偏好持久化保存localStorage

**HTML 模板框架：**
```html
<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>版本 v1.6.0 功能说明</title>
<style>
  /* 全部 CSS 内联，参见规范 */
</style>
</head>
<body>
  <!-- 吸顶栏（品牌 + 主题切换；窄屏显示横向目录） -->
  <header class="topbar">...</header>

  <!-- 左侧固定目录（桌面必备；≤1180px 隐藏） -->
  <aside class="sidebar" id="sidebar">
    <div class="sidebar-title">目录</div>
    <a href="#overview">总览</a>
    <a href="#module-1">一、模块简称</a>
    <a href="#module-2">二、模块简称</a>
    <a href="#tests">测试关注点</a>
  </aside>

  <!-- Hero 区（版本号 + 模块概览，id="overview"） -->
  <!-- 模块一卡片组（id="module-1"） -->
  <!-- 模块二卡片组（id="module-2"） -->
  <!-- 测试关注点卡片（id="tests"） -->
<script>
  // 主题切换（localStorage 持久化）
  // 左侧目录滚动高亮（scroll spy）
</script>
</body>
</html>
```

**文件扩展名：** `.html`

## 交付前复核

- 对照 TASK 的最终验收标准逐项检查覆盖情况。每条已交付规则都应能在正文或测试关注点中找到，未交付的内容不得混入。
- 逐句检查能否帮助读者使用或验证目标版本。删除只解释开发经过、旧方案或信息来源的句子。检查同一规则是否还残留多个互斥版本。
- 按选定格式生成，核对模块顺序和测试分组，保存前按下方规则确认路径。交付时只给文档或文件位置和必要的使用说明。

## Writing Rules

- 用简洁的中文短句，每条信息不超过两行。
- 面向不懂代码的测试人员，不用"组件""hooks""store"等技术名词。
- 只描述"做了什么"和"怎么用"，不描述"怎么实现的"。
- 优先用列表和表格，避免大段文字。
- 变更总览必须使用顺序编号（纯文本 `1、` `2、`；Markdown/HTML `1.` `2.`），并与模块序号一一对应。

## Output Location

默认路径（具体目录以项目约定为准，如无约定则按以下默认值）：
- 纯文本：`docs/feature-docs/<YYYY-MM-DD>-<feature-name>.txt`
- Markdown：`docs/feature-docs/<YYYY-MM-DD>-<feature-name>.md`
- HTML：`docs/feature-docs/<YYYY-MM-DD>-<feature-name>.html`

多模块时，`<feature-name>` 使用版本号（如 `v1.6.0`）。保存前和用户确认路径。
