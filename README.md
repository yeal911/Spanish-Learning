# Spanish-Learning

自适应 AI 西语学习平台（Agentic AI Learning System）。全量设计见根目录
[Spanish-Learning System Architecture.md](./Spanish-Learning%20System%20Architecture.md)（v2）。

本仓库已完成 **P0 地基 + P0 核心闭环**（设计文档 §13 路线图）：可运行的前后端骨架、
全量 Prisma Schema、Auth/RBAC、统一错误码信封与 i18n / UTC 基建，以及学生端
四阶段学习闭环（Agent 引擎、SM-2 SRS、错误标签弱点画像、DailyLog / LearningEvent 落库）。

## 技术栈

| 层 | 技术 |
| :--- | :--- |
| 后端 | Node.js + TypeScript + Fastify + Prisma ORM + SQLite |
| 前端 | Vite + React + Tailwind CSS + react-router |
| i18n | i18next（`zh-CN` / `en` / `es` 三语资源包） |
| 认证 | JWT（管理员 `SUPER_ADMIN` / 学生 `STUDENT` 双角色） |

## 快速开始

前置要求：Node.js ≥ 20。

### 1. 启动后端（默认端口 3002）

```bash
cd backend
npm install
cp .env.example .env      # 首次配置（DATABASE_URL 等；LLM Key 可留空）
npx prisma migrate dev    # 建库 + 自动执行种子脚本
npm run dev               # http://localhost:3002
```

`prisma migrate dev` 会自动运行种子脚本（`prisma/seed.ts`），也可手动执行 `npm run seed`（可重复执行，幂等）。

种子数据包含：

- 默认管理员 `admin / admin`（首次登录强制改密）
- 4 大 Agent（PLANNER / TUTOR / EXAMINER / SUMMARIZER）默认 System Prompt
- §6.1 十项 ErrorTag 错误标签字典
- 《现代西班牙语》A1-C2 课程大纲（POLA-54）：62 个 Topic、359 个 `VocabEntry`（中英双释义 + 动词五时态变位表）与 `TopicVocab` 关联，数据见 `backend/src/curriculum/`，可单独执行 `npm run seed:curriculum`
- 示例学生 `student@example.com / student123`（供学生登录接口验证）

### 2. 启动前端（默认端口 5173）

```bash
cd frontend
npm install
npm run dev               # http://localhost:5173
```

前端开发服务器已配置 `/api` 代理到后端 3002 端口（可用 `VITE_PROXY_TARGET` 覆盖）。

## API 概览

| 方法 | 路径 | 说明 | 鉴权 |
| :--- | :--- | :--- | :--- |
| POST | `/api/v1/auth/login` | 管理员登录（username + password） | - |
| POST | `/api/v1/auth/student-login` | 学生登录（identifier：用户名或邮箱 + password） | - |
| POST | `/api/v1/auth/change-password` | 修改密码（首次登录强制改密用） | Bearer |
| GET | `/api/v1/auth/me` | 当前登录主体 | Bearer |
| GET | `/api/v1/admin/overview` | 管理端概览计数（RBAC 演示，仅 SUPER_ADMIN） | Bearer |
| GET | `/api/v1/student/daily-task` | 四阶段每日任务（输入卡片 / SRS 微练 / 情景问题） | Bearer (STUDENT) |
| POST | `/api/v1/student/submit-practice` | 提交作答：批改 + SRS 更新 + 弱点画像 + 数据沉淀 | Bearer (STUDENT) |
| POST | `/api/v1/student/review/:vocabId/grade` | SRS 单独补评（自评修正） | Bearer (STUDENT) |
| GET | `/api/v1/health` | 健康检查 | - |

### 四阶段学习闭环（§4）

学生登录后点击「开始今日学习」进入 `/daily` 流程页：

1. **定向输入**：Planner 选 Topic（本阶段 currentLevel + 线性推进），输入卡片
   词汇释义与动词变位取自字典（确定性数据），实用句型与情景问题由 TUTOR 生成；
