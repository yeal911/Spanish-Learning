# Spanish-Learning 自适应 AI 语言学习系统全量设计文档（v2）

---

## 1. 系统概述与设计目标

本系统是一个独立运行的自适应 AI 西语学习平台（Agentic AI Learning System）。系统围绕语言学习的科学闭环 **“定向输入 (Input) → 温故微练 (SRS Review) → 情景输出 (Active Output) → 实时批改与沉淀 (Feedback & Archive)”** 构建，并将批改结果结构化沉淀为**弱点画像**，反哺每日学习调度，形成“越学越懂你”的数据飞轮。

系统包含两大核心视图：
1. **学生端 (Student UI)**：提供每日 15-20 分钟的沉浸式学习体验，支持卡片阅读、SRS 错词复习、情景答题与 AI 对比反馈，并提供多维进度可视化（趋势、弱点、里程碑、复习预报）。
2. **管理端 (Admin UI)**：提供基于 `admin/admin` 预置凭证的全局掌控能力，支持 **CEFR A1-C2 全级别大纲配置、Agent 提示词与 LLM 供应商热更新、LLM Token 耗时监控、学生全生命周期管理与进度干预**，以及**群体学习分析与风险预警**。

### 1.1 核心设计目标

| 目标 | 设计手段 |
| :--- | :--- |
| **学习效率** | 科学的 SRS 间隔算法（SM-2 起步）、错误标签驱动的弱点画像与定向微练、Planner 多信号调度（到期复习 + 弱点 + 间隔穿插）、缺勤补课机制、内容缓存降低延迟与成本 |
| **进度可见性** | 学习事件流与分析引擎、多维掌握度模型（词汇/语法/听力/输出）、学生 Dashboard v2（趋势/弱点/里程碑/复习预报）、管理端群体分析与 at-risk 预警 |
| **工程规范性** | 结构化错误码（后端零本地化文案）、全链路 ISO-8601 UTC 时间戳、i18n 翻译键体系、Prompt 版本化与缓存失效机制 |

### 1.2 架构原则

1. **后端不产生本地化文案**：所有用户可见文案由前端按 `User.locale` 通过翻译键解析；后端 API 只返回错误码与结构化详情。
2. **一切时间戳皆 UTC**：数据库与 API 的时间一律 ISO-8601 UTC（`YYYY-MM-DDTHH:mm:ssZ`）；“每日”的日界按 `User.timezone` 在服务端换算。
3. **反馈必须结构化**：Agent 的自由文本输出仅用于展示；进入算法与调度链路的数据一律为结构化 JSON（错误标签、评分档位、掌握度分值）。
4. **LLM 调用可缓存、可审计、可降级**：同参数内容命中缓存则零调用；每次调用落 `LlmCallLog`；供应商故障可切换。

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
┌────────────────────────────────────────────────────────────────────────────────────────────────┐
│                                  Node.js / TypeScript Backend                                  │
│                                                                                                │
│  ┌───────────────────────┐   ┌───────────────────────┐   ┌──────────────────────────────────┐  │
│  │   Auth & RBAC Module  │   │   Admin Management    │   │   Student Learning Engine        │  │
│  │  (JWT / Admin/Student)│   │ (Curriculum/LLM/Users)│   │   (4-Step Workflow Exec)         │  │
│  └───────────────────────┘   └───────────────────────┘   └────────────┬─────────────────────┘  │
│                                                                    │                           │
│  ┌─────────────────────────────────────────────────────────────────┴────────────────────────┐  │
│  │                                   Agent Engine                                           │  │
│  │    Planner Agent │ Tutor Agent │ Examiner Agent │ Summarizer Agent                       │  │
│  └──────────────────────────────────────┬───────────────────────────────────────────────────┘  │
│                                         │                                                      │
│  ┌──────────────────────────────┐       │       ┌──────────────────────────────────────────┐   │
│  │  Weakness Profile Engine     │◄──────┼──────►│  Analytics Engine (事件流/趋势/预测)      │   │
│  │  (错误标签→弱点画像→调度)    │       │       │  (LearningEvent → Dashboard/Admin 报表)  │   │
│  └──────────────────────────────┘       │       └──────────────────────────────────────────┘   │
│                                         │                                                      │
│  ┌──────────────────────────────┐       │       ┌──────────────────────────────────────────┐   │
│  │  Content Cache               │◄──────┘       │   SQLite + Prisma ORM                     │   │
│  │  (topic:level:type:ver 命中) │               │   (Local Database)                        │   │
│  └──────────────────────────────┘               └──────────────────────────────────────────┘   │
└────────────────────────────────────────────────────────────────────────────────────────────────┘
                                                 │
                                 ┌───────────────┴───────────────┐
                                 ▼                               ▼
                    ┌────────────────────────┐      ┌────────────────────────┐
                    │     LLM Providers      │      │   TTS Provider (可选)  │
                    │(OpenAI/Anthropic/Local)│      │  听力练习语音合成       │
                    └────────────────────────┘      └────────────────────────┘
