/**
 * POLA-76 验收测试：学生生词本（lookup / add / list / delete）。
 *
 * 用两个学生账号对独立临时 SQLite 库验证：
 * 1. 解析链：字典精确匹配 + 动词变位反查（hablo → hablar）；
 * 2. 幂等：重复添加 added=false，删除后可重新入本；topicId 回填来源 Topic；
 * 3. 词典外生词：显式双释义（API 兼容）或 LEXICOGRAPHER LLM 生成释义创建
 *    私有词条，其他学生 lookup / list 均不可见；
 * 4. 越权：学生 B 无法删除学生 A 的生词（SRS_VOCAB_NOT_FOUND）；
 * 5. 参数校验：VOCAB_WORD_INVALID / VOCAB_TRANSLATION_REQUIRED / RBAC；
 * 6. LLM 释义（gloss 端点 + 入本动词取原型）：离线回退与 mock 供应商真实路径。
 */
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

// ---- 必须先于任何业务 import：隔离临时库 + 强制离线 LLM 回退 ----
const TMP_DIR = mkdtempSync(path.join(tmpdir(), 'spanish-learning-vocabbook-test-'));
process.env.DATABASE_URL = `file:${path.join(TMP_DIR, 'vocabbook-test.db')}`;
process.env.LLM_API_KEY = '';
process.env.OPENAI_API_KEY = '';
process.env.LLM_OFFLINE_FALLBACK = 'true';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { buildApp } = require('../app');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const prisma = require('../lib/prisma').default;
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { seedAll } = require('../../prisma/seed');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const bcrypt = require('bcryptjs');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { resolveGlossEntryWord } = require('../services/vocab-book');

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import type { User } from '@prisma/client';

const BACKEND_ROOT = path.resolve(__dirname, '../..');

let app: FastifyInstance;
let studentA: User;
let studentB: User;
let tokenA = '';
let tokenB = '';
let adminToken = '';
let topicId = 0;

before(async () => {
  execSync('npx prisma migrate deploy', { cwd: BACKEND_ROOT, stdio: 'pipe' });
  await seedAll(prisma);
  app = await buildApp();
  await app.ready();

  // 第二个学生账号（验证私有词条与生词本数据隔离）
  studentB = await prisma.user.create({
    data: {
      username: 'Estudiante Vocab B',
      email: 'vocab-student-b@example.com',
      passwordHash: await bcrypt.hash('vocab-b-123', 10),
    },
  });

  const loginA = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/student-login',
    payload: { identifier: 'student@example.com', password: 'student123' },
  });
  assert.equal(loginA.statusCode, 200);
  tokenA = loginA.json().token as string;

  const loginB = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/student-login',
    payload: { identifier: 'vocab-student-b@example.com', password: 'vocab-b-123' },
  });
  assert.equal(loginB.statusCode, 200);
  tokenB = loginB.json().token as string;

  const adminLogin = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { username: 'admin', password: 'admin' },
  });
  assert.equal(adminLogin.statusCode, 200);
  adminToken = adminLogin.json().token as string;

  studentA = await prisma.user.findUniqueOrThrow({ where: { email: 'student@example.com' } });
  const topic = await prisma.topic.findFirstOrThrow({ orderBy: { id: 'asc' } });
  topicId = topic.id;
});

after(async () => {
  await app.close();
  await prisma.$disconnect();
  rmSync(TMP_DIR, { recursive: true, force: true });
});

const authHeaders = (token: string) => ({ authorization: `Bearer ${token}` });

