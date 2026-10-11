/**
 * POLA-52 验收测试：管理端五模块 API（§8 / §9.4）。
 *
 * 大纲配置（CRUD / 排序 / 导入导出）、词汇字典（CRUD / 变位表 / 批量导入）、
 * Agent Prompt 热更新（promptVersion+1）、LLM 供应商（Key 脱敏）与日志审计
 * （cacheHit 过滤）、学生管理（CRUD / 重置密码 / 重置进度 / learning-report / risk 过滤）。
 */
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// ---- 必须先于任何业务 import：隔离临时库 + 强制离线 LLM 回退 ----
const TMP_DIR = mkdtempSync(path.join(tmpdir(), 'spanish-learning-admin-test-'));
process.env.DATABASE_URL = `file:${path.join(TMP_DIR, 'admin-test.db')}`;
process.env.LLM_API_KEY = '';
process.env.OPENAI_API_KEY = '';
process.env.LLM_OFFLINE_FALLBACK = 'true';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { buildApp } = require('../app');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const prisma = require('../lib/prisma').default;
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { seedAll, seedAgents } = require('../../prisma/seed');

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import type { InjectOptions } from 'light-my-request';

const BACKEND_ROOT = path.resolve(__dirname, '../..');
const DAY_MS = 24 * 60 * 60 * 1000;

let app: FastifyInstance;
let adminToken = '';
let studentToken = '';

before(async () => {
  execSync('npx prisma migrate deploy', { cwd: BACKEND_ROOT, stdio: 'pipe' });
  await seedAll(prisma);
  app = await buildApp();
  await app.ready();

  const adminLogin = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { username: 'admin', password: 'admin' },
  });
  assert.equal(adminLogin.statusCode, 200);
  adminToken = adminLogin.json().token as string;

  const studentLogin = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/student-login',
    payload: { identifier: 'student@example.com', password: 'student123' },
  });
  assert.equal(studentLogin.statusCode, 200);
  studentToken = studentLogin.json().token as string;
});

after(async () => {
  await app.close();
  await prisma.$disconnect();
  rmSync(TMP_DIR, { recursive: true, force: true });
});

const adminHeaders = () => ({ authorization: `Bearer ${adminToken}` });

async function inject(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: Record<string, unknown>, headers = adminHeaders()) {
  const options: InjectOptions =
    payload !== undefined ? { method, url, headers, payload } : { method, url, headers };
  return app.inject(options);
}

test('RBAC：学生 Token 访问管理端 → AUTH_FORBIDDEN（403）', async () => {
  const res = await inject('GET', '/api/v1/admin/overview', undefined, {
    authorization: `Bearer ${studentToken}`,
  });
  assert.equal(res.statusCode, 403);
  assert.equal(res.json().error.code, 'AUTH_FORBIDDEN');

  const ok = await inject('GET', '/api/v1/admin/overview');
  assert.equal(ok.statusCode, 200);
});

test('学生登录：identifier 支持用户名与邮箱；凭据错误 → AUTH_INVALID_TOKEN（401）', async () => {
  // seed 预置学生 username = 'Estudiante Demo' / email = student@example.com
  const byName = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/student-login',
    payload: { identifier: 'Estudiante Demo', password: 'student123' },
  });
  assert.equal(byName.statusCode, 200);
  assert.equal(byName.json().user.email, 'student@example.com');

  const byEmail = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/student-login',
    payload: { identifier: 'student@example.com', password: 'student123' },
  });
  assert.equal(byEmail.statusCode, 200);

  const badName = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/student-login',
    payload: { identifier: 'Estudiante Demo', password: 'wrong-password' },
  });
  assert.equal(badName.statusCode, 401);
  assert.equal(badName.json().error.code, 'AUTH_INVALID_TOKEN');

  const unknown = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/student-login',
    payload: { identifier: 'no-such-user', password: 'student123' },
  });
  assert.equal(unknown.statusCode, 401);
});

test('学生创建：撞重名 username → VALIDATION_INVALID_PARAM（唯一约束前置校验）', async () => {
  const res = await inject('POST', '/api/v1/admin/students', {
    email: 'dup-name@example.com',
    username: 'Estudiante Demo', // 与 seed 学生重名
    password: 'password-123',
  });
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().error.code, 'VALIDATION_INVALID_PARAM');
  assert.equal(res.json().error.details.field, 'username');
});

// -------------------- 大纲配置 --------------------

test('curriculum：Topic CRUD + TopicVocab 勾选 + 拖拽排序 + 导入导出', async () => {
  const ser = await prisma.vocabEntry.findUniqueOrThrow({ where: { word: 'ser' } });

  // 创建
  const created = await inject('POST', '/api/v1/admin/curriculum/topic', {
    level: 'A1',
    sortOrder: 3,
    title: 'La familia',
    titleLocal: { 'zh-CN': '家庭', en: 'The family' },
    grammarFocus: 'Posesivos',
    errorTagKeys: ['GENDER_AGREEMENT'],
    vocabEntryIds: [ser.id],
  });
  assert.equal(created.statusCode, 200);
  const topicId = created.json().id;
  assert.deepEqual(created.json().vocabEntryIds, [ser.id]);

  // 列表（按级别过滤）
  const list = await inject('GET', '/api/v1/admin/curriculum?level=A1');
  assert.equal(list.statusCode, 200);
  assert.ok(list.json().topics.some((t: { id: number }) => t.id === topicId));

  // 更新（语法点 + 词条勾选替换）
  const estar = await prisma.vocabEntry.findUniqueOrThrow({ where: { word: 'estar' } });
  const updated = await inject('PUT', `/api/v1/admin/curriculum/topic/${topicId}`, {
    grammarFocus: 'Posesivos; ser vs estar',
    vocabEntryIds: [ser.id, estar.id],
  });
  assert.equal(updated.statusCode, 200);
  assert.deepEqual(updated.json().vocabEntryIds, [ser.id, estar.id]);

  // 拖拽排序：与 Topic 1 交换顺序
  const topic1 = await prisma.topic.findFirstOrThrow({ where: { level: 'A1', sortOrder: 1 } });
  const reorder = await inject('PUT', '/api/v1/admin/curriculum/reorder', {
    items: [
      { id: topicId, sortOrder: 1 },
      { id: topic1.id, sortOrder: 3 },
    ],
  });
  assert.equal(reorder.statusCode, 200);
  assert.equal(reorder.json().updated, 2);
  assert.equal((await prisma.topic.findUniqueOrThrow({ where: { id: topicId } })).sortOrder, 1);

  // 导出 → 导入（幂等 upsert by level+title）
  const exported = await inject('GET', '/api/v1/admin/curriculum/export?level=A1');
  assert.equal(exported.statusCode, 200);
  const pkg = exported.json();
  assert.ok(pkg.topics.length >= 3);
  const imported = await inject('POST', '/api/v1/admin/curriculum/import', pkg);
  assert.equal(imported.statusCode, 200);
  assert.equal(imported.json().importedTopics, pkg.topics.length);
  // 重复导入不产生重复 Topic
  const countAfterFirst = await prisma.topic.count({ where: { level: 'A1' } });
  await inject('POST', '/api/v1/admin/curriculum/import', pkg);
  assert.equal(await prisma.topic.count({ where: { level: 'A1' } }), countAfterFirst);

  // 删除
  const deleted = await inject('DELETE', `/api/v1/admin/curriculum/topic/${topicId}`);
  assert.equal(deleted.statusCode, 200);
  assert.equal(await prisma.topic.findUnique({ where: { id: topicId } }), null);

  // 不存在的 Topic → TOPIC_NOT_FOUND
  const notFound = await inject('DELETE', '/api/v1/admin/curriculum/topic/999999');
  assert.equal(notFound.statusCode, 404);
  assert.equal(notFound.json().error.code, 'TOPIC_NOT_FOUND');
});

