# Spanish-Learning 自适应 AI 语言学习系统全量设计文档

---

## 1. 系统概述与设计目标

本系统是一个独立运行的自适应 AI 西语学习平台（Agentic AI Learning System）。系统围绕语言学习的科学闭环 **“定向输入 (Input) → 温故微练 (SRS Review) → 情景输出 (Active Output) → 实时批改与沉淀 (Feedback & Archive)”** 构建。

系统包含两大核心视图：
1. **学生端 (Student UI)**：提供每日 15-20 分钟的沉浸式学习体验，支持卡片阅读、SRS 错词复习、情景答题与 AI 对比反馈。
2. **管理端 (Admin UI)**：提供基于 `admin/admin` 预置凭证的全局掌控能力，支持 **CEFR A1-C2 全级别大纲配置、Agent 提示词与 LLM 供应商热更新、LLM Token 耗时监控** 以及 **学生全生命周期管理与进度干预**。

---

## 2. 整体架构与技术选型

### 2.1 架构图

```
                           ┌─────────────────────────────────────────┐
                           │            Web/Mobile UI                │
                           │   (Vite + React / Vue + Tailwind CSS)   │
                           └────────────────────┬────────────────────┘
                                                │
                                    HTTP / WebSocket / JSON
                                                │
                                                ▼
┌────────────────────────────────────────────────────────────────────────────────────────┐
│                                Node.js / TypeScript Backend                            │
│                                                                                        │
│  ┌───────────────────────┐   ┌───────────────────────┐   ┌──────────────────────────┐  │
│  │   Auth & RBAC Module  │   │   Admin Management    │   │  Student Learning Engine │  │
│  │  (JWT / Admin/Student)│   │ (Curriculum/LLM/Users)│   │  (4-Step Workflow Exec) │  │
│  └───────────────────────┘   └───────────────────────┘   └────────────┬─────────────┘  │
│                                                                       │                │
│  ┌────────────────────────────────────────────────────────────────────┴──────────────┐ │
│  │                              Agent Engine                                        │ │
│  │     Planner Agent  │  Tutor Agent  │  Examiner Agent  │  Summarizer Agent         │ │
│  └────────────────────────────────────┬─────────────────────────────────────────────┘ │
└───────────────────────────────────────┼────────────────────────────────────────────────┘
                                        │
                    ┌───────────────────┴───────────────────┐
                    ▼                                       ▼
       ┌────────────────────────┐              ┌────────────────────────┐
       │   SQLite + Prisma ORM  │              │     LLM Providers      │
       │   (Local Database)     │              │(OpenAI/Anthropic/Local)│
       └────────────────────────┘              └────────────────────────┘
```

### 2.2 技术选型清单

| 架构层级 | 技术选型 | 说明 |
| :--- | :--- | :--- |
| **后端框架** | Node.js + TypeScript + Express / Fastify | 高性能异步 IO，轻量级 API 路由与 Agent 编排 |
| **ORM & 数据库** | Prisma ORM + SQLite (`better-sqlite3`) | 单文件本地存储，天然支持事务与高效复杂查询 |
| **AI 交互引擎** | Vercel AI SDK / OpenAI SDK | 统一封装不同 LLM 厂商的 API 调用与结构化输出 (JSON Mode) |
| **前端框架** | Vite + React + Tailwind CSS + Lucide Icons | 响应式设计，提供卡片化 UI、语法高亮与后台仪表盘 |
| **定时任务** | `node-cron` | 驱动每日打卡提醒、SRS 复习队列计算与统计报表汇总 |

---

## 3. 完整数据库 Schema 设计 (Prisma/SQLite)