2. **温故微练**：Examiner 从字典确定性出题（动词变位填空 / 中英→西），
   困难词池（连续 2 次 AGAIN）优先并强制换题型，作答 + 自评四档；
3. **情景输出**：结合 Topic、兴趣与 Top-3 弱点标签的情景作答；
4. **批改反馈**：SUMMARIZER 输出 JSON Schema 强约束的 corrections + errorTags，
   SRS 按 §4.2 更新间隔（`VocabReviewLog` 记录前后间隔），命中标签累积
   `UserErrorTagStat`（时间衰减 weaknessScore），并落 `DailyLog` / `LearningEvent`。

**LLM 配置**：`LLM_API_KEY` 留空时启用确定性离线回退（开发/测试可完整走通闭环，
`LlmCallLog` 以 `OFFLINE_FALLBACK` 标记区分）；配置 Key 后自动切换为真实
OpenAI 兼容调用（JSON Mode），超时 → `LLM_TIMEOUT`（504）、供应商故障 →
`LLM_PROVIDER_UNAVAILABLE`（503）。

### curl 验证示例

```bash
# 管理员登录，返回 JWT
curl -X POST http://localhost:3002/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"admin"}'

# 未带 Token 访问受保护接口 → 401 AUTH_INVALID_TOKEN（统一错误信封）
curl http://localhost:3002/api/v1/auth/me

# 坏 Token → 401 AUTH_INVALID_TOKEN
curl http://localhost:3002/api/v1/auth/me -H 'Authorization: Bearer bad.token'

# 学生 Token 访问管理端接口 → 403 AUTH_FORBIDDEN
curl http://localhost:3002/api/v1/admin/overview -H "Authorization: Bearer <STUDENT_TOKEN>"
```

### 统一错误信封（§9.5）

后端只返回错误码与结构化详情，**不返回任何本地化文案**；前端按 `i18n.t('error.<CODE>')` 渲染：

```json
{
  "error": {
    "code": "AUTH_INVALID_TOKEN",
    "details": { "reason": "INVALID_TOKEN" },
    "requestId": "req_26a288f7",
    "timestamp": "2026-10-09T17:57:21Z"
  }
}
```

已实现 §9.5 全部 10 项错误码（`AUTH_INVALID_TOKEN` / `AUTH_FORBIDDEN` / `VALIDATION_INVALID_PARAM` /
`SRS_VOCAB_NOT_FOUND` / `SRS_INVALID_GRADE` / `TOPIC_NOT_FOUND` / `CONTENT_GENERATION_FAILED` /
`LLM_PROVIDER_UNAVAILABLE` / `LLM_TIMEOUT` / `RATE_LIMITED`），另含 2 项工程级兜底码
（`ROUTE_NOT_FOUND` / `INTERNAL_ERROR`）用于未匹配路由与未捕获异常。

## 工程规范

- **UTC**：DB 与 API 时间戳一律 ISO-8601 UTC（`YYYY-MM-DDTHH:mm:ssZ`）；
  按 `User.timezone` 计算本地日界的工具函数见 `backend/src/utils/datetime.ts`（含单元测试 `npm test`）。
- **i18n**：前端所有用户可见文案走翻译键（`frontend/src/i18n/locales/`），错误码文案键为 `error.<CODE>`。
- **环境变量**：见 `backend/.env.example`（`DATABASE_URL` / `PORT` / `JWT_SECRET` /
  `FRONTEND_ORIGINS` / LLM 供应商配置），开发模式零配置可启动（LLM Key 留空走离线回退）。

## 常用脚本

| 目录 | 命令 | 说明 |
| :--- | :--- | :--- |
| backend | `npm run dev` | 开发模式（tsx watch，热重载） |
| backend | `npm run build` / `npm start` | 编译 / 运行产物 |
| backend | `npm test` | UTC / 时区工具 + 课程大纲数据契约单元测试 |
| backend | `npm run seed` / `npm run seed:curriculum` | 幂等种子脚本 / 课程大纲种子（POLA-54） |
| frontend | `npm run dev` | Vite 开发服务器 |
| frontend | `npm run build` | 类型检查 + 产物构建 |