// -------------------- 词汇字典 --------------------

test('vocab：词条 CRUD + 变位表 + 批量导入导出（中英双释义双必填）', async () => {
  // 创建（VERB 带变位表）
  const created = await inject('POST', '/api/v1/admin/vocab', {
    word: 'susurrar',
    wordType: 'VERB',
    translationZh: '说话；讲（西语）',
    translationEn: 'to speak',
    conjugations: {
      infinitive: 'susurrar',
      tenses: {
        PRESENTE: { yo: 'susurro', tú: 'susurras', él: 'susurra', nosotros: 'susurramos', vosotros: 'susurráis', ellos: 'susurran' },
      },
    },
  });
  assert.equal(created.statusCode, 200);
  const vocabId = created.json().id;

  // 双释义必填：缺英文释义 → 400
  const bad = await inject('POST', '/api/v1/admin/vocab', {
    word: 'masticar',
    wordType: 'VERB',
    translationZh: '吃',
  });
  assert.equal(bad.statusCode, 400);
  assert.equal(bad.json().error.code, 'VALIDATION_INVALID_PARAM');

  // 重复 word → 400 DUPLICATE
  const dup = await inject('POST', '/api/v1/admin/vocab', {
    word: 'susurrar',
    wordType: 'VERB',
    translationZh: '说话',
    translationEn: 'to speak',
  });
  assert.equal(dup.statusCode, 400);
  assert.equal(dup.json().error.details.reason, 'DUPLICATE');

  // 变位表结构化读取（表单回显）
  const conj = await inject('GET', `/api/v1/admin/vocab/${vocabId}/conjugations`);
  assert.equal(conj.statusCode, 200);
  assert.equal(conj.json().conjugations.tenses.PRESENTE.yo, 'susurro');

  // 搜索 + 分页
  const searched = await inject('GET', '/api/v1/admin/vocab?search=susurrar&page=1&limit=10');
  assert.equal(searched.statusCode, 200);
  assert.ok(searched.json().items.length >= 1);
  assert.equal(searched.json().total >= 1, true);

  // 更新
  const updated = await inject('PUT', `/api/v1/admin/vocab/${vocabId}`, {
    translationZh: '说话；交谈',
    exampleSentence: '¿Hablas español?',
  });
  assert.equal(updated.statusCode, 200);
  assert.equal(updated.json().translationZh, '说话；交谈');

  // 批量导入（幂等 upsert by word）
  const batch = await inject('POST', '/api/v1/admin/vocab/batch-import', {
    entries: [
      { word: 'tararear', wordType: 'VERB', translationZh: '哼唱', translationEn: 'to hum a tune' },
      { word: 'la alacena', wordType: 'NOUN', translationZh: '碗柜', translationEn: 'cupboard', gender: 'F' },
    ],
  });
  assert.equal(batch.statusCode, 200);
  assert.equal(batch.json().imported, 2);
  const batchAgain = await inject('POST', '/api/v1/admin/vocab/batch-import', {
    entries: [{ word: 'beber', wordType: 'VERB', translationZh: '喝', translationEn: 'to drink' }],
  });
  assert.equal(batchAgain.statusCode, 200);
  assert.equal(await prisma.vocabEntry.count({ where: { word: 'beber' } }), 1);

  // 导出
  const exported = await inject('GET', '/api/v1/admin/vocab/export?type=NOUN');
  assert.equal(exported.statusCode, 200);
  assert.ok(exported.json().entries.every((e: { wordType: string }) => e.wordType === 'NOUN'));

  // 删除（未被学生词库引用 → 物理删除）
  const beber = await prisma.vocabEntry.findUniqueOrThrow({ where: { word: 'tararear' } });
  const deleted = await inject('DELETE', `/api/v1/admin/vocab/${beber.id}`);
  assert.equal(deleted.statusCode, 200);
  assert.equal(deleted.json().deletedVocabEntryId, beber.id);
});

// -------------------- Agent Prompt 热更新 --------------------