```

### 2.2 技术选型清单

| 架构层级 | 技术选型 | 说明 |
| :--- | :--- | :--- |
| **后端框架** | Node.js + TypeScript + Express / Fastify | 高性能异步 IO，轻量级 API 路由与 Agent 编排 |
| **ORM & 数据库** | Prisma ORM + SQLite (`better-sqlite3`) | 单文件本地存储，天然支持事务与高效复杂查询 |
| **AI 交互引擎** | Vercel AI SDK / OpenAI SDK | 统一封装不同 LLM 厂商的 API 调用与结构化输出 (JSON Mode) |
| **前端框架** | Vite + React + Tailwind CSS + Lucide Icons | 响应式设计，提供卡片化 UI、语法高亮与后台仪表盘 |
| **i18n** | `i18next`（前端）+ 翻译键 JSON 资源包 | zh-CN / en / es 三语界面，后端零本地化文案 |
| **定时任务** | `node-cron` | 驱动每日打卡提醒、SRS 复习队列计算、分析报表汇总与 at-risk 扫描 |
| **TTS（可选）** | 浏览器 Web Speech API / 供应商 TTS | 听力题型语音合成，零成本起步 |

---

## 3. 完整数据库 Schema 设计 (Prisma/SQLite)

### 3.0 Schema 阅读说明（Prisma 关系字段不是存储列）

下文 Schema 中的 `user User @relation(fields: [userId], ...)` 与 `progresses UserTopicProgress[]` 这类字段是 **Prisma 的关系声明（type-level wiring），不是数据库列**——表中真正存储的只有 `userId Int`、`topicId Int` 这类外键列。阅读时注意三点：

1. **关系必须双侧声明**：`UserTopicProgress.topicId` 外键指向 `Topic`，Prisma 就要求 `Topic` 上必须出现反向声明 `progresses UserTopicProgress[]`（数组表示"一对多"）。因此静态配置表（`Topic`、`VocabEntry`）上出现这些数组字段**不代表它存了任何用户数据**，零存储成本，仅用于生成外键约束与嵌套查询（如 `include: { topic: true }`）。
2. **`@relation(fields: [...], references: [...])`** 把外键列映射为类型化对象引用，方便嵌套读写；实际落库的仍是 `userId`/`topicId` 整型列。
3. **`onDelete: Cascade`** 表示删除被引用行时级联删除引用行（如删除学生即清空其全部学习状态），防止孤儿数据。

**静态与动态分离原则**：`Topic` / `VocabEntry` / `ErrorTag` / `LlmProviderConfig` / `AgentConfig` 为静态配置（管理端维护）；`UserTopicProgress` / `UserVocabulary` / `VocabReviewLog` / `DailyLog` / `LearningEvent` 等用户表**只存学习状态与引用（外键），不复制静态数据**。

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
  locale       String   @default("zh-CN")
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
  timezone       String              @default("UTC")  // 日界计算依据
  locale         String              @default("zh-CN") // 界面与 AI 反馈语言
  status         String              @default("ACTIVE") // ACTIVE, SUSPENDED, ARCHIVED
  notes          String?             // 管理员备注
  lastLoginAt    DateTime?
  lastStudyAt    DateTime?           // 最近一次学习（at-risk 检测依据）
  createdAt      DateTime            @default(now())
  updatedAt      DateTime            @updatedAt

  progresses     UserTopicProgress[]
  vocabularies   UserVocabulary[]
  reviewLogs     VocabReviewLog[]
  dailyLogs      DailyLog[]
  learningEvents LearningEvent[]
  errorTagStats  UserErrorTagStat[]
  skillMastery   UserSkillMastery[]
  llmLogs        LlmCallLog[]
  articlePractices ArticlePractice[]
  knowledgePoints  UserKnowledgePoint[]
}

// -------------------- 2. 大纲与学习进度 --------------------

// CEFR 大纲 Topic 主表（静态配置）
model Topic {
  id            Int                 @id @default(autoincrement())
  level         String              // A1, A2, B1, B2, C1, C2
  sortOrder     Int                 // 排序序号
  title         String              // Topic 名称（如 "En el restaurante"）
  titleLocal    String?             // JSON: {"zh-CN": "在餐厅", "en": "At the restaurant"} 多语标题
  grammarFocus  String?             // 语法重点（如 "Presente de Indicativo"）
  errorTagKeys  String?             // JSON: 该 Topic 训练的错误标签 key 列表，供弱点匹配调度
  createdAt     DateTime            @default(now())
  updatedAt     DateTime            @updatedAt

  // ↓ 反向关系声明，非存储列（见 §3.0 阅读说明）
  progresses    UserTopicProgress[]
  dailyLogs     DailyLog[]
  vocabularies  UserVocabulary[]
  topicVocabs   TopicVocab[]
}

// 词汇字典（静态配置：中英双释义 + 动词变位表，管理端统一维护）
model VocabEntry {
  id              Int       @id @default(autoincrement())
  word            String    @unique // 西语原词/短语（词条形式）
  wordType        String    // NOUN, VERB, ADJ, PHRASE
  translationZh   String    // 中文释义（必填）
  translationEn   String    // 英文释义（必填）
  gender          String?   // NOUN 阴阳性: M, F
  conjugations    String?   // JSON: 动词变位表（wordType=VERB 时必填），结构见 §3.1
  exampleSentence String?   // 西语例句
  isActive        Boolean   @default(true)
  createdAt       DateTime  @default(now())
  updatedAt       DateTime  @updatedAt

  // ↓ 反向关系声明，非存储列
  userVocabularies UserVocabulary[]
  topicVocabs      TopicVocab[]
}

// Topic 预置词汇关联表（静态：大纲规定每个 Topic 教哪些词条）
model TopicVocab {
  id           Int        @id @default(autoincrement())
  topicId      Int
  vocabEntryId Int
  topic        Topic      @relation(fields: [topicId], references: [id], onDelete: Cascade)
  vocabEntry   VocabEntry @relation(fields: [vocabEntryId], references: [id], onDelete: Cascade)

  @@unique([topicId, vocabEntryId])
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

// -------------------- 3. SRS 间隔重复词库 --------------------

// 学生生词与 SRS 状态表（只存学习状态；词条、双义释义、变位在 VocabEntry，不复制）
model UserVocabulary {
  id             Int       @id @default(autoincrement())
  userId         Int
  vocabEntryId   Int
  topicId        Int?      // 首次学习时的来源 Topic
  errorCount     Int       @default(0)
  intervalDays   Float     @default(1.0)    // 当前 SRS 间隔天数（支持 0.5 等小时级间隔）
  easeFactor     Float     @default(2.5)    // SM-2 难度因子 (1.3 - 2.8)
  nextReviewAt   DateTime  @default(now())  // 下次复习时间 (UTC)
  lastReviewedAt DateTime?
  masteryLevel   Int       @default(1)      // 熟练度等级 (1-5)，由间隔里程碑推导
  createdAt      DateTime  @default(now())
  updatedAt      DateTime  @updatedAt

  user           User            @relation(fields: [userId], references: [id], onDelete: Cascade)
  vocabEntry     VocabEntry      @relation(fields: [vocabEntryId], references: [id])
  topic          Topic?          @relation(fields: [topicId], references: [id])
  reviewLogs     VocabReviewLog[]

  @@unique([userId, vocabEntryId])
  @@index([userId, nextReviewAt])
}

// 复习历史日志（间隔更新可解释、可回放）
model VocabReviewLog {
  id             Int          @id @default(autoincrement())
  userId         Int
  vocabId        Int
  grade          String       // AGAIN, HARD, GOOD, EASY
  intervalBefore Float
  intervalAfter  Float
  exerciseType   String?      // CLOZE, TRANSLATION, LISTENING, SENTENCE
  createdAt      DateTime     @default(now())

  user           User         @relation(fields: [userId], references: [id], onDelete: Cascade)
  vocabulary     UserVocabulary @relation(fields: [vocabId], references: [id], onDelete: Cascade)
}

// -------------------- 4. 错误标签与弱点画像 --------------------

// 错误标签字典（预置，管理端可维护）
model ErrorTag {
  id        Int      @id @default(autoincrement())
  key       String   @unique // GENDER_AGREEMENT, VERB_CONJ, SER_ESTAR, PREPOSITION, WORD_ORDER, TENSE, PRONOUN, SPELLING
  category  String   // GRAMMAR, VOCAB, USAGE
  labelLocal String? // JSON: {"zh-CN": "阴阳性配合", "en": "Gender agreement"}
  isActive  Boolean  @default(true)
}

// 学生弱点画像（Planner 调度依据）
model UserErrorTagStat {
  id            Int      @id @default(autoincrement())
  userId        Int
  errorTagKey   String
  hitCount      Int      @default(0)
  weaknessScore Float    @default(0.0) // 0-1，时间衰减加权：近期命中权重高
  lastSeenAt    DateTime
  user          User     @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@unique([userId, errorTagKey])
}

// 多维掌握度（按技能维度，分析引擎滚动计算）
model UserSkillMastery {
  id        Int      @id @default(autoincrement())
  userId    Int
  skill     String   // VOCAB, GRAMMAR, LISTENING, OUTPUT
  score     Float    @default(0.0) // 0.0 - 1.0
  updatedAt DateTime @updatedAt
  user      User     @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@unique([userId, skill])
}

// -------------------- 5. 学习日志与事件流 --------------------

// 每日学习日志表
model DailyLog {
  id               Int      @id @default(autoincrement())
  userId           Int
  topicId          Int
  date             DateTime @default(now()) // UTC
  durationSec      Int?     // 本次学习时长（秒）
  userResponse     String?  // 学生输入的西语表达
  feedbackSummary  String?  // Summarizer 批改结果 (JSON/Markdown，仅展示用)
  exerciseResults  String?  // JSON: [{ "exerciseId": "...", "type": "CLOZE", "correct": true }]
  errorTags        String?  // JSON: ["VERB_CONJ", "GENDER_AGREEMENT"] 本次批改命中的标签
  score            Int?     // 当次练习打分 (1-100)

  user             User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  topic            Topic    @relation(fields: [topicId], references: [id])
}

// 学习事件流（分析引擎唯一数据源，只追加不修改）
model LearningEvent {
  id        Int      @id @default(autoincrement())
  userId    Int
  type      String   // SESSION_START, EXERCISE_ANSWER, REVIEW_GRADE, SESSION_END
  payload   String   // JSON: 事件详情（题干 ID、结果、耗时等）
  createdAt DateTime @default(now()) // UTC
  user      User     @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@index([userId, createdAt])
  @@index([userId, type, createdAt])
}

// -------------------- 5.5 每日文章练习（POLA-79 / POLA-80 / POLA-103） --------------------

// 每日文章练习：文章 + 15 题 + 作答 + 批改 + 生词 + 知识点总结全量沉淀（POLA-103）。
// 不复用 DailyLog：DailyLog 绑定四阶段闭环的 exerciseResults / feedbackSummary
// 结构，且分析引擎（趋势/streak）以 DailyLog 为数据源，混入异构记录会污染口径。
model ArticlePractice {
  id           Int       @id @default(autoincrement())
  userId       Int
  topicId      Int
  level        String // 生成时 User.currentLevel 快照
  locale       String // 生成时 User.locale 快照（批改反馈语言）
  title        String // 文章标题（西语）
  article      String // 文章正文（西语，级别适配）
  questions    String // JSON: 15 题（5 选择 + 5 填空 + 5 造句，结构见 agents/author.ts）
  answers      String? // JSON: [{ "questionId": 1, "answer": "..." }]（提交时写入）
  grading      String? // JSON: { "results": [{ "questionId", "correct", "feedback" }], "overallComment", "score" }
  score        Int? // 1-100（批改完成时写入；正确数/15×100，下限 1）
  status       String    @default("GENERATED") // GENERATED, SUBMITTED, GRADED（SUBMITTED = 作答已落库、批改未完成/失败，POLA-103 两阶段提交）
  practiceDate DateTime // 练习日 = localDayStartUtc(now, User.timezone)，每日一篇判定依据
  submittedAt  DateTime?
  vocabulary   String? // JSON: AUTHOR 同次调用生成的生词列表 [{ "word", "translationZh", "translationEn", "wordType", "exampleSentence"? }]（POLA-103）
  durationSec  Int? // 作答耗时（秒），提交时随 payload 写入，仅供学生参考（POLA-103）
  summary      String? // JSON: REFLECTOR 知识点总结输出 { "knowledgePoints": [{ "title", "explanation", "example"? }], "vocabulary": [...] }（POLA-103）
  summarizedAt DateTime? // 最近一次总结生成时间（UTC）
  createdAt    DateTime  @default(now())
  updatedAt    DateTime  @updatedAt

  user  User  @relation(fields: [userId], references: [id], onDelete: Cascade)
  topic Topic @relation(fields: [topicId], references: [id])

  @@unique([userId, practiceDate])
}

// 学生知识点沉淀表（POLA-103）：REFLECTOR 总结的结构化知识点入库，
// 关联来源练习与 Topic，供后续复习/弱点分析查询。
model UserKnowledgePoint {
  id          Int      @id @default(autoincrement())
  userId      Int
  practiceId  Int? // 来源 ArticlePractice ID（练习总结入库时写入）
  topicId     Int?
  title       String // 知识点标题（如 "querer que + 虚拟式"）
  explanation String // 结构化讲解（JSON 或 Markdown，按总结原文沉淀）
  errorTagKey String? // 可选：关联 ErrorTag.key
  createdAt   DateTime @default(now()) // UTC

  user User @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@index([userId, createdAt])
}

// -------------------- 6. LLM 与 Agent 配置监控 --------------------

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
  id            Int                @id @default(autoincrement())
  agentKey      String             @unique // "PLANNER", "TUTOR", "EXAMINER", "SUMMARIZER"
  agentName     String             // 显示名称
  systemPrompt  String             // 系统 Prompt (支持 Markdown 与模板占位符)
  temperature   Float              @default(0.7)
  promptVersion Int                @default(1) // Prompt 热更新时递增，触发 ContentCache 失效
  llmConfigId   Int?
  llmConfig     LlmProviderConfig? @relation(fields: [llmConfigId], references: [id])
  updatedAt     DateTime           @updatedAt
}

// LLM 接口调用日志监控表
model LlmCallLog {
  id               Int      @id @default(autoincrement())
  agentKey         String   // 触发 Agent
  userId           Int?     // 关联学生 ID
  cacheHit         Boolean  @default(false) // 是否命中内容缓存（未实际调用）
  promptTokens     Int      @default(0)
  completionTokens Int      @default(0)
  latencyMs        Int      // 耗时 (毫秒)
  requestPrompt    String   // 发送的 Prompt
  responseBody     String   // LLM 响应结果
  status           String   // "SUCCESS", "ERROR"
  errorMessage     String?
  createdAt        DateTime @default(now()) // UTC

  user             User?    @relation(fields: [userId], references: [id])
}

// -------------------- 7. 内容缓存 --------------------

// Agent 生成内容缓存（同参数内容命中则零 LLM 调用）
model ContentCache {
  id            Int      @id @default(autoincrement())
  cacheKey      String   @unique // "{topicId}:{level}:{contentType}:{promptVersion}:{locale}"
  contentType   String   // INPUT_CARD, SCENARIO_QUESTION, SRS_EXERCISE
  content       String   // JSON: 生成结果
  hitCount      Int      @default(0)
  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt
}
```