test('解析链：字典精确匹配 + 动词变位反查（hablo → hablar）', async () => {
  const exact = await app.inject({
    method: 'GET',
    url: `/api/v1/student/vocab-book/lookup?word=${encodeURIComponent('el libro')}`,
    headers: authHeaders(tokenA),
  });
  assert.equal(exact.statusCode, 200);
  assert.equal(exact.json().found, true);
  assert.equal(exact.json().entry.word, 'el libro');
  assert.equal(exact.json().alreadyInBook, false);

  const conjugated = await app.inject({
    method: 'GET',
    url: '/api/v1/student/vocab-book/lookup?word=hablo',
    headers: authHeaders(tokenA),
  });
  assert.equal(conjugated.statusCode, 200);
  assert.equal(conjugated.json().found, true);
  assert.equal(conjugated.json().entry.word, 'hablar');
  assert.equal(conjugated.json().entry.translationZh, '说话');
  assert.equal(conjugated.json().entry.translationEn, 'to speak');
  assert.equal(conjugated.json().alreadyInBook, false);

  const unknown = await app.inject({
    method: 'GET',
    url: '/api/v1/student/vocab-book/lookup?word=chiquito',
    headers: authHeaders(tokenA),
  });
  assert.equal(unknown.statusCode, 200);
  assert.equal(unknown.json().found, false);
  assert.equal(unknown.json().entry, null);
});

test('加入生词本：变位词入本 + 幂等 + 来源 Topic + 删除后重加', async () => {
  const add = await app.inject({
    method: 'POST',
    url: '/api/v1/student/vocab-book',
    headers: authHeaders(tokenA),
    payload: { word: 'hablo', topicId },
  });
  assert.equal(add.statusCode, 200);
  assert.equal(add.json().added, true);
  assert.equal(add.json().entry.word, 'hablar');
  const vocabId = add.json().vocabId as number;
  assert.ok(vocabId > 0);

  // 重复添加幂等：added=false，vocabId 不变，topicId 不被清空
  const again = await app.inject({
    method: 'POST',
    url: '/api/v1/student/vocab-book',
    headers: authHeaders(tokenA),
    payload: { word: 'hablo', topicId },
  });
  assert.equal(again.statusCode, 200);
  assert.equal(again.json().added, false);
  assert.equal(again.json().vocabId, vocabId);

  const row = await prisma.userVocabulary.findUniqueOrThrow({
    where: { id: vocabId },
  });
  assert.equal(row.userId, studentA.id);
  assert.equal(row.topicId, topicId);

  // lookup 反映已收录状态
  const lookup = await app.inject({
    method: 'GET',
    url: '/api/v1/student/vocab-book/lookup?word=hablo',
    headers: authHeaders(tokenA),
  });
  assert.equal(lookup.json().alreadyInBook, true);

  // 列表：词 + 中英释义 + 来源 Topic + SRS 字段
  const list = await app.inject({
    method: 'GET',
    url: `/api/v1/student/vocab-book?topicId=${topicId}`,
    headers: authHeaders(tokenA),
  });
  assert.equal(list.statusCode, 200);
  const item = list.json().items.find((i: { word: string }) => i.word === 'hablar');
  assert.ok(item);
  assert.equal(item.translationZh, '说话');
  assert.equal(item.translationEn, 'to speak');
  assert.equal(item.topicId, topicId);
  assert.ok(item.topicTitle);
  assert.equal(item.masteryLevel, 1);
  assert.ok(item.nextReviewAt.endsWith('Z'));
  assert.ok(item.createdAt.endsWith('Z'));

  // 删除 → 再删 404 → 重加 added=true
  const remove = await app.inject({
    method: 'DELETE',
    url: `/api/v1/student/vocab-book/${vocabId}`,
    headers: authHeaders(tokenA),
  });
  assert.equal(remove.statusCode, 200);
  assert.equal(remove.json().vocabId, vocabId);

  const removeAgain = await app.inject({
    method: 'DELETE',
    url: `/api/v1/student/vocab-book/${vocabId}`,
    headers: authHeaders(tokenA),
  });
  assert.equal(removeAgain.statusCode, 404);
  assert.equal(removeAgain.json().error.code, 'SRS_VOCAB_NOT_FOUND');

  const readd = await app.inject({
    method: 'POST',
    url: '/api/v1/student/vocab-book',
    headers: authHeaders(tokenA),
    payload: { word: 'hablo', topicId },
  });
  assert.equal(readd.statusCode, 200);
  assert.equal(readd.json().added, true);
});