test('agents：读取 8 大 Agent 配置；保存 Prompt → promptVersion+1（缓存失效）', async () => {
  const list = await inject('GET', '/api/v1/admin/agents');
  assert.equal(list.statusCode, 200);
  const keys = list.json().agents.map((a: { agentKey: string }) => a.agentKey).sort();
  assert.deepEqual(keys, ['AUTHOR', 'EXAMINER', 'GRADER', 'LEXICOGRAPHER', 'PLANNER', 'REFLECTOR', 'SUMMARIZER', 'TUTOR']);

  const before = list.json().agents.find((a: { agentKey: string }) => a.agentKey === 'TUTOR');
  const saved = await inject('PUT', '/api/v1/admin/agents/TUTOR', {
    systemPrompt: `${before.systemPrompt}\nKeep scenarios short.`,
  });
  assert.equal(saved.statusCode, 200);
  assert.equal(saved.json().promptVersion, before.promptVersion + 1);
  assert.equal(saved.json().cacheInvalidated, true);

  // 重复保存相同 Prompt：版本不再自增（无意义的缓存失效）
  const savedAgain = await inject('PUT', '/api/v1/admin/agents/TUTOR', {
    systemPrompt: `${before.systemPrompt}\nKeep scenarios short.`,
  });
  assert.equal(savedAgain.statusCode, 200);
  assert.equal(savedAgain.json().promptVersion, before.promptVersion + 1);
  assert.equal(savedAgain.json().cacheInvalidated, false);

  // 不存在的 agentKey → 400
  const notFound = await inject('PUT', '/api/v1/admin/agents/UNKNOWN', { systemPrompt: 'x' });
  assert.equal(notFound.statusCode, 400);
});

// -------------------- Agent 级 LLM 绑定（POLA-70） --------------------

test('agents：effectiveLlm 生效来源 + llmConfigId 绑定校验（POLA-70）', async () => {
  interface AgentRow {
    agentKey: string;
    llmConfigId: number | null;
    effectiveLlm: { source: string; providerName?: string; modelName?: string };
  }
  const findAgent = (res: { json: () => { agents: AgentRow[] } }, key: string) =>
    res.json().agents.find((a) => a.agentKey === key)!;

  // 无供应商 + 无 env Key（本测试 LLM_API_KEY=''）→ OFFLINE
  const before = await inject('GET', '/api/v1/admin/agents');
  assert.equal(before.statusCode, 200);
  assert.equal(findAgent(before, 'TUTOR').effectiveLlm.source, 'OFFLINE');
  assert.equal(findAgent(before, 'TUTOR').llmConfigId, null);

  // 创建两个供应商：DeepSeek 供 TUTOR 绑定，OpenAI 充当全局回退
  const created = await inject('POST', '/api/v1/admin/llm-providers', {
    provider: 'DeepSeek',
    modelName: 'deepseek-chat',
    apiKey: 'sk-bind-test',
    baseUrl: 'https://api.deepseek.com/v1',
  });
  assert.equal(created.statusCode, 200);
  const providerId = created.json().id as number;
  const global = await inject('POST', '/api/v1/admin/llm-providers', {
    provider: 'OpenAI',
    modelName: 'gpt-4o-mini',
    apiKey: 'sk-global-test',
    baseUrl: 'https://api.openai.com/v1',
  });
  assert.equal(global.statusCode, 200);

  const bound = await inject('PUT', '/api/v1/admin/agents/TUTOR', { llmConfigId: providerId });
  assert.equal(bound.statusCode, 200);

  const after = await inject('GET', '/api/v1/admin/agents');
  const tutor = findAgent(after, 'TUTOR');
  assert.equal(tutor.llmConfigId, providerId);
  assert.equal(tutor.effectiveLlm.source, 'AGENT');
  assert.equal(tutor.effectiveLlm.providerName, 'DeepSeek');
  assert.equal(tutor.effectiveLlm.modelName, 'deepseek-chat');
  // 未绑定的 Agent → GLOBAL（首个可用供应商 = DeepSeek，id 最小）
  assert.equal(findAgent(after, 'PLANNER').effectiveLlm.source, 'GLOBAL');
  assert.equal(findAgent(after, 'PLANNER').effectiveLlm.providerName, 'DeepSeek');

  // 绑定供应商停用 → 回退 GLOBAL（可用性优先，回退到 OpenAI；UI 据 source 显性化）
  await inject('PUT', `/api/v1/admin/llm-providers/${providerId}`, { isActive: false });
  const fallen = await inject('GET', '/api/v1/admin/agents');
  assert.equal(findAgent(fallen, 'TUTOR').effectiveLlm.source, 'GLOBAL');
  assert.equal(findAgent(fallen, 'TUTOR').effectiveLlm.providerName, 'OpenAI');

  // 解绑（llmConfigId=null）→ GLOBAL
  const cleared = await inject('PUT', '/api/v1/admin/agents/TUTOR', { llmConfigId: null });
  assert.equal(cleared.statusCode, 200);
  const clearedList = await inject('GET', '/api/v1/admin/agents');
  assert.equal(findAgent(clearedList, 'TUTOR').llmConfigId, null);
  assert.equal(findAgent(clearedList, 'TUTOR').effectiveLlm.source, 'GLOBAL');

  // 指向不存在的供应商 → VALIDATION_INVALID_PARAM（不裸抛 Prisma FK 错误）
  const bad = await inject('PUT', '/api/v1/admin/agents/TUTOR', { llmConfigId: 999999 });
  assert.equal(bad.statusCode, 400);
  assert.equal(bad.json().error.code, 'VALIDATION_INVALID_PARAM');
});

// -------------------- Agent 级超时配置（POLA-84-1） --------------------

test('agents：timeoutMs 接受 / 范围校验 / 清空恢复默认（POLA-84-1）', async () => {
  const findTutor = (res: { json: () => { agents: { agentKey: string; timeoutMs: number | null }[] } }) =>
    res.json().agents.find((a) => a.agentKey === 'TUTOR')!;

  // 接受：120000ms（2 分钟），GET 回显
  const saved = await inject('PUT', '/api/v1/admin/agents/TUTOR', { timeoutMs: 120000 });
  assert.equal(saved.statusCode, 200);
  let list = await inject('GET', '/api/v1/admin/agents');
  assert.equal(findTutor(list).timeoutMs, 120000);

  // 越界 / 非整数 → VALIDATION_INVALID_PARAM，details 携带 field + allowedRange
  for (const badValue of [2500, 301000, 5000.5]) {
    const res = await inject('PUT', '/api/v1/admin/agents/TUTOR', { timeoutMs: badValue });
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().error.code, 'VALIDATION_INVALID_PARAM');
    assert.deepEqual(res.json().error.details, { field: 'timeoutMs', allowedRange: [3000, 300000] });
  }

  // 清空：null → 恢复跟随 env 全局默认
  const cleared = await inject('PUT', '/api/v1/admin/agents/TUTOR', { timeoutMs: null });
  assert.equal(cleared.statusCode, 200);
  list = await inject('GET', '/api/v1/admin/agents');
  assert.equal(findTutor(list).timeoutMs, null);
});

