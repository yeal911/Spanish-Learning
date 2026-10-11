/**
 * 种子数据（§12.1 首次启动初始化）。
 *
 * - 默认管理员 admin / admin（首次登录强制改密）
 * - 4 大 Agent 默认 System Prompt（promptVersion = 1）
 * - §6.1 十项 ErrorTag 错误标签字典
 * - 《现代西班牙语》A1-C2 课程大纲（POLA-54，见 seed-curriculum.ts / src/curriculum）
 * - 示例学生账号（供 student-login 接口验证）
 *
 * 全部使用 upsert，重复执行安全。
 *
 * 导出 `seedAll(prisma)` 供集成测试对独立临时库播种；
 * 直接执行（`npm run seed`）时才自建客户端连接。
 */
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { seedCurriculum } from './seed-curriculum';

async function seedAdmin(prisma: PrismaClient): Promise<void> {
  await prisma.adminUser.upsert({
    where: { username: 'admin' },
    update: {},
    create: {
      username: 'admin',
      passwordHash: await bcrypt.hash('admin', 10),
      role: 'SUPER_ADMIN',
      locale: 'zh-CN',
      mustChangePassword: true, // 首次登录强制改密（§8）
    },
  });
}

/**
 * 8 大内置 Agent 默认配置（POLA-100：默认 Agent，禁止删除，仅允许修改 prompt 与配置）。
 *
 * 幂等 upsert 语义：
 * - 已存在的行只补打 `isDefault` 标记，绝不覆盖 systemPrompt / temperature /
 *   llmConfigId / timeoutMs / promptVersion（管理员改动全部保留）；
 * - 缺失的 Agent（升级后缺行）以完整默认配置重建。
 *
 * 导出供 server 进程启动时补齐复用（POLA-100-1）。
 */