```prisma
datasource db {
  provider = "sqlite"
  url      = "file:./spanish_learning.db"
}

generator client {
  provider = "prisma-client-js"
}

// -------------------- 1. 账号与权限 --------------------

// 管理员账号表
model AdminUser {
  id           Int      @id @default(autoincrement())
  username     String   @unique // 预置 "admin"
  passwordHash String   // 默认 admin 哈希
  role         String   @default("SUPER_ADMIN")
  createdAt    DateTime @default(now())
  updatedAt    DateTime @updatedAt
}

// 学生账号表
model User {
  id             Int                 @id @default(autoincrement())
  email          String              @unique
  username       String
  passwordHash   String
  currentLevel   String              @default("A1") // CEFR: A1, A2, B1, B2, C1, C2
  interests      String?             // 偏好场景（例："商务, 旅行, 科技"）
  dailyGoalMin   Int                 @default(15)
  status         String              @default("ACTIVE") // ACTIVE, SUSPENDED, ARCHIVED
  notes          String?             // 管理员备注
  lastLoginAt    DateTime?
  createdAt      DateTime            @default(now())
  updatedAt      DateTime            @updatedAt

  progresses     UserTopicProgress[]
  vocabularies   UserVocabulary[]
  dailyLogs      DailyLog[]
  llmLogs        LlmCallLog[]
}

// -------------------- 2. 大纲与学习进度 --------------------

// CEFR 大纲 Topic 主表
model Topic {
  id           Int                 @id @default(autoincrement())
  level        String              // A1, A2, B1, B2, C1, C2
  sortOrder    Int                 // 排序序号
  title        String              // Topic 名称（如 "En el restaurante"）
  grammarFocus String?             // 语法重点（如 "Presente de Indicativo"）
  targetVocab  String?             // JSON 字符串: 预置的核心词汇列表
  createdAt    DateTime            @default(now())
  updatedAt    DateTime            @updatedAt

  progresses   UserTopicProgress[]
  dailyLogs    DailyLog[]
  vocabularies UserVocabulary[]
}

// 学生 Topic 学习状态表
model UserTopicProgress {
  id           Int       @id @default(autoincrement())
  userId       Int
  topicId      Int
  status       String    @default("TODO") // TODO, IN_PROGRESS, COMPLETED
  masteryScore Float     @default(0.0)    // 掌握度评分 (0.0 - 1.0)
  lastStudied  DateTime?
  user         User      @relation(fields: [userId], references: [id], onDelete: Cascade)
  topic        Topic     @relation(fields: [topicId], references: [id], onDelete: Cascade)

  @@unique([userId, topicId])
}

// 生词与间断重复 (SRS) 词库表
model UserVocabulary {
  id           Int      @id @default(autoincrement())
  userId       Int
  topicId      Int?
  word         String   // 西语原词/短语
  translation  String   // 中文释义
  wordType     String?  // NOUN, VERB, ADJ, PHRASE
  errorCount   Int      @default(0)
  intervalDays Int      @default(1)      // 当前 SRS 间隔天数
  nextReviewAt DateTime @default(now())  // 下次复习时间
  masteryLevel Int      @default(1)      // 熟练度等级 (1-5)
  createdAt    DateTime @default(now())
  updatedAt    DateTime @updatedAt

  user         User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  topic        Topic?    @relation(fields: [topicId], references: [id])
}

// 每日学习日志表
model DailyLog {
  id              Int      @id @default(autoincrement())
  userId          Int
  topicId         Int
  date            DateTime @default(now())
  userResponse    String?  // 学生输入的西语表达
  feedbackSummary String?  // Summarizer 批改结果 (JSON/Markdown)
  score           Int?     // 当次练习打分 (1-100)

  user            User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  topic           Topic    @relation(fields: [topicId], references: [id])
}

// -------------------- 3. LLM 与 Agent 配置监控 --------------------

// LLM 供应商配置表
model LlmProviderConfig {
  id          Int           @id @default(autoincrement())
  provider    String        // "OpenAI", "Anthropic", "DeepSeek", "Ollama"
  modelName   String        // "gpt-4o", "claude-3-5-sonnet", "deepseek-chat"
  apiKey      String?       // API Key (后台加密)
  baseUrl     String?       // Base URL
  isActive    Boolean       @default(true)
  agents      AgentConfig[]
}

// Agent 提示词配置表
model AgentConfig {
  id           Int                @id @default(autoincrement())
  agentKey     String             @unique // "PLANNER", "TUTOR", "EXAMINER", "SUMMARIZER"
  agentName    String             // 显示名称
  systemPrompt String             // 系统 Prompt (支持 Markdown 与模板占位符)
  temperature  Float              @default(0.7)
  llmConfigId  Int?
  llmConfig    LlmProviderConfig? @relation(fields: [llmConfigId], references: [id])
  updatedAt    DateTime           @updatedAt
}

// LLM 接口调用日志监控表
model LlmCallLog {
  id               Int      @id @default(autoincrement())
  agentKey         String   // 触发 Agent
  userId           Int?     // 关联学生 ID
  promptTokens     Int      @default(0)
  completionTokens Int      @default(0)
  latencyMs        Int      // 耗时 (毫秒)
  requestPrompt    String   // 发送的 Prompt
  responseBody     String   // LLM 响应结果
  status           String   // "SUCCESS", "ERROR"
  errorMessage     String?
  createdAt        DateTime @default(now())

  user             User?    @relation(fields: [userId], references: [id])
}
```