// -------------------- 默认 Agent 标记与删除守卫（POLA-100） --------------------

test('agents：种子播种后 8 个内置 Agent isDefault=true；GET 响应含 isDefault 字段（POLA-100）', async () => {
  const list = await inject('GET', '/api/v1/admin/agents');
  assert.equal(list.statusCode, 200);
  const agents = list.json().agents as { agentKey: string; isDefault: boolean }[];
  assert.equal(agents.length, 8);
  for (const a of agents) {
    assert.equal(a.isDefault, true, `${a.agentKey} 应为默认 Agent`);
  }
});

test('agents：DELETE 默认 Agent → 403 AGENT_CANNOT_DELETE_DEFAULT；不存在的 agentKey → 400（POLA-100）', async () => {
  const refused = await inject('DELETE', '/api/v1/admin/agents/TUTOR');
  assert.equal(refused.statusCode, 403);
  assert.equal(refused.json().error.code, 'AGENT_CANNOT_DELETE_DEFAULT');
  assert.equal(refused.json().error.details.agentKey, 'TUTOR');
  // 拒删后行仍在
  const survivor = await prisma.agentConfig.findUnique({ where: { agentKey: 'TUTOR' } });
  assert.ok(survivor);

  const notFound = await inject('DELETE', '/api/v1/admin/agents/UNKNOWN');
  assert.equal(notFound.statusCode, 400);
  assert.equal(notFound.json().error.code, 'VALIDATION_INVALID_PARAM');
});

test('agents：DELETE 非默认 Agent → 成功且行已删除（POLA-100）', async () => {
  await prisma.agentConfig.create({
    data: {
      agentKey: 'CUSTOM_AGENT',
      agentName: 'Custom',
      systemPrompt: 'custom prompt',
      temperature: 0.5,
      isDefault: false,
    },
  });
  const deleted = await inject('DELETE', '/api/v1/admin/agents/CUSTOM_AGENT');
  assert.equal(deleted.statusCode, 200);
  assert.deepEqual(deleted.json(), { agentKey: 'CUSTOM_AGENT', deleted: true });
  assert.equal(await prisma.agentConfig.findUnique({ where: { agentKey: 'CUSTOM_AGENT' } }), null);
});

test('agents：seedAgents 补齐语义——缺失行以默认配置重建；已有行仅补 isDefault 不覆盖改动（POLA-100）', async () => {
  // 场景 1：删掉一个内置 Agent 行后重跑 seedAgents → 以默认配置重建且 isDefault=true
  await prisma.agentConfig.delete({ where: { agentKey: 'LEXICOGRAPHER' } });
  await seedAgents(prisma);
  const rebuilt = await prisma.agentConfig.findUnique({ where: { agentKey: 'LEXICOGRAPHER' } });
  assert.ok(rebuilt);
  assert.equal(rebuilt.isDefault, true);
  assert.equal(rebuilt.promptVersion, 1);
  assert.equal(rebuilt.timeoutMs, null);

  // 场景 2：已存在且被管理员改过的行重跑 seedAgents → prompt/绑定/超时保留，仅保证 isDefault 标记
  await prisma.agentConfig.update({
    where: { agentKey: 'EXAMINER' },
    data: { systemPrompt: 'admin-customized prompt', temperature: 0.9, timeoutMs: 60000, promptVersion: 5 },
  });
  await seedAgents(prisma);
  const kept = await prisma.agentConfig.findUnique({ where: { agentKey: 'EXAMINER' } });
  assert.ok(kept);
  assert.equal(kept.isDefault, true);
  assert.equal(kept.systemPrompt, 'admin-customized prompt');
  assert.equal(kept.temperature, 0.9);
  assert.equal(kept.timeoutMs, 60000);
  assert.equal(kept.promptVersion, 5);
});

// -------------------- LLM 供应商与日志 --------------------

test('llm-providers：供应商 CRUD，API Key 脱敏返回', async () => {
  const created = await inject('POST', '/api/v1/admin/llm-providers', {
    provider: 'OpenAI',
    modelName: 'gpt-4o-mini',
    apiKey: 'sk-test-1234567890abcdef',
    baseUrl: 'https://api.openai.com/v1',
  });
  assert.equal(created.statusCode, 200);
  const provider = created.json();
  assert.equal(provider.hasApiKey, true);
  assert.equal(provider.maskedApiKey, 'sk-t****cdef');
  // 原始 Key 绝不出现在响应中
  assert.ok(!JSON.stringify(provider).includes('sk-test-1234567890abcdef'));

  const list = await inject('GET', '/api/v1/admin/llm-providers');
  assert.equal(list.statusCode, 200);
  assert.ok(list.json().providers.length >= 1);

  // 更新（停用 / 换模型；不传 apiKey 不清空既有 Key）
  const updated = await inject('PUT', `/api/v1/admin/llm-providers/${provider.id}`, {
    modelName: 'gpt-4o',
    isActive: false,
  });
  assert.equal(updated.statusCode, 200);
  assert.equal(updated.json().modelName, 'gpt-4o');
  assert.equal(updated.json().isActive, false);
  assert.equal(updated.json().hasApiKey, true);

  // 不存在的供应商 → 400
  const notFound = await inject('PUT', '/api/v1/admin/llm-providers/999999', { isActive: true });
  assert.equal(notFound.statusCode, 400);
});