**Schema 设计说明：**
- 所有 `DateTime` 字段一律存 UTC；`User.timezone` 仅用于“每日任务”日界与前端展示换算。
- **词汇三层结构**：`VocabEntry`（静态字典：中英双释义 + 变位表）→ `TopicVocab`（大纲规定各 Topic 教哪些词）→ `UserVocabulary`（学生 SRS 状态，仅外键引用）。释义修一处、全用户生效；学生表不再复制词条文本。
- `LearningEvent` 只追加不修改，是分析引擎（趋势、streak、预测）的唯一数据源；`DailyLog` 保留为每日聚合快照，便于管理端直接调阅。
- `masteryLevel (1-5)` 不再人工维护，由 `intervalDays` 里程碑推导（见 §4.2）。
- **每日文章练习状态机（POLA-103）**：`ArticlePractice.status` 三态 `GENERATED → SUBMITTED → GRADED`，作答先落库（SUBMITTED）再批改（GRADED），批改失败可从 SUBMITTED 重试；生词列表（`vocabulary`）与知识点总结（`summary`）随练习行沉淀。`UserKnowledgePoint` 独立成表沉淀 REFLECTOR 结构化知识点（关联来源 `practiceId` / `topicId`），是用户长期资产，不绑定单次练习生命周期。
- 主键沿用 `Int autoincrement`（SQLite 下 join 效率高）；如未来演进多租户，迁移路径为：新增 `tenantId` 列 + 复合唯一索引，不改动主键体系。