test('词典外生词：私有词条创建 + topicId 回填 + 其他学生不可见', async () => {
  // 先无 topic 入本，再用 topicId 重放 → 原行为空时回填来源 Topic
  const addNoTopic = await app.inject({
    method: 'POST',
    url: '/api/v1/student/vocab-book',
    headers: authHeaders(tokenA),
    payload: {
      word: 'palabranueva',
      translationZh: '新词',
      translationEn: 'new word',
      wordType: 'NOUN',
    },
  });
  assert.equal(addNoTopic.statusCode, 200);
  assert.equal(addNoTopic.json().added, true);
  assert.equal(addNoTopic.json().entry.word, 'palabranueva');
  const privateVocabId = addNoTopic.json().vocabId as number;

  const backfill = await app.inject({
    method: 'POST',
    url: '/api/v1/student/vocab-book',
    headers: authHeaders(tokenA),
    payload: {
      word: 'palabranueva',
      topicId,
      translationZh: '新词',
      translationEn: 'new word',
      wordType: 'NOUN',
    },
  });
  assert.equal(backfill.statusCode, 200);
  assert.equal(backfill.json().added, false);
  assert.equal(backfill.json().vocabId, privateVocabId);

  const privateRow = await prisma.userVocabulary.findUniqueOrThrow({
    where: { id: privateVocabId },
    include: { vocabEntry: true },
  });
  assert.equal(privateRow.topicId, topicId);
  assert.equal(privateRow.vocabEntry.isUserCreated, true);
  assert.equal(privateRow.vocabEntry.createdByUserId, studentA.id);

  // 学生 B：lookup 不可见 A 的私有词条
  const lookupByB = await app.inject({
    method: 'GET',
    url: '/api/v1/student/vocab-book/lookup?word=palabranueva',
    headers: authHeaders(tokenB),
  });
  assert.equal(lookupByB.statusCode, 200);
  assert.equal(lookupByB.json().found, false);

  // 学生 B：生词本列表不含 A 的私有词条
  const listByB = await app.inject({
    method: 'GET',
    url: '/api/v1/student/vocab-book',
    headers: authHeaders(tokenB),
  });
  assert.equal(listByB.statusCode, 200);
  assert.equal(
    listByB.json().items.some((i: { word: string }) => i.word === 'palabranueva'),
    false,
  );

  // 学生 A：自己的私有词条可见
  const listByA = await app.inject({
    method: 'GET',
    url: '/api/v1/student/vocab-book',
    headers: authHeaders(tokenA),
  });
  assert.equal(
    listByA.json().items.some((i: { word: string }) => i.word === 'palabranueva'),
    true,
  );

  // 越权：学生 B 删除学生 A 的生词 → 404（不泄露存在性）
  const deleteByB = await app.inject({
    method: 'DELETE',
    url: `/api/v1/student/vocab-book/${privateVocabId}`,
    headers: authHeaders(tokenB),
  });
  assert.equal(deleteByB.statusCode, 404);
  assert.equal(deleteByB.json().error.code, 'SRS_VOCAB_NOT_FOUND');

  // 学生 A 删除自己的私有生词
  const deleteByA = await app.inject({
    method: 'DELETE',
    url: `/api/v1/student/vocab-book/${privateVocabId}`,
    headers: authHeaders(tokenA),
  });
  assert.equal(deleteByA.statusCode, 200);
});