test('llm-providers：apiFormat 双格式（POLA-69）——校验、透传与缺省不覆盖', async () => {
  // 非法 apiFormat → VALIDATION_INVALID_PARAM（400）
  const bad = await inject('POST', '/api/v1/admin/llm-providers', {
    provider: 'Weird',
    modelName: 'm',
    apiFormat: 'grpc',
  });
  assert.equal(bad.statusCode, 400);
  assert.equal(bad.json().error.code, 'VALIDATION_INVALID_PARAM');

  // 创建 anthropic 格式供应商 → providerView 返回 apiFormat
  const created = await inject('POST', '/api/v1/admin/llm-providers', {
    provider: 'Anthropic',
    modelName: 'claude-3-5-sonnet',
    apiKey: 'sk-ant-test-1234567890',
    apiFormat: 'anthropic',
  });
  assert.equal(created.statusCode, 200);
  assert.equal(created.json().apiFormat, 'anthropic');

  // 不传 apiFormat 创建 → 缺省 openai_compatible（与 DB 列默认一致）
  const openaiCreated = await inject('POST', '/api/v1/admin/llm-providers', {
    provider: 'OpenAI',
    modelName: 'gpt-4o-mini',
  });
  assert.equal(openaiCreated.statusCode, 200);
  assert.equal(openaiCreated.json().apiFormat, 'openai_compatible');

  // PUT 缺省不覆盖既有 apiFormat；显式传值则更新
  const kept = await inject('PUT', `/api/v1/admin/llm-providers/${created.json().id}`, {
    modelName: 'claude-3-7-sonnet',
  });
  assert.equal(kept.statusCode, 200);
  assert.equal(kept.json().apiFormat, 'anthropic');
  assert.equal(kept.json().modelName, 'claude-3-7-sonnet');

  const switched = await inject('PUT', `/api/v1/admin/llm-providers/${openaiCreated.json().id}`, {
    apiFormat: 'anthropic',
  });
  assert.equal(switched.statusCode, 200);
  assert.equal(switched.json().apiFormat, 'anthropic');

  // 收尾停用，避免遗留"可用供应商"影响后续用例的离线回退口径
  await inject('PUT', `/api/v1/admin/llm-providers/${created.json().id}`, { isActive: false });
  await inject('PUT', `/api/v1/admin/llm-providers/${openaiCreated.json().id}`, { isActive: false });
});

test('llm-logs：分页 + agentKey / cacheHit 过滤（审计含 cacheHit 口径）', async () => {
  // 造三条日志：真实调用 × 2 + 缓存命中 × 1
  await prisma.llmCallLog.createMany({
    data: [
      { agentKey: 'TUTOR', latencyMs: 800, requestPrompt: 'p1', responseBody: 'r1', status: 'SUCCESS' },
      { agentKey: 'SUMMARIZER', latencyMs: 1200, requestPrompt: 'p2', responseBody: 'r2', status: 'SUCCESS' },
      { agentKey: 'TUTOR', cacheHit: true, latencyMs: 0, requestPrompt: 'cacheKey=1:A1:INPUT_CARD:1:zh-CN', responseBody: '', status: 'SUCCESS', errorMessage: 'CACHE_HIT' },
    ],
  });

  const all = await inject('GET', '/api/v1/admin/llm-logs?page=1&limit=2');
  assert.equal(all.statusCode, 200);
  assert.equal(all.json().items.length, 2);
  assert.equal(all.json().total, 3);

  const hits = await inject('GET', '/api/v1/admin/llm-logs?cacheHit=true');
  assert.equal(hits.statusCode, 200);
  assert.equal(hits.json().total, 1);
  assert.equal(hits.json().items[0].agentKey, 'TUTOR');
  assert.equal(hits.json().items[0].cacheHit, true);

  const tutor = await inject('GET', '/api/v1/admin/llm-logs?agentKey=TUTOR&cacheHit=false');
  assert.equal(tutor.statusCode, 200);
  assert.equal(tutor.json().total, 1);
  assert.equal(tutor.json().items[0].latencyMs, 800);
});

test('llm-logs：username 返回与模糊过滤 + 详情端点全量字段（POLA-68-3）', async () => {
  // 关联学生的日志 × 2 + 无用户日志 × 1（离线回退口径）
  const student = await prisma.user.findUnique({ where: { email: 'student@example.com' } });
  assert.ok(student);
  const longPrompt = 'x'.repeat(600);
  const longBody = JSON.stringify({ choices: [{ message: { content: 'y'.repeat(600) } }] });
  await prisma.llmCallLog.createMany({
    data: [
      {
        agentKey: 'TUTOR',
        userId: student.id,
        latencyMs: 900,
        requestPrompt: longPrompt,
        responseBody: longBody,
        status: 'SUCCESS',
      },
      {
        agentKey: 'SUMMARIZER',
        userId: student.id,
        latencyMs: 300,
        requestPrompt: 'p-user',
        responseBody: 'r-user',
        status: 'ERROR',
        errorMessage: 'TIMEOUT',
      },
      { agentKey: 'TUTOR', latencyMs: 0, requestPrompt: 'p-anon', responseBody: '', status: 'SUCCESS' },
    ],
  });

  // 列表返回调用用户；userId 为空的记录 username/email 为 null
  const list = await inject('GET', '/api/v1/admin/llm-logs?agentKey=TUTOR&limit=50');
  assert.equal(list.statusCode, 200);
  const withUser = list.json().items.find((i: { userId: number | null }) => i.userId === student.id);
  assert.ok(withUser);
  assert.equal(withUser.username, student.username);
  assert.equal(withUser.email, student.email);
  const anon = list.json().items.find((i: { userId: number | null }) => i.userId === null);
  assert.ok(anon);
  assert.equal(anon.username, null);
  assert.equal(anon.email, null);

  // 列表截断仍生效（500 字符）
  assert.equal(withUser.requestPrompt.length, 500);
  assert.equal(withUser.responseBody.length, 500);

  // 用户名模糊过滤（contains 口径，seed 用户名 "Estudiante Demo"）
  const byUser = await inject('GET', `/api/v1/admin/llm-logs?username=${encodeURIComponent('studi')}&limit=50`);
  assert.equal(byUser.statusCode, 200);
  assert.ok(byUser.json().total >= 2);
  assert.ok(byUser.json().items.every((i: { username: string | null }) => i.username === student.username));
  const byUnknown = await inject('GET', '/api/v1/admin/llm-logs?username=nobody');
  assert.equal(byUnknown.json().total, 0);

  // 详情端点：全量字段不截断
  const detail = await inject('GET', `/api/v1/admin/llm-logs/${withUser.id}`);
  assert.equal(detail.statusCode, 200);
  assert.equal(detail.json().id, withUser.id);
  assert.equal(detail.json().requestPrompt, longPrompt);
  assert.equal(detail.json().responseBody, longBody);
  assert.equal(detail.json().username, student.username);
  assert.equal(detail.json().errorMessage, null);

  // 不存在 → VALIDATION_INVALID_PARAM
  const notFound = await inject('GET', '/api/v1/admin/llm-logs/999999');
  assert.equal(notFound.statusCode, 400);
  assert.equal(notFound.json().error.code, 'VALIDATION_INVALID_PARAM');
  assert.equal(notFound.json().error.details.entity, 'LLM_LOG');
});