### 3.1 动词变位表结构（`VocabEntry.conjugations`）

`wordType = VERB` 的词条必须携带变位表（JSON 存储，管理端表单化维护）：

```json
{
  "infinitive": "recomendar",
  "irregular": true,
  "stemChange": "e→ie",
  "reflexive": false,
  "tenses": {
    "PRESENTE":   { "yo": "recomiendo", "tú": "recomiendas", "él": "recomienda", "nosotros": "recomendamos", "vosotros": "recomendáis", "ellos": "recomiendan" },
    "PRETERITO":  { "yo": "recomendé",  "tú": "recomendaste", "él": "recomendó",  "nosotros": "recomendamos", "vosotros": "recomendasteis", "ellos": "recomendaron" },
    "IMPERFECTO": { "yo": "recomendaba", "tú": "recomendabas", "él": "recomendaba", "nosotros": "recomendábamos", "vosotros": "recomendabais", "ellos": "recomendaban" },
    "FUTURO":     { "yo": "recomendaré", "tú": "recomendarás", "él": "recomendará", "nosotros": "recomendaremos", "vosotros": "recomendaréis", "ellos": "recomendarán" },
    "CONDICIONAL":{ "yo": "recomendaría", "tú": "recomendarías", "él": "recomendaría", "nosotros": "recomendaríamos", "vosotros": "recomendaríais", "ellos": "recomendarían" }
  }
}
```

**级别-时态映射**（Tutor/Examiner 按学生 CEFR 级别选取展示与考察的时态，避免超纲）：

| CEFR 级别 | 考察时态 |
| :--- | :--- |
| A1 | PRESENTE |
| A2 | PRESENTE, FUTURO, PRETERITO |
| B1 | + IMPERFECTO, CONDICIONAL |
| B2+ | 全部时态 + 虚拟式（字典扩展 `SUBJUNTIVO` 键） |

**释义与变位是确定性数据，不走 LLM**：输入卡片的词汇释义、动词变位一律取自字典；LLM（Tutor）只负责生成句型、情景与讲解文案。这同时消除了 LLM 编造释义/变位的风险，并让 Examiner 可以直接用变位表**确定性生成**变位填空题（如 "Yo (recomendar) ___ el pescado"）。

---

## 4. 四阶段每日学习流程（Student Workflow）

系统每日通过 **4 个阶段** 引导学生完成闭环学习：