test('词典外生词（LLM 路径）：无人工释义 → LEXICOGRAPHER 生成释义入本 + 日志落库', async () => {
  // 不传释义：后台走 LEXICOGRAPHER Agent（测试环境无供应商 → 离线确定性回退）
  const add = await app.inject({
    method: 'POST',
    url: '/api/v1/student/vocab-book',
    headers: authHeaders(tokenA),
    payload: { word: 'chiquito', topicId },
  });
  assert.equal(add.statusCode, 200);
  assert.equal(add.json().added, true);
  assert.equal(add.json().entry.word, 'chiquito');
  // 离线回退释义为非空占位（真实环境为 LLM 生成的中英释义）
  assert.ok(add.json().entry.translationZh.length > 0);
  assert.ok(add.json().entry.translationEn.length > 0);
  const llmVocabId = add.json().vocabId as number;

  // 私有词条口径与手动补录一致
  const row = await prisma.userVocabulary.findUniqueOrThrow({
    where: { id: llmVocabId },
    include: { vocabEntry: true },
  });
  assert.equal(row.vocabEntry.isUserCreated, true);
  assert.equal(row.vocabEntry.createdByUserId, studentA.id);
  assert.equal(row.topicId, topicId);

  // 调用日志落库：LEXICOGRAPHER + 离线回退 status='FALLBACK'（POLA-74 口径）
  const log = await prisma.llmCallLog.findFirst({
    where: { agentKey: 'LEXICOGRAPHER', userId: studentA.id },
    orderBy: { id: 'desc' },
  });
  assert.ok(log);
  assert.equal(log.status, 'FALLBACK');
  assert.ok(log.requestPrompt.includes('chiquito'));

  // 学生 B 不可见 A 的 LLM 生成私有词条
  const lookupByB = await app.inject({
    method: 'GET',
    url: '/api/v1/student/vocab-book/lookup?word=chiquito',
    headers: authHeaders(tokenB),
  });
  assert.equal(lookupByB.json().found, false);

  // 幂等：重放（仍无释义）→ added=false，不触发第二次 LLM 调用之外的副作用
  const again = await app.inject({
    method: 'POST',
    url: '/api/v1/student/vocab-book',
    headers: authHeaders(tokenA),
    payload: { word: 'chiquito' },
  });
  assert.equal(again.statusCode, 200);
  assert.equal(again.json().added, false);
  assert.equal(again.json().vocabId, llmVocabId);
});

test('resolveGlossEntryWord：动词变位取 LLM 原型（纯函数）', () => {
  const verbGloss = { translationZh: '说话', translationEn: 'to speak', wordType: 'VERB', infinitive: 'Hablar' };
  // 动词 + 原型 → 归一化小写后的原型
  assert.equal(resolveGlossEntryWord('hablo', verbGloss), 'hablar');
  // 动词但无原型 / 原型归一化后为空 → 保持原词
  assert.equal(resolveGlossEntryWord('hablo', { ...verbGloss, infinitive: null }), 'hablo');
  assert.equal(resolveGlossEntryWord('hablo', { ...verbGloss, infinitive: '  ¿?  ' }), 'hablo');
  // 非动词 → 保持原词
  assert.equal(resolveGlossEntryWord('libro', { ...verbGloss, wordType: 'NOUN' }), 'libro');
});

test('gloss 端点（离线回退）：返回中英释义与入本词，不入本', async () => {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/student/vocab-book/gloss',
    headers: authHeaders(tokenA),
    payload: { word: 'palabrita' },
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().word, 'palabrita');
  assert.ok(res.json().translationZh.length > 0);
  assert.ok(res.json().translationEn.length > 0);
  assert.equal(res.json().wordType, 'PHRASE');

  // 只解析不入本：生词本无该词
  const list = await app.inject({
    method: 'GET',
    url: '/api/v1/student/vocab-book',
    headers: authHeaders(tokenA),
  });
  assert.equal(
    list.json().items.some((i: { word: string }) => i.word === 'palabrita'),
    false,
  );
});