test('llm-logs + cost-report：FALLBACK 状态筛选、供应商字段与离线回退口径（POLA-74）', async () => {
  // 造四条日志（EXAMINER：此前用例未用过，byAgent 口径可精确断言）：
  // 真实成功（带供应商）/ 真实失败 / 离线回退 / 缓存命中
  await prisma.llmCallLog.createMany({
    data: [
      {
        agentKey: 'EXAMINER',
        latencyMs: 700,
        requestPrompt: 'p-real',
        responseBody: 'r-real',
        status: 'SUCCESS',
        providerName: 'TestGateway',
        modelName: 'test-model-x',
      },
      {
        agentKey: 'EXAMINER',
        latencyMs: 900,
        requestPrompt: 'p-err',
        responseBody: '',
        status: 'ERROR',
        errorMessage: 'LLM_PROVIDER_UNAVAILABLE',
        providerName: 'TestGateway',
        modelName: 'test-model-x',
      },
      {
        agentKey: 'EXAMINER',
        latencyMs: 0,
        requestPrompt: 'p-off',
        responseBody: 'r-off',
        status: 'FALLBACK',
        errorMessage: 'OFFLINE_FALLBACK: no LLM provider configured (deterministic dev fallback)',
      },
      { agentKey: 'EXAMINER', cacheHit: true, latencyMs: 0, requestPrompt: 'cacheKey=1', responseBody: '', status: 'SUCCESS', errorMessage: 'CACHE_HIT: 1' },
    ],
  });

  // status=FALLBACK 筛选只命中离线回退记录
  const fallbackOnly = await inject('GET', '/api/v1/admin/llm-logs?status=FALLBACK&agentKey=EXAMINER');
  assert.equal(fallbackOnly.statusCode, 200);
  assert.equal(fallbackOnly.json().total, 1);
  assert.equal(fallbackOnly.json().items[0].status, 'FALLBACK');
  assert.equal(fallbackOnly.json().items[0].providerName, null);
  assert.equal(fallbackOnly.json().items[0].modelName, null);

  // 列表 / 详情返回供应商字段（真实调用记录）
  const list = await inject('GET', '/api/v1/admin/llm-logs?status=SUCCESS&cacheHit=false&agentKey=EXAMINER');
  assert.equal(list.json().total, 1);
  assert.equal(list.json().items[0].providerName, 'TestGateway');
  assert.equal(list.json().items[0].modelName, 'test-model-x');
  const detail = await inject('GET', `/api/v1/admin/llm-logs/${list.json().items[0].id}`);
  assert.equal(detail.json().providerName, 'TestGateway');
  assert.equal(detail.json().modelName, 'test-model-x');

  // 成本报表：fallbacks / fallbackRate 独立计数，errorRate 口径不变（ERROR / 真实调用）
  const report = await inject('GET', '/api/v1/admin/llm/cost-report?days=30');
  assert.equal(report.statusCode, 200);
  const totals = report.json().totals;
  assert.ok(totals.fallbacks >= 1);
  assert.ok(totals.fallbackRate > 0 && totals.fallbackRate <= 1);
  const examiner = report.json().byAgent.find((a: { agentKey: string }) => a.agentKey === 'EXAMINER');
  assert.equal(examiner.calls, 4);
  assert.equal(examiner.realCalls, 2); // FALLBACK 不计入真实调用
  assert.equal(examiner.cacheHits, 1);
  assert.equal(examiner.fallbacks, 1);
  assert.equal(examiner.errors, 1);
  assert.equal(examiner.errorRate, 0.5); // ERROR / 真实调用，口径不变
});

test('llm-logs：删除全部 / 批量删除选中（POLA-84-4）', async () => {
  // 造三条日志（DEL_AGENT 未被此前用例使用，计数可精确断言）
  await prisma.llmCallLog.createMany({
    data: [
      { agentKey: 'DEL_AGENT', latencyMs: 100, requestPrompt: 'd1', responseBody: 'r1', status: 'SUCCESS' },
      { agentKey: 'DEL_AGENT', latencyMs: 200, requestPrompt: 'd2', responseBody: 'r2', status: 'SUCCESS' },
      { agentKey: 'DEL_AGENT', latencyMs: 300, requestPrompt: 'd3', responseBody: 'r3', status: 'SUCCESS' },
    ],
  });

  // batch 校验失败：空 ids / 非正整数 / 超过单次上限 500 → VALIDATION_INVALID_PARAM（field=ids）
  const emptyIds = await inject('POST', '/api/v1/admin/llm-logs/batch-delete', { ids: [] });
  assert.equal(emptyIds.statusCode, 400);
  assert.equal(emptyIds.json().error.code, 'VALIDATION_INVALID_PARAM');
  assert.equal(emptyIds.json().error.details.field, 'ids');

  const badIds = await inject('POST', '/api/v1/admin/llm-logs/batch-delete', { ids: [1, -2] });
  assert.equal(badIds.statusCode, 400);
  assert.equal(badIds.json().error.code, 'VALIDATION_INVALID_PARAM');
  assert.equal(badIds.json().error.details.field, 'ids');

  const tooMany = await inject('POST', '/api/v1/admin/llm-logs/batch-delete', {
    ids: Array.from({ length: 501 }, (_, i) => i + 1),
  });
  assert.equal(tooMany.statusCode, 400);
  assert.equal(tooMany.json().error.code, 'VALIDATION_INVALID_PARAM');
  assert.equal(tooMany.json().error.details.field, 'ids');

  // batch 删除选中 2 条 → deletedCount = 2；不存在的 id 不计入
  const list = await inject('GET', '/api/v1/admin/llm-logs?agentKey=DEL_AGENT&limit=50');
  assert.equal(list.json().total, 3);
  const [id1, id2] = list.json().items.map((i: { id: number }) => i.id);
  const batch = await inject('POST', '/api/v1/admin/llm-logs/batch-delete', { ids: [id1, id2, 999999] });
  assert.equal(batch.statusCode, 200);
  assert.equal(batch.json().deletedCount, 2);
  assert.equal(await prisma.llmCallLog.count({ where: { agentKey: 'DEL_AGENT' } }), 1);

  // 删除全部（所有用户）→ deletedCount = 剩余总数，库清空
  const remaining = await prisma.llmCallLog.count();
  assert.ok(remaining > 0);
  const delAll = await inject('DELETE', '/api/v1/admin/llm-logs');
  assert.equal(delAll.statusCode, 200);
  assert.equal(delAll.json().deletedCount, remaining);
  assert.equal(await prisma.llmCallLog.count(), 0);

  // 删除后列表为空
  const after = await inject('GET', '/api/v1/admin/llm-logs');
  assert.equal(after.json().total, 0);
});