```
┌─────────────────────────────────────────────────────────────────────────────┐
│ 阶段 1：定向输入 (Input)                                                    │
│  - Planner 多信号调度选定 Topic（见 §5）：                                   │
│    到期复习积压 > 阈值 → 复习优先；弱点相关 Topic 加权；新内容与复习穿插      │
│  - Tutor Agent 基于 TopicVocab 预置词条生成输入卡片：                         │
│    3-5 个核心词汇（中英释义取自 VocabEntry 字典，确定性数据）                 │
│    + 1 个关键动词变位（取自字典变位表，按级别选时态）+ 1 个实用句型（LLM 生成）│
│  - 生成内容按 cacheKey 查缓存，命中则零 LLM 调用、毫秒级返回                  │
└────────────────────────────────────────────┬────────────────────────────────┘
                                             ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ 阶段 2：温故微练 (SRS Review)                                                │
│  - Examiner 检索 nextReviewAt <= NOW() (UTC) 的到期词，困难词池优先           │
│  - 生成 1-2 道微练习，题型轮换：填空 (CLOZE) / 中译西 (TRANSLATION) /         │
│    听力选义 (LISTENING, TTS 播报) / 造句 (SENTENCE)                          │
└────────────────────────────────────────────┬────────────────────────────────┘
                                             ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ 阶段 3：情景输出 (Active Output)                                            │
│  - Tutor Agent 结合当前 Topic、学生兴趣与 Top-3 弱点标签设定 1 个真实场景     │
│  - 学生输入西语作答                                                         │
└────────────────────────────────────────────┬────────────────────────────────┘
                                             ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ 阶段 4：实时批改与沉淀 (Feedback & Archive)                                  │
│  - Summarizer 评估输出，给出语法对比 + 结构化 errorTags[] (JSON Schema 约束) │
│  - SRS 四档评分 (AGAIN/HARD/GOOD/EASY) 更新间隔与 easeFactor，写复习日志     │
│  - 更新弱点画像 UserErrorTagStat 与多维掌握度 UserSkillMastery               │
│  - 计算得分写 DailyLog，落 LearningEvent 事件流，更新 UserTopicProgress      │
└─────────────────────────────────────────────────────────────────────────────┘
```

### 4.1 缺勤补课机制

学生超过 3 天未学习时，Planner 进入 **catch-up 模式**：当日任务只排到期复习（不学新 Topic），复习量按剩余每日目标时长裁剪，避免积压劝退。连续完成 2 天 catch-up 后恢复正常调度。

### 4.2 SRS 间隔算法（SM-2 起步，预留 FSRS 演进）

复习评分来源：情景输出由 Summarizer 依据批改结果自动评定；SRS 微练习由作答正误 + 学生自评（“简单/刚好/吃力/忘了”）综合评定。

| 评分 | 间隔更新 | easeFactor 调整 | masteryLevel 影响 |
| :--- | :--- | :--- | :--- |
| `AGAIN` | 重置为 1 天（当日稍后可再排） | -0.20（下限 1.3） | 降 1 级；errorCount +1；进困难词池 |
| `HARD` | `interval × 1.2` | -0.15 | 不变 |
| `GOOD` | `interval × easeFactor` | 不变 | 按里程碑推导 |
| `EASY` | `interval × easeFactor × 1.3` | +0.15（上限 2.8） | 升 1 级 |

- **masteryLevel 里程碑**：间隔 ≥1 天 → L2；≥3 天 → L3；≥7 天 → L4；≥16 天 → L5（视为掌握，退出常规队列）。
- **困难词池**：连续 2 次 `AGAIN` 的词进入池，Examiner 优先抽取并强制换题型（避免同题型反复挫败）。
- 所有间隔计算基于 UTC `nextReviewAt`；`VocabReviewLog` 记录前后间隔，调度可解释、可回放。

---

## 5. Planner 多信号调度设计

Planner 从“level + TODO 线性推进”升级为加权评分调度。每个候选 Topic 计算优先级分：

```
priority(topic) =
    w1 × dueReviewPressure      // 该 Topic 关联到期词占比（复习积压 > 30 词时全局复习优先）
  + w2 × weaknessMatch          // Topic.errorTagKeys 与学生 Top-3 弱点标签的重合度
  + w3 × sequenceBonus          // 大纲 sortOrder 顺序性（保持课程结构感）
  + w4 × interestMatch          // 学生 interests 命中度
```

- **间隔穿插 (interleaving)**：单次任务中新内容与复习内容交替排布（Input → Review → Output 的既有顺序不变，Review 环节内部混合新旧词）。
- **全局规则**：到期复习积压 > 30 词时，当日以复习为主、新 Topic 最多 1 个。
- Prompt 注入上下文：`{username}`, `{currentLevel}`, `{topWeakTags}`, `{dueReviewCount}`, `{catchUpMode}`。

---

## 6. 弱点画像与学习分析

### 6.1 错误标签体系

预置标签字典（`ErrorTag` 表，管理端可维护）：

| key | category | 说明 |
| :--- | :--- | :--- |
| `GENDER_AGREEMENT` | GRAMMAR | 阴阳性/单复数配合 |
| `VERB_CONJ` | GRAMMAR | 动词变位错误 |
| `SER_ESTAR` | GRAMMAR | ser/estar 混用 |
| `TENSE` | GRAMMAR | 时态选择与构成 |
| `PREPOSITION` | GRAMMAR | 介词搭配 |
| `WORD_ORDER` | GRAMMAR | 语序 |
| `PRONOUN` | GRAMMAR | 代词（直接/间接宾格、反身） |
| `SPELLING` | VOCAB | 拼写与重音符号 |
| `WORD_CHOICE` | USAGE | 词汇选用不地道 |
| `REGISTER` | USAGE | 语域/礼貌级别不当 |

Summarizer 的输出 Prompt 强制 JSON Schema：除展示用的对比文本次，必须输出 `errorTags[]`（从字典 key 中选取）。标签命中即更新 `UserErrorTagStat`：`hitCount +1`、`lastSeenAt = now()`、`weaknessScore` 按时间衰减重算（近 7 天命中权重 1.0，30 天前 0.3）。

### 6.2 多维掌握度

`UserSkillMastery` 按四个维度滚动计算（分析引擎每日汇总）：

| skill | 数据来源 |
| :--- | :--- |
| `VOCAB` | SRS 复习正确率 + masteryLevel 分布 |
| `GRAMMAR` | GRAMMAR 类错误标签的弱点得分反推 |
| `LISTENING` | 听力题型正确率 |
| `OUTPUT` | 情景输出得分近 10 次加权均值 |

### 6.3 学生 Dashboard v2 指标

| 指标 | 计算 |
| :--- | :--- |
| streak（连续学习天数） | 按 `User.timezone` 日界聚合 `LearningEvent(SESSION_START)` |
| 近 14 天趋势 | 得分 / 时长 / 复习量时序 |
| Top 弱点标签 | `UserErrorTagStat.weaknessScore` 排序 Top 3 |
| 复习预报 | 未来 7 天按日分桶统计 `nextReviewAt` 到期词量 |
| 里程碑 | 当前级别完成度 + “距下一级别还差 N 个 Topic” |

### 6.4 管理端群体分析与 at-risk 预警