---

## 4. 四阶段每日学习流程（Student Workflow）

系统每日通过 **4 个阶段** 引导学生完成闭环学习：

```
┌─────────────────────────────────────────────────────────────────────────────┐
│ 阶段 1：定向输入 (Input)                                                    │
│  - Planner 选取当前 Topic (基于 User.currentLevel & status="TODO")          │
│  - Tutor Agent 生成 3-5 个核心词汇 + 1 个关键动词变位 + 1 个实用句型          │
└──────────────────────────────────────┬──────────────────────────────────────┘
                                       │
                                       ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ 阶段 2：温故微练 (SRS Review)                                                │
│  - Examiner 检索 `UserVocabulary` 中 nextReviewAt <= NOW() 的 3 个高频错词     │
│  - 生成 1-2 道造句/填空微练习                                               │
└──────────────────────────────────────┬──────────────────────────────────────┘
                                       │
                                       ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ 阶段 3：情景输出 (Active Output)                                            │
│  - Tutor Agent 结合当前 Topic 与学生兴趣设定 1 个真实的表达场景/互动问题     │
│  - 学生输入西语作答                                                         │
└──────────────────────────────────────┬──────────────────────────────────────┘
                                       │
                                       ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ 阶段 4：实时批改与沉淀 (Feedback & Archive)                                  │
│  - Summarizer Agent 评估学生的输出，给出语法对比 ("你的表达" vs "地道表达") │
│  - 更新算法复习周期，写入 `UserVocabulary`                                   │
│  - 计算当次得分，写入 `DailyLog` 并更新 `UserTopicProgress`                 │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## 5. 管理员后台设计（Admin Management System）

管理员后台使用统一初始凭证 **`admin/admin`** 登录（首次登录强制要求修改密码）。

| 功能模块 | 页面路由 | 关键功能与交互逻辑 |
| :--- | :--- | :--- |
| **大纲配置** | `/admin/curriculum` | - **A1 到 C2 级联标签页**：管理各级别的 Topic 列表<br>- **拖拽与排序**：灵活调整 `sort_order`<br>- **语法点与词库关联**：为每个 Topic 配置 `grammarFocus` 与预置词汇<br>- **批量导入/导出**：支持 JSON 标准文件一键导入课程包 |
| **Agent & Prompt** | `/admin/agent-settings` | - **4 大 Agent 独立调优**：修改 Planner, Tutor, Examiner, Summarizer 的 Prompt<br>- **模板变量支持**：支持 `{username}`, `{currentLevel}`, `{topicTitle}` 动态替换<br>- **Prompt 热更新**：无需重启后台服务，实时生效 |
| **LLM 供应与日志** | `/admin/llm` | - **多供应商配置**：管理 OpenAI, Anthropic, DeepSeek, Ollama 等 API Key 与模型<br>- **调用日志审计**：查看 Latency (耗时)、Token 消耗、输入 Prompt 与原始 Output<br>- **成本监控**：全站 Token 支出分析与报错率告警 |
| **学生管理** | `/admin/students` | - **账号 CRUD**：新建学生、重置密码、冻结/激活账号<br>- **级别与进度干预**：手动调整学生 Level (如 A1 → B1)，重置特定 Topic 状态<br>- **学习诊断**：调阅学生历史 Daily Logs 与错词库 |

---

## 6. 全量 API 接口规范

### 6.1 认证接口 (Auth APIs)

```
POST /api/v1/auth/login
  Request:  { "username": "admin", "password": "..." }
  Response: { "token": "JWT_TOKEN", "user": { "id": 1, "role": "SUPER_ADMIN" } }

POST /api/v1/auth/student-login
  Request:  { "email": "student@example.com", "password": "..." }
  Response: { "token": "JWT_TOKEN", "user": { "id": 10, "role": "STUDENT" } }