test('gloss + 入本（mock 供应商真实 LLM 路径）：动词变位 → 原型入本', async () => {
  // 本地 mock OpenAI 兼容端点：按请求词返回不同释义
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      const payload = JSON.parse(body) as { messages?: { content?: string }[] };
      const userContent = payload.messages?.[1]?.content ?? '';
      const content = userContent.includes('parloteo')
        ? JSON.stringify({
            translationZh: '闲聊',
            translationEn: 'to chatter',
            wordType: 'VERB',
            infinitive: 'parlotear',
          })
        : JSON.stringify({
            translationZh: '说话',
            translationEn: 'to speak',
            wordType: 'VERB',
            infinitive: 'hablar',
          });
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          choices: [{ message: { content } }],
          usage: { prompt_tokens: 12, completion_tokens: 34 },
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const provider = await prisma.llmProviderConfig.create({
    data: {
      provider: 'mock',
      modelName: 'mock-model',
      apiKey: 'mock-key',
      baseUrl: `http://127.0.0.1:${port}`,
      apiFormat: 'openai_compatible',
      isActive: true,
    },
  });

  try {
    // 两段式（前端真实流程）：gloss 返回原型 → add 用原型入本 → 关联字典词条
    const gloss = await app.inject({
      method: 'POST',
      url: '/api/v1/student/vocab-book/gloss',
      headers: authHeaders(tokenB),
      payload: { word: 'charleo' },
    });
    assert.equal(gloss.statusCode, 200);
    assert.equal(gloss.json().word, 'hablar'); // 变位 charleo → 原型 hablar
    assert.equal(gloss.json().wordType, 'VERB');
    assert.equal(gloss.json().translationZh, '说话');

    const add = await app.inject({
      method: 'POST',
      url: '/api/v1/student/vocab-book',
      headers: authHeaders(tokenB),
      payload: {
        word: gloss.json().word,
        topicId,
        translationZh: gloss.json().translationZh,
        translationEn: gloss.json().translationEn,
        wordType: gloss.json().wordType,
      },
    });
    assert.equal(add.statusCode, 200);
    assert.equal(add.json().added, true);
    assert.equal(add.json().entry.word, 'hablar');
    // 关联的是字典词条（非私有），不重复建词条
    const dictEntry = await prisma.vocabEntry.findUniqueOrThrow({ where: { word: 'hablar' } });
    const row = await prisma.userVocabulary.findUniqueOrThrow({
      where: { id: add.json().vocabId },
    });
    assert.equal(row.vocabEntryId, dictEntry.id);
    assert.equal(row.topicId, topicId);

    // 单段式 API（无释义入参）：后台 LLM → 原型不在字典 → 私有词条 word=原型
    const add2 = await app.inject({
      method: 'POST',
      url: '/api/v1/student/vocab-book',
      headers: authHeaders(tokenB),
      payload: { word: 'parloteo', topicId },
    });
    assert.equal(add2.statusCode, 200);
    assert.equal(add2.json().added, true);
    assert.equal(add2.json().entry.word, 'parlotear');
    const privateEntry = await prisma.vocabEntry.findUniqueOrThrow({
      where: { word: 'parlotear' },
    });
    assert.equal(privateEntry.isUserCreated, true);
    assert.equal(privateEntry.createdByUserId, studentB.id);
    assert.equal(privateEntry.translationZh, '闲聊');
    assert.equal(privateEntry.translationEn, 'to chatter');

    // 真实调用日志：SUCCESS + 供应商标识（POLA-74 口径）
    const log = await prisma.llmCallLog.findFirst({
      where: { agentKey: 'LEXICOGRAPHER', status: 'SUCCESS' },
      orderBy: { id: 'desc' },
    });
    assert.ok(log);
    assert.equal(log.providerName, 'mock');
    assert.equal(log.modelName, 'mock-model');
  } finally {
    await prisma.llmProviderConfig.delete({ where: { id: provider.id } });
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('参数与 RBAC：VOCAB_WORD_INVALID / VOCAB_TRANSLATION_REQUIRED / 管理端禁入', async () => {
  const emptyWord = await app.inject({
    method: 'POST',
    url: '/api/v1/student/vocab-book',
    headers: authHeaders(tokenA),
    payload: { word: '   ' },
  });
  assert.equal(emptyWord.statusCode, 422);
  assert.equal(emptyWord.json().error.code, 'VOCAB_WORD_INVALID');

  const tooLong = await app.inject({
    method: 'POST',
    url: '/api/v1/student/vocab-book',
    headers: authHeaders(tokenA),
    payload: { word: 'a'.repeat(101) },
  });
  assert.equal(tooLong.statusCode, 422);
  assert.equal(tooLong.json().error.code, 'VOCAB_WORD_INVALID');

  const missingTranslations = await app.inject({
    method: 'POST',
    url: '/api/v1/student/vocab-book',
    headers: authHeaders(tokenA),
    payload: { word: 'palabrita', translationZh: '小的' },
  });
  assert.equal(missingTranslations.statusCode, 422);
  assert.equal(missingTranslations.json().error.code, 'VOCAB_TRANSLATION_REQUIRED');

  const badTopic = await app.inject({
    method: 'POST',
    url: '/api/v1/student/vocab-book',
    headers: authHeaders(tokenA),
    payload: { word: 'hablo', topicId: 999999 },
  });
  assert.equal(badTopic.statusCode, 404);
  assert.equal(badTopic.json().error.code, 'TOPIC_NOT_FOUND');

  const asAdmin = await app.inject({
    method: 'GET',
    url: '/api/v1/student/vocab-book',
    headers: authHeaders(adminToken),
  });
  assert.equal(asAdmin.statusCode, 403);
  assert.equal(asAdmin.json().error.code, 'AUTH_FORBIDDEN');

  const noAuth = await app.inject({ method: 'GET', url: '/api/v1/student/vocab-book' });
  assert.equal(noAuth.statusCode, 401);
  assert.equal(noAuth.json().error.code, 'AUTH_INVALID_TOKEN');
});

test('掌握标记（POLA-84-3）：PATCH 切换 + 幂等 + 列表过滤两态 + 越权/校验', async () => {
  // 准备：学生 A 入本两个词（初始 isMastered=false）
  const add1 = await app.inject({
    method: 'POST',
    url: '/api/v1/student/vocab-book',
    headers: authHeaders(tokenA),
    payload: { word: 'el libro' },
  });
  assert.equal(add1.statusCode, 200);
  const vocabId1 = add1.json().vocabId as number;

  const add2 = await app.inject({
    method: 'POST',
    url: '/api/v1/student/vocab-book',
    headers: authHeaders(tokenA),
    payload: { word: 'hablo', topicId },
  });
  assert.equal(add2.statusCode, 200);
  const vocabId2 = add2.json().vocabId as number;

  // 列表默认含 isMastered=false
  const listAll = await app.inject({
    method: 'GET',
    url: '/api/v1/student/vocab-book',
    headers: authHeaders(tokenA),
  });
  const item1 = listAll.json().items.find((i: { vocabId: number }) => i.vocabId === vocabId1);
  assert.ok(item1);
  assert.equal(item1.isMastered, false);

  // PATCH 标记掌握：返回更新后的条目视图
  const mark = await app.inject({
    method: 'PATCH',
    url: `/api/v1/student/vocab-book/${vocabId1}/mastered`,
    headers: authHeaders(tokenA),
    payload: { isMastered: true },
  });
  assert.equal(mark.statusCode, 200);
  assert.equal(mark.json().vocabId, vocabId1);
  assert.equal(mark.json().word, 'el libro');
  assert.equal(mark.json().isMastered, true);

  // 幂等：重复设置同值直接返回当前值
  const markAgain = await app.inject({
    method: 'PATCH',
    url: `/api/v1/student/vocab-book/${vocabId1}/mastered`,
    headers: authHeaders(tokenA),
    payload: { isMastered: true },
  });
  assert.equal(markAgain.statusCode, 200);
  assert.equal(markAgain.json().isMastered, true);

  // 来回切换：true → false
  const unmark = await app.inject({
    method: 'PATCH',
    url: `/api/v1/student/vocab-book/${vocabId1}/mastered`,
    headers: authHeaders(tokenA),
    payload: { isMastered: false },
  });
  assert.equal(unmark.statusCode, 200);
  assert.equal(unmark.json().isMastered, false);

  // 过滤两态：mastered=true 只含已掌握，mastered=false 只含未掌握
  await app.inject({
    method: 'PATCH',
    url: `/api/v1/student/vocab-book/${vocabId1}/mastered`,
    headers: authHeaders(tokenA),
    payload: { isMastered: true },
  });

  const listMastered = await app.inject({
    method: 'GET',
    url: '/api/v1/student/vocab-book?mastered=true',
    headers: authHeaders(tokenA),
  });
  assert.equal(listMastered.statusCode, 200);
  assert.ok(listMastered.json().items.length > 0);
  for (const i of listMastered.json().items) {
    assert.equal(i.isMastered, true);
  }
  assert.ok(listMastered.json().items.some((i: { vocabId: number }) => i.vocabId === vocabId1));
  assert.equal(
    listMastered.json().items.some((i: { vocabId: number }) => i.vocabId === vocabId2),
    false,
  );

  const listUnmastered = await app.inject({
    method: 'GET',
    url: '/api/v1/student/vocab-book?mastered=false',
    headers: authHeaders(tokenA),
  });
  assert.equal(listUnmastered.statusCode, 200);
  for (const i of listUnmastered.json().items) {
    assert.equal(i.isMastered, false);
  }
  assert.ok(listUnmastered.json().items.some((i: { vocabId: number }) => i.vocabId === vocabId2));
  assert.equal(
    listUnmastered.json().items.some((i: { vocabId: number }) => i.vocabId === vocabId1),
    false,
  );

  // 非法过滤参数：mastered 只接受 true/false
  const badFilter = await app.inject({
    method: 'GET',
    url: '/api/v1/student/vocab-book?mastered=yes',
    headers: authHeaders(tokenA),
  });
  assert.equal(badFilter.statusCode, 400);
  assert.equal(badFilter.json().error.code, 'VALIDATION_INVALID_PARAM');

  // body 校验：isMastered 必填 boolean
  const missingBody = await app.inject({
    method: 'PATCH',
    url: `/api/v1/student/vocab-book/${vocabId1}/mastered`,
    headers: authHeaders(tokenA),
    payload: {},
  });
  assert.equal(missingBody.statusCode, 400);
  assert.equal(missingBody.json().error.code, 'VALIDATION_INVALID_PARAM');

  const badType = await app.inject({
    method: 'PATCH',
    url: `/api/v1/student/vocab-book/${vocabId1}/mastered`,
    headers: authHeaders(tokenA),
    payload: { isMastered: 'yes' },
  });
  assert.equal(badType.statusCode, 400);
  assert.equal(badType.json().error.code, 'VALIDATION_INVALID_PARAM');

  // 越权：学生 B 切换学生 A 的生词 → 404（不泄露存在性）
  const byB = await app.inject({
    method: 'PATCH',
    url: `/api/v1/student/vocab-book/${vocabId1}/mastered`,
    headers: authHeaders(tokenB),
    payload: { isMastered: true },
  });
  assert.equal(byB.statusCode, 404);
  assert.equal(byB.json().error.code, 'SRS_VOCAB_NOT_FOUND');

  // 不存在的记录 → 404
  const notFound = await app.inject({
    method: 'PATCH',
    url: '/api/v1/student/vocab-book/999999/mastered',
    headers: authHeaders(tokenA),
    payload: { isMastered: true },
  });
  assert.equal(notFound.statusCode, 404);
  assert.equal(notFound.json().error.code, 'SRS_VOCAB_NOT_FOUND');

  // 非法 vocabId → 400
  const badVocabId = await app.inject({
    method: 'PATCH',
    url: '/api/v1/student/vocab-book/abc/mastered',
    headers: authHeaders(tokenA),
    payload: { isMastered: true },
  });
  assert.equal(badVocabId.statusCode, 400);
  assert.equal(badVocabId.json().error.code, 'VALIDATION_INVALID_PARAM');
});