`node-cron` 每日扫描，命中规则即在学生列表打标（供 `/admin/students` 进度干预直接使用）：

| 规则 | 判定 |
| :--- | :--- |
| 疏离风险 | `lastStudyAt` 距今 ≥ 5 天 |
| 下滑风险 | 近 3 次 DailyLog 得分连续下降 |
| 积压风险 | 到期未复习词 > 30 |

---

## 7. 内容缓存与成本控制

- **cacheKey**：`{topicId}:{level}:{contentType}:{promptVersion}:{locale}`。
- **失效机制**：管理端热更新 Prompt 时 `promptVersion +1`，旧缓存自然失效（惰性淘汰，无需主动清理）；Topic 内容变更同样递增版本。
- **可缓存内容**：输入卡片 (INPUT_CARD)、情景问题 (SCENARIO_QUESTION) 按 Topic 级缓存（学生间共享）；SRS 微练习因含个人词库上下文，仅按学生词集合哈希缓存（EXAMINER 输出）。
- **监控口径**：`LlmCallLog.cacheHit` 区分真实调用与缓存命中，管理端成本报表据此展示“缓存节省 Token”。

---

## 8. 管理员后台设计（Admin Management System）

管理员后台使用统一初始凭证 **`admin/admin`** 登录（首次登录强制要求修改密码）。

| 功能模块 | 页面路由 | 关键功能与交互逻辑 |
| :--- | :--- | :--- |
| **大纲配置** | `/admin/curriculum` | - **A1 到 C2 级联标签页**：管理各级别的 Topic 列表<br>- **拖拽与排序**：灵活调整 `sortOrder`<br>- **语法点与词库关联**：为每个 Topic 配置 `grammarFocus`、`errorTagKeys`，并从词汇字典勾选预置词条（`TopicVocab`）<br>- **批量导入/导出**：支持 JSON 标准文件一键导入课程包（含词条与关联） |
| **词汇字典** | `/admin/vocab` | - **词条 CRUD**：西语词/短语、词性、阴阳性、**中文释义 + 英文释义（双必填）**<br>- **动词变位表编辑**：表单化维护各时态六人称变位（§3.1 结构）， irregular/词干变化标记<br>- **批量导入/导出**：JSON 词条包；与 Topic 关联视图（该词出现在哪些 Topic） |
| **Agent & Prompt** | `/admin/agent-settings` | - **4 大 Agent 独立调优**：修改 Planner, Tutor, Examiner, Summarizer 的 Prompt<br>- **模板变量支持**：`{username}`, `{currentLevel}`, `{topicTitle}`, `{topWeakTags}` 动态替换<br>- **Prompt 热更新**：保存即生效并自动递增 `promptVersion`（缓存失效） |
| **LLM 供应与日志** | `/admin/llm` | - **多供应商配置**：管理 OpenAI, Anthropic, DeepSeek, Ollama 等 API Key 与模型<br>- **调用日志审计**：Latency、Token 消耗、缓存命中、输入 Prompt 与原始 Output<br>- **成本监控**：全站 Token 支出分析与报错率告警 |
| **学习分析** | `/admin/analytics` | - **群体指标**：级别分布、日活跃度、平均得分趋势<br>- **at-risk 预警**：疏离/下滑/积压三类风险学生列表，一键跳转干预 |
| **学生管理** | `/admin/students` | - **账号 CRUD**：新建学生、重置密码、冻结/激活账号<br>- **级别与进度干预**：手动调整学生 Level，重置特定 Topic 状态<br>- **学习诊断**：单学生学习报告（趋势、弱点画像、复习积压）与历史 Daily Logs |
| **错误标签维护** | `/admin/error-tags` | 维护 `ErrorTag` 字典（启用/停用、多语标签名） |

---

## 9. 全量 API 接口规范

### 9.1 通用约定

- 认证：`Authorization: Bearer <JWT_TOKEN>`（管理员/学生双角色）。
- 时间：请求与响应中的时间戳一律 ISO-8601 UTC（`YYYY-MM-DDTHH:mm:ssZ`）。
- 语言协商：前端按 `User.locale` 渲染文案；需要本地化的业务文本（如批改解释）由 Agent 按 locale 生成。
- 分页：`?page=1&limit=20`，响应含 `{ "items": [...], "page": 1, "limit": 20, "total": 123 }`。

### 9.2 认证接口 (Auth APIs)

```
POST /api/v1/auth/login
  Request:  { "username": "admin", "password": "..." }
  Response: { "token": "JWT_TOKEN", "user": { "id": 1, "role": "SUPER_ADMIN" } }

POST /api/v1/auth/student-login
  Request:  { "email": "student@example.com", "password": "..." }
  Response: { "token": "JWT_TOKEN", "user": { "id": 10, "role": "STUDENT" } }
```

### 9.3 学生学习端接口 (Student APIs)

