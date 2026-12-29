# CODEMAP.md

## 项目代码地图

trellis-wiki（Trellis fork：双 npm 包 + 外部本地 wiki 存储）

```text
Trellis/
├── packages/cli/                  # trellis-wiki CLI 包
│   ├── src/cli/                   # commander 入口（trellis-wiki/trellis/tl 三 bin 同源）
│   ├── src/commands/              # init / update / upgrade / uninstall / ablate / mem / channel…
│   │   ├── channel/               # 多 agent 协作运行时（store、supervisor、adapters）
│   │   ├── ledger/                # 项目台账 CLI、脚本候选和任务关联
│   │   └── memory/                # 项目 Markdown 记忆、独立模型提炼和候选治理
│   ├── src/utils/legacy-entries.ts # 识别旧技能与命令，校验已安装的短名替代文件后清理托管副本
│   ├── src/utils/storage-update.ts # 普通 update 与存储迁移共用的产品快照、精确提交及失败恢复
│   ├── src/configurators/         # 各 AI 平台接入，collectTemplates 与共用渲染层生成安装和更新清单、tl- 技能及命令
│   ├── src/templates/             # 分发模板（trellis 脚本、common skills、各平台目录）
│   │   ├── common/bundled-skills/ # 跨平台技能，含项目台账、会话回查和长期记忆
│   │   │   ├── trellis-feature-doc/SKILL.md # 优先读取任务需求，按最终交付行为生成功能说明和提测文档
│   │   ├── pi-desktop/            # CLI 随附的 trellis.project-loader-0.1.15.piplug 安装包
│   │   ├── shared-hooks/         # 跨平台 hook、存储定位与记忆桥接
│   │   └── trellis/scripts/       # 随项目安装的 Python（与外部存储 scripts 保持孪生一致；会话动态注入 wiki 导航）
│   ├── src/migrations/manifests/  # 版本迁移链（0.7.0 = 外部存储；0.7.4 = 动态导航与旧 AGENTS.md 托管退出；0.10.0 = tl- 短入口与工作流升级）
│   ├── scripts/                   # 发布与预检（release.js、release-preflight、check-release-manifest）
│   ├── dist/                      # CLI 构建产物与复制后的分发模板（勿手改）
│   └── test/                      # vitest（含市场一致性回归）
│       ├── fixtures/legacy-agents.md # 旧版 AGENTS.md 兼容夹具，不再作为生产模板分发
│       ├── utils/managed-paths.test.ts # 旧托管块精确清理与歧义标记保护
│       ├── commands/memory.test.ts # 记忆提炼、跨宿主召回与 Wiki 提交
│       ├── commands/update-storage-commit.integration.test.ts # 外部更新提交、隔离与失败恢复
│       ├── commands/init-storage-commit.integration.test.ts # init 末尾外部 wiki 自动提交（首次整体/re-init 增量/失败降级）
│       └── scripts/release-preflight.test.ts # npm 处理延迟与版本/tag 重试
├── packages/core/                 # trellis-wiki-core SDK
│   ├── src/{channel,mem,task,testing}/   # 公开子路径领域（mem 不进根 barrel）
│   └── dist/                      # SDK 构建产物（勿手改）
├── plugins/pi-desktop/            # Trellis Wiki 绑定校验、项目短命令注册、会话启动快照、轮次上下文重放和原生记忆模型插件（含授权面板），CLI 随附同版 .piplug
├── plugins/pi-desktop.test.mjs    # 插件项目隔离、会话身份和 Hook 测试（不随插件分发）
├── .github/workflows/pi-desktop.yml # 校验插件包，按 pi-desktop-v* 标签发布 GitHub Release
├── marketplace/                   # 内置模板市场（--registry/workflow -m 默认拉取源，仓库内容）
├── .agents/ .claude/ .codex/ .cursor/ .omp/ .opencode/ .pi/ … # 本仓库的平台接入、tl- 技能正文和命令，记忆 Hook 调用已安装的 CLI
├── .pi/extensions/trellis/        # 原生 Pi 扩展，随附 external-store.js 和 memory-launcher.js
├── .trellis -> ~/.trellis-wiki/Trellis/  # 仅浏览链接；真实数据：
│   ├── spec/                      #   分层编码规范
│   ├── tasks/                     #   任务（prd/design/implement + 归档）
│   ├── workspace/                 #   开发者日志
│   └── scripts/                   #   运行脚本（task.py、get_context.py 等）
└── README.md / README_CN.md       # 用户文档（双语）
```

提交代码前，检查当前 staged 的文件并保持本地图同步：新增文件或目录要添加条目，已删除的条目要移除，职责变化的目录要更新描述。
