<!-- PROJECT RULES (owner-set 2026-10-09, updated 2026-10-10; survives regeneration of the managed block above) -->
## 本地仓工作模式（项目所有者要求）

本项目资源为**本地目录**（`/Users/taoping/claude/Spanish-Learning`），不是 GitHub 托管仓。自 2026-10-10 起所有者将项目切换为 **worktree 并行模式**：

- 各任务在**独立 worktree 分支**上开发并提交（禁止直接提交/合并到 `main`）；功能子任务全部完成后，由集成任务**统一合并回本地 `main` 分支**。
- 合并回 `main` 前必须跑通本地测试（后端 typecheck + 全量测试；前端 typecheck + build）。
- **禁止创建 GitHub PR**；除非项目所有者明确要求，**不要 push 到 GitHub**。
- 交付以本地为准（本地测试 / 本地运行验证），不以 GitHub PR 合并为交付条件。
<!-- END PROJECT RULES -->