// -------------------- 学生管理 --------------------

test('students：账号 CRUD + 重置密码 + 重置进度 + learning-report + risk 过滤', async () => {
  // 创建
  const created = await inject('POST', '/api/v1/admin/students', {
    email: 'report@example.com',
    username: 'Report Student',
    password: 'password123',
    currentLevel: 'A1',
    timezone: 'UTC',
  });
  assert.equal(created.statusCode, 200);
  const studentId = created.json().id;

  // 重复邮箱 → 400
  const dup = await inject('POST', '/api/v1/admin/students', {
    email: 'report@example.com',
    username: 'Dup',
    password: 'password123',
  });
  assert.equal(dup.statusCode, 400);

  // 详情（含学习统计）
  const detail = await inject('GET', `/api/v1/admin/students/${studentId}`);
  assert.equal(detail.statusCode, 200);
  assert.deepEqual(detail.json().stats, { vocabCount: 0, dueReviewCount: 0, completedTopics: 0 });

  // 更新（级别干预 + 冻结）
  const updated = await inject('PUT', `/api/v1/admin/students/${studentId}`, {
    currentLevel: 'A2',
    status: 'SUSPENDED',
  });
  assert.equal(updated.statusCode, 200);
  assert.equal(updated.json().status, 'SUSPENDED');
  await inject('PUT', `/api/v1/admin/students/${studentId}`, { status: 'ACTIVE' });

  // 重置密码：指定新密码 → 可用新密码登录
  const reset = await inject('POST', `/api/v1/admin/students/${studentId}/reset-password`, {
    newPassword: 'new-password-456',
  });
  assert.equal(reset.statusCode, 200);
  const relogin = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/student-login',
    payload: { identifier: 'report@example.com', password: 'new-password-456' },
  });
  assert.equal(relogin.statusCode, 200);

  // 不指定密码 → 生成随机密码返回一次
  const generated = await inject('POST', `/api/v1/admin/students/${studentId}/reset-password`, {});
  assert.equal(generated.statusCode, 200);
  assert.ok(generated.json().generatedPassword.length >= 8);

  // 造学习数据：5 天未学 + 复习积压 35 + 得分连降 → 三类 risk 齐备
  const topic = await prisma.topic.findFirstOrThrow({ where: { level: 'A1' } });
  const student = await prisma.user.findUniqueOrThrow({ where: { id: studentId } });
  for (let i = 0; i < 35; i++) {
    const entry = await prisma.vocabEntry.upsert({
      where: { word: `risk-test-${i}` },
      update: {},
      create: { word: `risk-test-${i}`, wordType: 'NOUN', translationZh: `词 ${i}`, translationEn: `word ${i}`, isActive: true },
    });
    await prisma.userVocabulary.upsert({
      where: { userId_vocabEntryId: { userId: studentId, vocabEntryId: entry.id } },
      update: { nextReviewAt: new Date() },
      create: { userId: studentId, vocabEntryId: entry.id, topicId: topic.id, nextReviewAt: new Date() },
    });
  }
  for (const [daysAgo, score] of [[7, 90], [6, 70], [5, 50]] as const) {
    await prisma.dailyLog.create({
      data: { userId: studentId, topicId: topic.id, date: new Date(Date.now() - daysAgo * DAY_MS), score },
    });
  }
  await prisma.user.update({ where: { id: studentId }, data: { lastStudyAt: new Date(Date.now() - 5 * DAY_MS) } });

  // learning-report：trend / weakTags / dueBacklog / riskFlags
  const report = await inject('GET', `/api/v1/admin/students/${studentId}/learning-report`);
  assert.equal(report.statusCode, 200);
  const body = report.json();
  assert.equal(body.trend.length, 14);
  assert.ok(Array.isArray(body.weakTags));
  assert.ok(body.dueBacklog > 30);
  assert.deepEqual(body.riskFlags.sort(), ['DISENGAGED', 'REVIEW_BACKLOG', 'SLIDING_SCORE']);

  // 列表 risk 过滤打标（§6.4）
  const backlogList = await inject('GET', '/api/v1/admin/students?risk=REVIEW_BACKLOG');
  assert.equal(backlogList.statusCode, 200);
  assert.ok(backlogList.json().items.some((s: { id: number }) => s.id === studentId));
  const disengagedList = await inject('GET', '/api/v1/admin/students?risk=DISENGAGED');
  assert.ok(disengagedList.json().items.some((s: { id: number }) => s.id === studentId));
  const slidingList = await inject('GET', '/api/v1/admin/students?risk=SLIDING_SCORE');
  assert.ok(slidingList.json().items.some((s: { id: number }) => s.id === studentId));
  // seed 学生无连降得分记录 → 不在 SLIDING_SCORE 过滤结果中
  const seedStudent = await prisma.user.findUniqueOrThrow({ where: { email: 'student@example.com' } });
  assert.ok(slidingList.json().items.every((s: { id: number }) => s.id !== seedStudent.id));

  // 搜索过滤
  const searched = await inject('GET', '/api/v1/admin/students?search=report');
  assert.equal(searched.statusCode, 200);
  assert.ok(searched.json().items.every((s: { email: string }) => s.email.includes('report')));

  // 重置进度：学习状态清空、账号保留
  const resetProgress = await inject('POST', `/api/v1/admin/students/${studentId}/reset-progress`);
  assert.equal(resetProgress.statusCode, 200);
  assert.equal(await prisma.userVocabulary.count({ where: { userId: studentId } }), 0);
  assert.equal(await prisma.dailyLog.count({ where: { userId: studentId } }), 0);
  assert.equal(await prisma.learningEvent.count({ where: { userId: studentId } }), 0);
  const afterReset = await prisma.user.findUniqueOrThrow({ where: { id: studentId } });
  assert.equal(afterReset.status, 'ACTIVE');

  // 不存在的学生 → 400
  const notFound = await inject('GET', '/api/v1/admin/students/999999');
  assert.equal(notFound.statusCode, 400);
  assert.equal(notFound.json().error.code, 'VALIDATION_INVALID_PARAM');
});