```
GET /api/v1/student/daily-task
  Response: {
    "date": "2026-10-09T00:00:00Z",            // 按 User.timezone 换算后的当日日界 (UTC 表示)
    "catchUpMode": false,
    "topicId": 5,
    "topicTitle": "En el restaurante",
    "grammarFocus": "Presente de Indicativo",
    "inputCard": {
      "vocab": [
        { "vocabEntryId": 31, "word": "la carta", "translationZh": "菜单", "translationEn": "menu", "type": "NOUN", "gender": "F" },
        { "vocabEntryId": 42, "word": "recomendar", "translationZh": "推荐", "translationEn": "to recommend", "type": "VERB" }
      ],
      "conjugation": {
        "verb": "recomendar", "tense": "PRESENTE",
        "forms": { "yo": "recomiendo", "tú": "recomiendas", "él": "recomienda", "nosotros": "recomendamos", "vosotros": "recomendáis", "ellos": "recomiendan" }
      },
      "goldenPhrase": "¿Me trae la cuenta, por favor?"
    },
    "srsReview": [
      {
        "vocabId": 102, "word": "reservar", "translationZh": "预订", "translationEn": "to book",
        "exerciseType": "CLOZE",
        "prompt": "Quiero ___ una mesa. (预订 / to book)",
        "audioUrl": null                            // LISTENING 题型时提供 TTS 地址
      }
    ],
    "scenarioQuestion": "Imagina que estás en un restaurante en Madrid. El camarero te pregunta: '¿Qué desea tomar?'"
  }

POST /api/v1/student/submit-practice
  Request:  {
    "topicId": 5,
    "durationSec": 640,
    "srsAnswers": [{ "vocabId": 102, "exerciseType": "CLOZE", "userAnswer": "reservar", "selfGrade": "GOOD" }],
    "scenarioAnswer": "Hola, para mí una cerveza y un bocadillo, por favor."
  }
  Response: {
    "score": 92,
    "corrections": [
      {
        "original": "Hola, para mí una cerveza...",
        "nativeAlternative": "¡Buenas! Me pones una cerveza...",
        "explanation": "在西班牙，使用 'Me pones...' 表达更为自然。",   // 按 User.locale 生成
        "errorTags": ["REGISTER", "WORD_CHOICE"]
      }
    ],
    "srsUpdates": [{ "vocabId": 102, "grade": "GOOD", "nextIntervalDays": 2.5, "nextReviewAt": "2026-10-11T16:30:00Z" }],
    "newMasteryScore": 0.85,
    "skillMastery": { "VOCAB": 0.8, "GRAMMAR": 0.6, "LISTENING": 0.5, "OUTPUT": 0.85 }
  }

POST /api/v1/student/review/:vocabId/grade        // 阶段 2 单独补评（自评修正）
  Request:  { "grade": "AGAIN" }
  Response: { "vocabId": 102, "nextIntervalDays": 1.0, "nextReviewAt": "2026-10-10T16:30:00Z", "masteryLevel": 2 }

GET /api/v1/student/dashboard                      // Dashboard v2
  Response: {
    "currentLevel": "A1",
    "completedTopics": 12,
    "totalTopics": 40,
    "vocabCount": 150,
    "dueReviewCount": 5,
    "streakDays": 6,
    "skillMastery": [ { "skill": "VOCAB", "score": 0.8 }, { "skill": "GRAMMAR", "score": 0.6 },
                      { "skill": "LISTENING", "score": 0.5 }, { "skill": "OUTPUT", "score": 0.85 } ],
    "topWeakTags": [ { "key": "VERB_CONJ", "weaknessScore": 0.72 }, { "key": "GENDER_AGREEMENT", "weaknessScore": 0.55 } ],
    "nextMilestone": { "nextLevel": "A2", "topicsRemaining": 8 }
  }

GET /api/v1/student/progress/trend?from=2026-09-25T00:00:00Z&to=2026-10-09T00:00:00Z
  Response: { "series": [ { "date": "2026-10-08T00:00:00Z", "score": 88, "durationSec": 612, "reviewCount": 9, "studied": true } ] }

GET /api/v1/student/progress/weak-points
  Response: { "weakTags": [ { "key": "VERB_CONJ", "weaknessScore": 0.72, "hitCount": 14, "lastSeenAt": "2026-10-08T16:30:00Z",
                              "suggestedTopics": [ { "topicId": 7, "title": "Los verbos regulares" } ] } ] }

GET /api/v1/student/review-forecast?days=7
  Response: { "forecast": [ { "date": "2026-10-10T00:00:00Z", "dueCount": 12 } ] }
```

### 9.4 管理员后台接口 (Admin APIs)

```
// 大纲配置
GET    /api/v1/admin/curriculum?level=A1
POST   /api/v1/admin/curriculum/topic
PUT    /api/v1/admin/curriculum/topic/:id
DELETE /api/v1/admin/curriculum/topic/:id

// 错误标签字典
GET    /api/v1/admin/error-tags
PUT    /api/v1/admin/error-tags/:key

// 词汇字典
GET    /api/v1/admin/vocab?search=carta&type=VERB&topicId=5
POST   /api/v1/admin/vocab                     // { word, wordType, translationZh, translationEn, gender?, conjugations? }
PUT    /api/v1/admin/vocab/:id
POST   /api/v1/admin/vocab/batch-import        // JSON 词条包（词条 + Topic 关联）
GET    /api/v1/admin/vocab/:id/conjugations    // 变位表结构化读取（表单回显）

// Agent 与 LLM 配置
GET    /api/v1/admin/agents
PUT    /api/v1/admin/agents/:agentKey          // 保存后 promptVersion +1，缓存失效
GET    /api/v1/admin/llm-providers
POST   /api/v1/admin/llm-providers

// LLM 日志与监控
GET    /api/v1/admin/llm-logs?page=1&limit=20&agentKey=TUTOR&cacheHit=false

// 学习分析
GET    /api/v1/admin/analytics/overview        // 级别分布、活跃度、平均得分趋势、at-risk 列表
GET    /api/v1/admin/students/:id/learning-report
  Response: {
    "trend": [ ... ],                          // 同 /student/progress/trend
    "weakTags": [ ... ],                       // 同 /student/progress/weak-points
    "dueBacklog": 23,                          // 复习积压
    "riskFlags": ["SLIDING_SCORE", "REVIEW_BACKLOG"]
  }

// 学生管理
GET    /api/v1/admin/students?search=ping&status=ACTIVE&risk=REVIEW_BACKLOG
POST   /api/v1/admin/students
GET    /api/v1/admin/students/:id
PUT    /api/v1/admin/students/:id
POST   /api/v1/admin/students/:id/reset-progress
```

### 9.5 统一错误码规范

后端只返回 `MODULE_REASON_CODE` 与结构化详情，**不返回本地化文案**；前端按 `i18n.t('error.<CODE>')` 渲染。

| 错误码 | HTTP | 说明 |
| :--- | :--- | :--- |
| `AUTH_INVALID_TOKEN` | 401 | Token 无效/过期 |
| `AUTH_FORBIDDEN` | 403 | 越权访问 |
| `VALIDATION_INVALID_PARAM` | 400 | 参数校验失败 |
| `SRS_VOCAB_NOT_FOUND` | 404 | 复习词汇不存在 |
| `SRS_INVALID_GRADE` | 400 | 非法评分档位 |
| `TOPIC_NOT_FOUND` | 404 | Topic 不存在 |
| `CONTENT_GENERATION_FAILED` | 500 | Agent 生成失败 |
| `LLM_PROVIDER_UNAVAILABLE` | 503 | 供应商不可用（可切换备用供应商） |
| `LLM_TIMEOUT` | 504 | LLM 超时 |
| `RATE_LIMITED` | 429 | 触发限流 |

错误响应信封：