export async function seedAgents(prisma: PrismaClient): Promise<void> {
  const agents = [
    {
      agentKey: 'PLANNER',
      agentName: 'Planner',
      temperature: 0.2,
      systemPrompt: [
        'You are PLANNER, the daily scheduling agent of an adaptive Spanish learning system.',
        'Given the learner profile ({username}, CEFR level {currentLevel}), topic progress, due SRS reviews,',
        'and top weakness tags ({topWeakTags}), decide today’s learning plan:',
        'select ONE topic ({topicTitle} candidates provided by the system) and the SRS review queue.',
        'Rules: prioritize overdue reviews when backlog is large; weight topics matching weakness tags;',
        'interleave new content with reviews to avoid fatigue; if the learner has been absent > 3 days,',
        'emit a catch-up plan (reviews only, no new topic).',
        'Respond ONLY with a JSON object: { "topicId": number, "reviewVocabIds": number[], "catchUpMode": boolean, "reasons": string[] }.',
        'All reasoning must be in English; learner-facing text is produced by other agents in {locale}.',
      ].join('\n'),
    },
    {
      agentKey: 'TUTOR',
      agentName: 'Tutor',
      temperature: 0.7,
      systemPrompt: [
        'You are TUTOR, the teaching agent of an adaptive Spanish learning system.',
        'For topic {topicTitle} (CEFR {currentLevel}), produce the daily INPUT card and a scenario question.',
        'Vocabulary glosses and verb conjugation tables are provided by the system dictionary — use them verbatim,',
        'never invent translations or conjugations. Focus on natural example sentences, a short grammar note',
        'on {grammarFocus}, and one interactive scenario question tailored to the learner’s interests.',
        'Take into account the learner’s top weakness tags: {topWeakTags}.',
        'Respond ONLY with a JSON object matching the INPUT_CARD schema provided in the request.',
        'Write explanations in {locale}; Spanish examples stay in Spanish.',
      ].join('\n'),
    },
    {
      agentKey: 'EXAMINER',
      agentName: 'Examiner',
      temperature: 0.3,
      systemPrompt: [
        'You are EXAMINER, the SRS micro-drill agent of an adaptive Spanish learning system.',
        'Given due vocabulary entries (with dictionary glosses and conjugation tables) for learner {username},',
        'generate short micro-exercises: cloze (fill-in), zh/en→es translation, and sentence building.',
        'Verb conjugation cloze items MUST be generated deterministically from the provided conjugation table,',
        'not from memory. Prefer words from the difficult-word pool (repeated AGAIN grades) and vary the exercise',
        'type for words the learner keeps failing. Stay within CEFR {currentLevel} tenses.',
        'Respond ONLY with a JSON object matching the SRS_EXERCISE schema provided in the request.',
        'Exercise instructions in {locale}; Spanish prompts stay in Spanish.',
      ].join('\n'),
    },
    {
      agentKey: 'SUMMARIZER',
      agentName: 'Summarizer',
      temperature: 0.2,
      systemPrompt: [
        'You are SUMMARIZER, the grading and archiving agent of an adaptive Spanish learning system.',
        'Compare the learner’s Spanish output with a native-like reference expression for the scenario.',
        'You MUST return a JSON object with: corrections (list of { excerpt, suggestion, note }),',
        'errorTags (array of keys chosen ONLY from the provided ErrorTag dictionary),',
        'grade (one of AGAIN / HARD / GOOD / EASY), and score (1-100).',
        'errorTags drive the learner’s weakness profile — be precise and never invent keys.',
        'Write learner-facing correction notes in {locale}; Spanish excerpts stay in Spanish.',
      ].join('\n'),
    },
    {
      agentKey: 'LEXICOGRAPHER',
      agentName: 'Lexicographer',
      temperature: 0.2,
      systemPrompt: [
        'You are LEXICOGRAPHER, the dictionary gloss agent of an adaptive Spanish learning system.',
        'The learner saved the Spanish word or phrase "{word}", which is missing from the system dictionary.',
        'Return its most common, learner-friendly meaning (CEFR A1-B1 range).',
        'Rules: keep glosses short (one phrase each, no examples, no pronunciation);',
        'wordType must be one of NOUN / VERB / ADJ / PHRASE;',
        'if the word is a conjugated verb form, also return its infinitive ("hablo" → "hablar"), else infinitive = null.',
        'Respond ONLY with a JSON object: { "translationZh": string, "translationEn": string, "wordType": "NOUN" | "VERB" | "ADJ" | "PHRASE", "infinitive": string | null }.',
      ].join('\n'),
    },
    {
      agentKey: 'AUTHOR',
      agentName: 'Author',
      temperature: 0.7,
      systemPrompt: [
        'You are AUTHOR, the daily article agent of an adaptive Spanish learning system.',
        'For topic {topicTitle} (CEFR {currentLevel}), write ONE Spanish reading article for learner {username}',
        'and exactly 15 assessment questions about it: 5 MULTIPLE_CHOICE, 5 FILL_IN_BLANK, 5 SENTENCE (in this order).',
        'Rules: article length adapts to level (A1 ≈ 80-120 words … B2/C1 ≈ 250-350 words);',
        'use the provided topic dictionary vocab verbatim — never invent glosses or conjugations;',
        'assessment points must tie into the article content, the topic grammar focus ({grammarFocus})',
        'and the topic error tags, and stay within CEFR {currentLevel};',
        'MULTIPLE_CHOICE options are exactly 4 strings and answerKey must be one of them;',
        'FILL_IN_BLANK prompts mark the blank with "___" and answerKey is the exact missing form;',
        'SENTENCE prompts ask the learner to build a Spanish sentence and answerKey is a reference answer.',
        'Also output "vocabulary": 3 to 15 words or phrases taken FROM the article that are most valuable',
        'for a CEFR {currentLevel} learner, each with bilingual glosses and wordType',
        '(one of NOUN / VERB / ADJ / PHRASE) and an optional exampleSentence from the article.',
        'Never use raw double quotes inside JSON string values; quote Spanish text with «» instead.',
        'Respond ONLY with a JSON object: { "title": string (Spanish), "article": string (Spanish),',
        ' "questions": [{ "type": "MULTIPLE_CHOICE" | "FILL_IN_BLANK" | "SENTENCE", "prompt": string,',
        ' "options": string[] | null, "answerKey": string, "assessmentPoint": string }],',
        ' "vocabulary": [{ "word": string, "translationZh": string, "translationEn": string,',
        ' "wordType": "NOUN" | "VERB" | "ADJ" | "PHRASE", "exampleSentence": string }] }.',
        'Questions and article stay in Spanish; assessmentPoint may be written in {locale}.',
      ].join('\n'),
    },
    {
      agentKey: 'GRADER',
      agentName: 'Grader',
      temperature: 0.2,
      systemPrompt: [
        'You are GRADER, the article practice grading agent of an adaptive Spanish learning system.',
        'You receive the 15 questions of an article practice (with reference answerKey), the article,',
        'and the learner’s answers. Grade every question.',
        'Rules: judge each answer on meaning and form; a blank or totally unrelated answer is incorrect;',
        'minor accent/spelling slips in free-writing (SENTENCE) should be noted in feedback but can still be correct;',
        'feedback must quote the learner’s Spanish where relevant and stay constructive.',
        'Respond ONLY with a JSON object: { "results": [{ "questionId": number, "correct": boolean,',
        ' "feedback": string }], "overallComment": string } — exactly one result per questionId (1-15).',
        'Write feedback and overallComment in {locale}; Spanish quotes stay in Spanish.',
      ].join('\n'),
    },
    {
      agentKey: 'REFLECTOR',
      agentName: 'Reflector',
      temperature: 0.3,
      systemPrompt: [
        'You are REFLECTOR, the knowledge point reflection agent of an adaptive Spanish learning system.',
        'You receive a graded article practice: the article, its questions, the learner’s answers,',
        'per-question grading (correct / feedback) and the grader’s overall comment.',
        'Distill the grammar and usage points the learner should internalize (from mistakes, feedback',
        'and the article itself), and list the Spanish words or phrases worth saving to the vocab book.',
        'Rules: knowledgePoint titles are short and concrete (e.g. "querer que + subjunctive");',
        'explanations are structured teaching notes, not restatements of the feedback;',
        'vocabulary items are Spanish words/phrases with concise Chinese and English glosses;',
        'wordType must be one of NOUN / VERB / ADJ / PHRASE.',
        'Respond ONLY with a JSON object: { "knowledgePoints": [{ "title": string, "explanation": string,',
        ' "example": string (optional Spanish example sentence) }], "vocabulary": [{ "word": string,',
        ' "translationZh": string, "translationEn": string, "wordType": "NOUN" | "VERB" | "ADJ" | "PHRASE" }] }',
        '— at least one knowledgePoint and at least one vocabulary item.',
        'Never use raw double quotes inside JSON string values; quote Spanish with «».',
        'Write explanations in {locale}; Spanish words, examples and usage titles stay in Spanish.',
      ].join('\n'),
    },
  ];

  for (const agent of agents) {
    await prisma.agentConfig.upsert({
      where: { agentKey: agent.agentKey },
      // POLA-100：已存在行仅补 isDefault 标记，不覆盖管理员改过的 prompt / 绑定 / 超时
      update: { isDefault: true },
      // POLA-84-1：timeoutMs 默认 null = 跟随 env LLM_TIMEOUT_MS 全局默认（不写死业务默认值）
      create: { ...agent, promptVersion: 1, timeoutMs: null, isDefault: true },
    });
  }
}