```

### 6.2 学生学习端接口 (Student APIs)

```
GET /api/v1/student/daily-task
  Headers:  Authorization: Bearer <JWT_TOKEN>
  Response: {
    "topicId": 5,
    "topicTitle": "En el restaurante",
    "grammarFocus": "Presente de Indicativo",
    "inputCard": {
      "vocab": [
        { "word": "la carta", "translation": "菜单", "type": "NOUN" },
        { "word": "recomendar", "translation": "推荐", "type": "VERB" }
      ],
      "conjugation": { "verb": "recomendar", "yo": "recomiendo", "tú": "recomiendas" },
      "goldenPhrase": "¿Me trae la cuenta, por favor?"
    },
    "srsReview": [
      { "vocabId": 102, "word": "reservar", "prompt": "请用西语表达：我想预订一张桌子。" }
    ],
    "scenarioQuestion": "Imagina que estás en un restaurante en Madrid. El camarero te pregunta: '¿Qué desea tomar?'"
  }

POST /api/v1/student/submit-practice
  Request:  {
    "topicId": 5,
    "srsAnswers": [{ "vocabId": 102, "userAnswer": "Quiero reservar una mesa." }],
    "scenarioAnswer": "Hola, para mí una cerveza y un bocadillo, por favor."
  }
  Response: {
    "score": 92,
    "corrections": [
      {
        "original": "Hola, para mí una cerveza...",
        "nativeAlternative": "¡Buenas! Me pones una cerveza...",
        "explanation": "在西班牙，使用 'Me pones...' 表达更为自然。"
      }
    ],
    "newMasteryScore": 0.85
  }

GET /api/v1/student/dashboard
  Response: {
    "currentLevel": "A1",
    "completedTopics": 12,
    "totalTopics": 40,
    "vocabCount": 150,
    "dueReviewCount": 5
  }
```

### 6.3 管理员后台接口 (Admin APIs)

```
// 大纲配置
GET    /api/v1/admin/curriculum?level=A1
POST   /api/v1/admin/curriculum/topic
PUT    /api/v1/admin/curriculum/topic/:id
DELETE /api/v1/admin/curriculum/topic/:id

// Agent 与 LLM 配置
GET    /api/v1/admin/agents
PUT    /api/v1/admin/agents/:agentKey
GET    /api/v1/admin/llm-providers
POST   /api/v1/admin/llm-providers

// LLM 日志与监控
GET    /api/v1/admin/llm-logs?page=1&limit=20&agentKey=TUTOR

// 学生管理
GET    /api/v1/admin/students?search=ping&status=ACTIVE
POST   /api/v1/admin/students
GET    /api/v1/admin/students/:id
PUT    /api/v1/admin/students/:id
POST   /api/v1/admin/students/:id/reset-progress
```

---

## 7. 数据表格展现

下表展示了系统四大 Agent 的职责分工与模型配置策略对比：

| Agent 标识 | Agent 名称 | 核心职责 | 依赖数据库上下文 | 推荐模型/参数设置 |
| :--- | :--- | :--- | :--- | :--- |
| `PLANNER` | 规划 Agent | 评估学生进度，选定每日 Topic 及 SRS 队列 | `User`, `UserTopicProgress`, `UserVocabulary` | 低 Temperature (0.2)，高确定性 |
| `TUTOR` | 教学陪练 Agent | 生成 Input 卡片、语法讲解与情景互动提问 | `Topic`, `User.interests` | 中 Temperature (0.7)，富有创意 |
| `EXAMINER` | 考核 Agent | 提取 SRS 到期错词生成测试微练习 | `UserVocabulary` (nextReviewAt <= NOW) | 低 Temperature (0.3)，考题标准 |
| `SUMMARIZER` | 批改沉淀 Agent | 对比学生输出与地道表达，更新 SRS 周期 | `DailyLog`, `UserVocabulary` | 低 Temperature (0.2)，格式化输出 |

---

## 8. 自动化闭环流程与核心操作指南

### 8.1 第一次启动系统与初始配置

1. **数据库初始化**：
   * 运行 `npx prisma migrate dev` 生成本地 SQLite 数据库文件 `spanish_learning.db`。
   * 系统自动注入预置数据：
     * 默认管理员账号：`admin / admin`
     * 预置 4 大 Agent 的默认 System Prompt
     * 预置 CEFR A1 - C2 的标准课程大纲框架

2. **登录 Admin 后台**：
   * 访问 `/admin` 页面，使用 `admin/admin` 登录。
   * 进入 **LLM 配置**，填写你的 OpenAI / Anthropic / DeepSeek 的 API Key。
   * 进入 **学生管理**，为自己新建一个学生账号，选择初始 CEFR 级别。

3. **开启学习之旅**：
   * 登录学生端应用，每日点击 “开始今日学习”，系统自动串联 4 个阶段，完成输入、复习、输出与批改沉淀。