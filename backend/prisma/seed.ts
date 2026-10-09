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

/** §3.1 动词变位表结构：五时态 × 六人称。 */
function conjugation(
  infinitive: string,
  irregular: boolean,
  stemChange: string | null,
  tenses: Record<string, [string, string, string, string, string, string]>,
): string {
  const persons = ['yo', 'tú', 'él', 'nosotros', 'vosotros', 'ellos'];
  const tenseMap: Record<string, Record<string, string>> = {};
  for (const [tense, forms] of Object.entries(tenses)) {
    tenseMap[tense] = Object.fromEntries(persons.map((p, i) => [p, forms[i]]));
  }
  return JSON.stringify({ infinitive, irregular, stemChange, reflexive: false, tenses: tenseMap });
}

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

async function seedAgents(prisma: PrismaClient): Promise<void> {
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
  ];

  for (const agent of agents) {
    await prisma.agentConfig.upsert({
      where: { agentKey: agent.agentKey },
      update: {},
      create: { ...agent, promptVersion: 1 },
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
  // 示例词汇字典：中英双释义必填；动词携带 §3.1 五时态变位表
  const vocab = [
    {
      word: 'la carta',
      wordType: 'NOUN',
      translationZh: '菜单',
      translationEn: 'menu',
      gender: 'F',
      exampleSentence: '¿Me trae la carta, por favor?',
    },
    {
      word: 'la cuenta',
      wordType: 'NOUN',
      translationZh: '账单',
      translationEn: 'bill, check',
      gender: 'F',
      exampleSentence: 'La cuenta, por favor.',
    },
    {
      word: 'el camarero',
      wordType: 'NOUN',
      translationZh: '服务员',
      translationEn: 'waiter',
      gender: 'M',
      exampleSentence: 'El camarero es muy amable.',
    },
    {
      word: 'el pescado',
      wordType: 'NOUN',
      translationZh: '鱼（食用）',
      translationEn: 'fish (food)',
      gender: 'M',
      exampleSentence: 'De primero, pescado.',
    },
    {
      word: 'recomendar',
      wordType: 'VERB',
      translationZh: '推荐',
      translationEn: 'to recommend',
      conjugations: conjugation('recomendar', true, 'e→ie', {
        PRESENTE: ['recomiendo', 'recomiendas', 'recomienda', 'recomendamos', 'recomendáis', 'recomiendan'],
        PRETERITO: ['recomendé', 'recomendaste', 'recomendó', 'recomendamos', 'recomendasteis', 'recomendaron'],
        IMPERFECTO: ['recomendaba', 'recomendabas', 'recomendaba', 'recomendábamos', 'recomendabais', 'recomendaban'],
        FUTURO: ['recomendaré', 'recomendarás', 'recomendará', 'recomendaremos', 'recomendaréis', 'recomendarán'],
        CONDICIONAL: ['recomendaría', 'recomendarías', 'recomendaría', 'recomendaríamos', 'recomendaríais', 'recomendarían'],
      }),
      exampleSentence: 'Te recomiendo el pescado.',
    },
    {
      word: 'pedir',
      wordType: 'VERB',
      translationZh: '点（菜）；请求',
      translationEn: 'to order (food); to ask for',
      conjugations: conjugation('pedir', true, 'e→i', {
        PRESENTE: ['pido', 'pides', 'pide', 'pedimos', 'pedís', 'piden'],
        PRETERITO: ['pedí', 'pediste', 'pidió', 'pedimos', 'pedisteis', 'pidieron'],
        IMPERFECTO: ['pedía', 'pedías', 'pedía', 'pedíamos', 'pedíais', 'pedían'],
        FUTURO: ['pediré', 'pedirás', 'pedirá', 'pediremos', 'pediréis', 'pedirán'],
        CONDICIONAL: ['pediría', 'pedirías', 'pediría', 'pediríamos', 'pediríais', 'pedirían'],
      }),
      exampleSentence: 'Quiero pedir una paella.',
    },
    {
      word: 'ser',
      wordType: 'VERB',
      translationZh: '是（本质属性）',
      translationEn: 'to be (essence/identity)',
      conjugations: conjugation('ser', true, null, {
        PRESENTE: ['soy', 'eres', 'es', 'somos', 'sois', 'son'],
        PRETERITO: ['fui', 'fuiste', 'fue', 'fuimos', 'fuisteis', 'fueron'],
        IMPERFECTO: ['era', 'eras', 'era', 'éramos', 'erais', 'eran'],
        FUTURO: ['seré', 'serás', 'será', 'seremos', 'seréis', 'serán'],
        CONDICIONAL: ['sería', 'serías', 'sería', 'seríamos', 'seríais', 'serían'],
      }),
      exampleSentence: 'La paella es típica de Valencia.',
    },
    {
      word: 'estar',
      wordType: 'VERB',
      translationZh: '在；处于（状态/位置）',
      translationEn: 'to be (state/location)',
      conjugations: conjugation('estar', true, null, {
        PRESENTE: ['estoy', 'estás', 'está', 'estamos', 'estáis', 'están'],
        PRETERITO: ['estuve', 'estuviste', 'estuvo', 'estuvimos', 'estuvisteis', 'estuvieron'],
        IMPERFECTO: ['estaba', 'estabas', 'estaba', 'estábamos', 'estabais', 'estaban'],
        FUTURO: ['estaré', 'estarás', 'estará', 'estaremos', 'estaréis', 'estarán'],
        CONDICIONAL: ['estaría', 'estarías', 'estaría', 'estaríamos', 'estaríais', 'estarían'],
      }),
      exampleSentence: 'El restaurante está en el centro.',
    },
    {
      word: 'rico',
      wordType: 'ADJ',
      translationZh: '好吃的；富有的',
      translationEn: 'delicious; rich',
      exampleSentence: 'Este gazpacho está muy rico.',
    },
    {
      word: '¿Me trae…, por favor?',
      wordType: 'PHRASE',
      translationZh: '请您给我拿来……（礼貌点单句式）',
      translationEn: 'Could you bring me…, please?',
      exampleSentence: '¿Me trae la cuenta, por favor?',
    },
  ];

  for (const entry of vocab) {
    await prisma.vocabEntry.upsert({
      where: { word: entry.word },
      update: {},
      create: { ...entry, isActive: true },
    });
  }

  // 示例 CEFR A1 大纲 Topic（titleLocal 多语 JSON）
  const topics = [
    {
      level: 'A1',
      sortOrder: 1,
      title: 'En el restaurante',
      titleLocal: JSON.stringify({ 'zh-CN': '在餐厅', en: 'At the restaurant', es: 'En el restaurante' }),
      grammarFocus: 'Presente de Indicativo; ser vs estar',
      errorTagKeys: JSON.stringify(['GENDER_AGREEMENT', 'SER_ESTAR', 'VERB_CONJ']),
    },
    {
      level: 'A1',
      sortOrder: 2,
      title: 'Presentarse',
      titleLocal: JSON.stringify({ 'zh-CN': '自我介绍', en: 'Introducing yourself', es: 'Presentarse' }),
      grammarFocus: 'Ser (yo/tú/él); llamarse',
      errorTagKeys: JSON.stringify(['VERB_CONJ', 'WORD_ORDER']),
    },
  ];

  for (const topic of topics) {
    const existing = await prisma.topic.findFirst({
      where: { level: topic.level, sortOrder: topic.sortOrder },
    });
    if (!existing) {
      await prisma.topic.create({ data: topic });
    }
  }

  // TopicVocab 关联：Topic 1 (En el restaurante) 关联全部示例词条；Topic 2 关联 ser/estar
  const restaurantTopic = await prisma.topic.findFirstOrThrow({
    where: { level: 'A1', sortOrder: 1 },
  });
  const introTopic = await prisma.topic.findFirstOrThrow({
    where: { level: 'A1', sortOrder: 2 },
  });

  const allEntries = await prisma.vocabEntry.findMany();
  for (const entry of allEntries) {
    await prisma.topicVocab.upsert({
      where: { topicId_vocabEntryId: { topicId: restaurantTopic.id, vocabEntryId: entry.id } },
      update: {},
      create: { topicId: restaurantTopic.id, vocabEntryId: entry.id },
    });
  }
  for (const word of ['ser', 'estar']) {
    const entry = await prisma.vocabEntry.findUniqueOrThrow({ where: { word } });
    await prisma.topicVocab.upsert({
      where: { topicId_vocabEntryId: { topicId: introTopic.id, vocabEntryId: entry.id } },
      update: {},
      create: { topicId: introTopic.id, vocabEntryId: entry.id },
    });
  }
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