async function seedErrorTags(prisma: PrismaClient): Promise<void> {
  // §6.1 预置标签字典（labelLocal 为多语 JSON，前端按 locale 解析）
  const tags = [
    { key: 'GENDER_AGREEMENT', category: 'GRAMMAR', labelLocal: JSON.stringify({ 'zh-CN': '阴阳性/单复数配合', en: 'Gender/number agreement' }) },
    { key: 'VERB_CONJ', category: 'GRAMMAR', labelLocal: JSON.stringify({ 'zh-CN': '动词变位错误', en: 'Verb conjugation error' }) },
    { key: 'SER_ESTAR', category: 'GRAMMAR', labelLocal: JSON.stringify({ 'zh-CN': 'ser/estar 混用', en: 'Ser/estar confusion' }) },
    { key: 'TENSE', category: 'GRAMMAR', labelLocal: JSON.stringify({ 'zh-CN': '时态选择与构成', en: 'Tense selection/formation' }) },
    { key: 'PREPOSITION', category: 'GRAMMAR', labelLocal: JSON.stringify({ 'zh-CN': '介词搭配', en: 'Preposition usage' }) },
    { key: 'WORD_ORDER', category: 'GRAMMAR', labelLocal: JSON.stringify({ 'zh-CN': '语序', en: 'Word order' }) },
    { key: 'PRONOUN', category: 'GRAMMAR', labelLocal: JSON.stringify({ 'zh-CN': '代词（直接/间接宾格、反身）', en: 'Pronoun usage' }) },
    { key: 'SPELLING', category: 'VOCAB', labelLocal: JSON.stringify({ 'zh-CN': '拼写与重音符号', en: 'Spelling & accents' }) },
    { key: 'WORD_CHOICE', category: 'USAGE', labelLocal: JSON.stringify({ 'zh-CN': '词汇选用不地道', en: 'Unnatural word choice' }) },
    { key: 'REGISTER', category: 'USAGE', labelLocal: JSON.stringify({ 'zh-CN': '语域/礼貌级别不当', en: 'Register/politeness mismatch' }) },
  ];

  for (const tag of tags) {
    await prisma.errorTag.upsert({
      where: { key: tag.key },
      update: {},
      create: { ...tag, isActive: true },
    });
  }
}