test('students：PUT 改邮箱 / 密码（POLA-84-5 编辑补齐）', async () => {
  const created = await inject('POST', '/api/v1/admin/students', {
    email: 'edit-me@example.com',
    username: 'Edit Me',
    password: 'password123',
  });
  assert.equal(created.statusCode, 200);
  const id = created.json().id;

  // 改邮箱 + 改密码
  const updated = await inject('PUT', `/api/v1/admin/students/${id}`, {
    email: 'edited@example.com',
    password: 'changed-password-1',
  });
  assert.equal(updated.statusCode, 200);
  assert.equal(updated.json().email, 'edited@example.com');

  // 新邮箱 + 新密码可登录
  const relogin = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/student-login',
    payload: { identifier: 'edited@example.com', password: 'changed-password-1' },
  });
  assert.equal(relogin.statusCode, 200);

  // 改邮箱撞他人 → 400
  const dupEmail = await inject('PUT', `/api/v1/admin/students/${id}`, {
    email: 'student@example.com',
  });
  assert.equal(dupEmail.statusCode, 400);
  assert.equal(dupEmail.json().error.details.field, 'email');

  // 清理
  const removed = await inject('DELETE', `/api/v1/admin/students/${id}`);
  assert.equal(removed.statusCode, 200);
});

test('students：删除级联清理全部数据 + 守卫拒删管理员 + 不存在 id 报错（POLA-84-5）', async () => {
  const created = await inject('POST', '/api/v1/admin/students', {
    email: 'to-delete@example.com',
    username: 'To Delete',
    password: 'password123',
  });
  assert.equal(created.statusCode, 200);
  const id = created.json().id;

  // 造全量子表数据（覆盖级联删除面）
  const topic = await prisma.topic.findFirstOrThrow({ where: { level: 'A1' } });
  const publicEntry = await prisma.vocabEntry.findFirstOrThrow({ where: { isUserCreated: false } });
  const privateEntry = await prisma.vocabEntry.create({
    data: {
      word: 'privado-delete-test',
      wordType: 'NOUN',
      translationZh: '私有',
      translationEn: 'private',
      isActive: true,
      isUserCreated: true,
      createdByUserId: id,
    },
  });
  const uv = await prisma.userVocabulary.create({
    data: { userId: id, vocabEntryId: publicEntry.id, topicId: topic.id, nextReviewAt: new Date() },
  });
  await prisma.vocabReviewLog.create({
    data: { userId: id, vocabId: uv.id, grade: 'GOOD', intervalBefore: 0, intervalAfter: 1 },
  });
  await prisma.dailyLog.create({ data: { userId: id, topicId: topic.id, date: new Date() } });
  await prisma.learningEvent.create({ data: { userId: id, type: 'SESSION_START', payload: '{}' } });
  await prisma.userTopicProgress.create({ data: { userId: id, topicId: topic.id, status: 'COMPLETED' } });
  await prisma.userErrorTagStat.create({
    data: { userId: id, errorTagKey: 'VERB_CONJ', lastSeenAt: new Date() },
  });
  await prisma.userSkillMastery.create({ data: { userId: id, skill: 'VOCAB' } });
  await prisma.articlePractice.create({
    data: {
      userId: id,
      topicId: topic.id,
      level: 'A1',
      locale: 'zh-CN',
      title: 'Título',
      article: 'Texto',
      questions: '[]',
      practiceDate: new Date(),
    },
  });
  await prisma.llmCallLog.create({
    data: {
      agentKey: 'TUTOR',
      userId: id,
      latencyMs: 1,
      requestPrompt: 'p',
      responseBody: 'r',
      status: 'SUCCESS',
    },
  });

  // 守卫：目标 id 撞管理员账号 → 403 ADMIN_CANNOT_DELETE_ADMIN，数据不动
  const collisionAdmin = await prisma.adminUser.create({
    data: { id, username: `guard-admin-${id}`, passwordHash: 'x', role: 'SUPER_ADMIN' },
  });
  const guarded = await inject('DELETE', `/api/v1/admin/students/${id}`);
  assert.equal(guarded.statusCode, 403);
  assert.equal(guarded.json().error.code, 'ADMIN_CANNOT_DELETE_ADMIN');
  assert.ok(await prisma.user.findUnique({ where: { id } }));
  assert.equal(await prisma.userVocabulary.count({ where: { userId: id } }), 1);
  await prisma.adminUser.delete({ where: { id: collisionAdmin.id } });

  // 删除：单事务级联清理
  const removed = await inject('DELETE', `/api/v1/admin/students/${id}`);
  assert.equal(removed.statusCode, 200);
  assert.equal(removed.json().deletedUserId, id);

  // 各子表该 userId 数据清零
  assert.equal(await prisma.vocabReviewLog.count({ where: { userId: id } }), 0);
  assert.equal(await prisma.userVocabulary.count({ where: { userId: id } }), 0);
  assert.equal(await prisma.dailyLog.count({ where: { userId: id } }), 0);
  assert.equal(await prisma.learningEvent.count({ where: { userId: id } }), 0);
  assert.equal(await prisma.userTopicProgress.count({ where: { userId: id } }), 0);
  assert.equal(await prisma.userErrorTagStat.count({ where: { userId: id } }), 0);
  assert.equal(await prisma.userSkillMastery.count({ where: { userId: id } }), 0);
  assert.equal(await prisma.articlePractice.count({ where: { userId: id } }), 0);
  assert.equal(await prisma.llmCallLog.count({ where: { userId: id } }), 0);
  // 私有词条联动删除，公共词条保留
  assert.equal(await prisma.vocabEntry.count({ where: { createdByUserId: id } }), 0);
  assert.equal(await prisma.vocabEntry.findUnique({ where: { id: privateEntry.id } }), null);
  assert.ok(await prisma.vocabEntry.findUnique({ where: { id: publicEntry.id } }));
  // user 行已删
  assert.equal(await prisma.user.findUnique({ where: { id } }), null);

  // 不存在的学生 → 400
  const notFound = await inject('DELETE', '/api/v1/admin/students/999999');
  assert.equal(notFound.statusCode, 400);
  assert.equal(notFound.json().error.code, 'VALIDATION_INVALID_PARAM');
});