```json
{
  "error": {
    "code": "SRS_INVALID_GRADE",
    "details": { "field": "grade", "allowed": ["AGAIN", "HARD", "GOOD", "EASY"] },
    "requestId": "req_8f3a2b",
    "timestamp": "2026-10-09T16:30:00Z"
  }
}
```

---

## 10. i18n / UTC / 多租户设计

### 10.1 i18n 检查清单

- [ ] 前端所有用户可见文案走翻译键（`i18n.t('student.dashboard.dueReviewCount')`），资源包按 `zh-CN / en / es` 三语维护。
- [ ] 后端 API 只输出 code + details；错误文案由前端解析。
- [ ] 需要本地化的业务文本（批改 explanation、Topic 标题）用 localized JSON（`{ "zh-CN": "...", "es": "..." }`）或由 Agent 按 `User.locale` 生成。
- [ ] 词汇释义在字典层双语持久化（`VocabEntry.translationZh` / `translationEn` 双必填），前端按 locale 选用展示；未来新增界面语言时扩展字典列，不触碰用户表。
- [ ] Agent System Prompt 内嵌输出语言指令：`{locale}` 模板变量控制批改解释语言（西语例句本身保持西语）。

### 10.2 UTC 与时区

- [ ] DB 与 API 时间戳一律 ISO-8601 UTC；`nextReviewAt <= NOW()` 等比较统一在 UTC 下进行。
- [ ] “每日任务”日界按 `User.timezone` 计算（服务端取 UTC 换算为本地日界，再转回 UTC 存储）。
- [ ] streak、日趋势、复习预报的分桶均以 `User.timezone` 日界为准。

### 10.3 多租户预留

- [ ] 单租户部署不引入 `tenantId`；演进路径：新增 `tenantId` 列 + 复合唯一索引 + 路由层租户上下文注入，主键体系不变。
- [ ] `LlmProviderConfig` / `AgentConfig` 设计为全局配置（多租户时升级为租户级覆盖表）。

---

## 11. Agent 职责与模型配置策略

| Agent 标识 | Agent 名称 | 核心职责 | 依赖数据库上下文 | 输出结构 | 推荐模型/参数设置 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `PLANNER` | 规划 Agent | 多信号加权调度，选定每日 Topic 及 SRS 队列 | `User`, `UserTopicProgress`, `UserVocabulary`, `UserErrorTagStat` | 调度决策（topicId + 复习词表） | 低 Temperature (0.2)，高确定性 |
| `TUTOR` | 教学陪练 Agent | 生成 Input 卡片（释义/变位取自字典）、语法讲解与情景互动提问 | `Topic`, `TopicVocab`/`VocabEntry`, `User.interests`, `UserErrorTagStat` | JSON（卡片/情景题），可缓存 | 中 Temperature (0.7)，富有创意 |
| `EXAMINER` | 考核 Agent | 提取到期词（困难词池优先）生成多题型微练习；动词变位填空直接由字典变位表确定性生成 | `UserVocabulary` (nextReviewAt <= NOW), `VocabEntry` | JSON（题型 + 题干） | 低 Temperature (0.3)，考题标准 |
| `SUMMARIZER` | 批改沉淀 Agent | 对比学生输出与地道表达，输出结构化错误标签与四档评分 | `DailyLog`, `UserVocabulary`, `ErrorTag` | JSON Schema 强约束（corrections + errorTags + grade） | 低 Temperature (0.2)，格式化输出 |

---

## 12. 自动化闭环流程与核心操作指南

### 12.1 第一次启动系统与初始配置

1. **数据库初始化**：
   * 运行 `npx prisma migrate dev` 生成本地 SQLite 数据库文件 `spanish_learning.db`。
   * 系统自动注入预置数据：
     * 默认管理员账号：`admin / admin`
     * 预置 4 大 Agent 的默认 System Prompt（`promptVersion = 1`）
     * 预置 `ErrorTag` 错误标签字典（§6.1 十项）
     * 预置 `VocabEntry` 词汇字典（常用词条含中英双释义；高频动词含 §3.1 变位表）
     * 预置 CEFR A1 - C2 的标准课程大纲框架（Topic + `TopicVocab` 词条关联）

2. **登录 Admin 后台**：
   * 访问 `/admin` 页面，使用 `admin/admin` 登录（首次登录强制改密）。
   * 进入 **LLM 配置**，填写你的 OpenAI / Anthropic / DeepSeek 的 API Key。
   * 进入 **学生管理**，为自己新建一个学生账号，选择初始 CEFR 级别、时区与界面语言。

3. **开启学习之旅**：
   * 登录学生端应用，每日点击 “开始今日学习”，系统自动串联 4 个阶段，完成输入、复习、输出与批改沉淀。
   * Dashboard 实时展示 streak、多维掌握度、弱点标签与复习预报。

### 12.2 定时任务 (`node-cron`)

| 任务 | 频率 | 说明 |
| :--- | :--- | :--- |
| at-risk 扫描 | 每日 06:00 UTC | 疏离/下滑/积压三类规则检测，打标供管理端 |
| 掌握度汇总 | 每日 06:30 UTC | 重算 `UserSkillMastery` 与 `UserErrorTagStat.weaknessScore` |
| 打卡提醒 | 每日按用户本地时区 | 未学习学生提醒（可接邮件/推送通道） |

---

## 13. 实施路线图

| 阶段 | 内容 | 交付物 |
| :--- | :--- | :--- |
| **P0 地基** | 项目脚手架、Prisma Schema 全量落地（含词汇字典 `VocabEntry`/`TopicVocab` 与变位表）、Auth/RBAC、统一错误码信封、i18n 基建、UTC 规范 | 可运行骨架 + 规范中间件 |
| **P0 核心闭环** | 4 Agent 引擎、四阶段学习流程、SRS 算法（SM-2 + 四档评分）、错误标签与弱点画像、DailyLog + LearningEvent 落库 | 学生端最小可用学习闭环 |
| **P1 体验与可见性** | Dashboard v2（trend / weak-points / forecast API）、Planner 多信号调度 + catch-up、ContentCache、管理端学生 CRUD 与诊断 | 双端完整功能 |
| **P2 增强项** | 管理端 `/admin/analytics` 群体分析与 at-risk、练习多样化（cloze/翻译/听力 TTS）、错误标签维护页、成本报表 | 全量交付 |

依赖关系：P0 两项可并行；P1 的调度依赖 SRS 与弱点画像先落地；P2 依赖事件流数据积累。