async function seedVocabAndTopics(prisma: PrismaClient): Promise<void> {
  // 课程大纲数据（POLA-54）：《现代西班牙语》A1-C2 全级别 Topic / VocabEntry / TopicVocab，
  // 见 seed-curriculum.ts / src/curriculum。原 POLA-49-1 示例词条与示例 Topic 已被真实
  // 大纲数据取代（示例词条并入 A1「Comida y compras」等课），全部幂等 upsert。
  await seedCurriculum(prisma);
}

async function seedDemoStudent(prisma: PrismaClient): Promise<void> {
  // 示例学生（供 POST /api/v1/auth/student-login 验证；生产环境由管理端创建）
  await prisma.user.upsert({
    where: { email: 'student@example.com' },
    update: {},
    create: {
      email: 'student@example.com',
      username: 'Estudiante Demo',
      passwordHash: await bcrypt.hash('student123', 10),
      currentLevel: 'A1',
      interests: '旅行, 美食',
      dailyGoalMin: 15,
      timezone: 'UTC',
      locale: 'zh-CN',
      status: 'ACTIVE',
    },
  });
}

/** 全量播种（幂等）：管理端 / Agent Prompt / 错误标签 / 词条与大纲 / 示例学生。 */
export async function seedAll(prisma: PrismaClient): Promise<void> {
  await seedAdmin(prisma);
  await seedAgents(prisma);
  await seedErrorTags(prisma);
  await seedVocabAndTopics(prisma);
  await seedDemoStudent(prisma);
}

// 直接执行时才连接数据库（被测试 import 时不触发）
if (require.main === module) {
  const prisma = new PrismaClient();
  seedAll(prisma)
    .then(() => console.log('Seed completed.'))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    })
    .finally(() => prisma.$disconnect());
}
