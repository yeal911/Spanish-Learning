/**
 * POLA-53 验收测试：练习多样化四题型（§4 阶段 2）—— 确定性出题、题型轮换与判分。
 *
 * 覆盖：CLOZE 变位填空（字典变位表，零 LLM）/ TRANSLATION / LISTENING（选义）/
 * SENTENCE（造句包含该词，动词接受变位形式）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { UserVocabulary, VocabEntry } from '@prisma/client';
import {
  buildExercise,
  eligibleExerciseTypes,
  gradeExerciseAnswer,
  isSentenceAnswerValid,
  listeningMeaning,
  pickExerciseType,
  sentenceAcceptableForms,
} from '../agents/examiner';

// ---- fixtures：最小 VocabEntry / UserVocabulary（不触 DB，纯函数输入） ----

function verbEntry(): VocabEntry {
  return {
    id: 1,
    word: 'recomendar',
    wordType: 'VERB',
    translationZh: '推荐',
    translationEn: 'to recommend',
    gender: null,
    conjugations: JSON.stringify({
      infinitive: 'recomendar',
      tenses: {
        PRESENTE: {
          yo: 'recomiendo',
          tú: 'recomiendas',
          él: 'recomienda',
          nosotros: 'recomendamos',
          vosotros: 'recomendáis',
          ellos: 'recomiendan',
        },
        PRETERITO: {
          yo: 'recomendé',
          tú: 'recomendaste',
          él: 'recomendó',
          nosotros: 'recomendamos',
          vosotros: 'recomendasteis',
          ellos: 'recomendaron',
        },
      },
    }),
    exampleSentence: null,
    isActive: true,
    isUserCreated: false,
    createdByUserId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function nounEntry(): VocabEntry {
  return {
    ...verbEntry(),
    id: 2,
    word: 'la carta',
    wordType: 'NOUN',
    translationZh: '菜单',
    translationEn: 'menu',
    gender: 'F',
    conjugations: null,
  };
}

function uv(id: number): UserVocabulary {
  return {
    id,
    userId: 10,
    vocabEntryId: 1,
    topicId: null,
    errorCount: 0,
    intervalDays: 1,
    easeFactor: 2.5,
    nextReviewAt: new Date(),
    lastReviewedAt: null,
    masteryLevel: 1,
    isMastered: false,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

// -------------------- 题型轮换 --------------------

test('可用题型：带变位表的动词四题型全开，其余词条无 CLOZE', () => {
  assert.deepEqual(eligibleExerciseTypes(verbEntry()), [
    'CLOZE',
    'TRANSLATION',
    'LISTENING',
    'SENTENCE',
  ]);
  assert.deepEqual(eligibleExerciseTypes(nounEntry()), ['TRANSLATION', 'LISTENING', 'SENTENCE']);
});

test('题型轮换：按复习次数在可用题型中循环', () => {
  const noun = nounEntry();
  assert.equal(pickExerciseType(noun, 0), 'TRANSLATION');
  assert.equal(pickExerciseType(noun, 1), 'LISTENING');
  assert.equal(pickExerciseType(noun, 2), 'SENTENCE');
  assert.equal(pickExerciseType(noun, 3), 'TRANSLATION');
});

test('强制换题型：与最近一次题型不同（§4.2 困难词池规则统一覆盖）', () => {
  const noun = nounEntry();
  assert.equal(pickExerciseType(noun, 0, 'TRANSLATION'), 'LISTENING');
  assert.equal(pickExerciseType(noun, 2, 'SENTENCE'), 'TRANSLATION');
  // 轮换结果本就与最近题型不同时不重复偏移
  assert.equal(pickExerciseType(noun, 1, 'TRANSLATION'), 'LISTENING');
});

// -------------------- 四题型确定性出题 --------------------

test('CLOZE：变位填空由字典变位表确定性生成（级别内首个可用时态，él 人称）', () => {
  const ex = buildExercise(uv(1), verbEntry(), 'CLOZE', 'A1', 'zh-CN');
  assert.equal(ex.exerciseType, 'CLOZE');
  assert.equal(ex.expectedAnswer, 'recomienda');
  assert.ok(ex.prompt.includes('él (recomendar)'));
  assert.ok(ex.prompt.includes('[PRESENTE]'));
});

test('TRANSLATION：双释义 → 西语原词', () => {
  const ex = buildExercise(uv(1), nounEntry(), 'TRANSLATION', 'A1', 'zh-CN');
  assert.equal(ex.expectedAnswer, 'la carta');
  assert.ok(ex.prompt.includes('菜单 / menu'));
});

test('LISTENING：expectedAnswer 为 locale 释义，题干不泄露原词文本', () => {
  const zh = buildExercise(uv(1), nounEntry(), 'LISTENING', 'A1', 'zh-CN');
  assert.equal(zh.expectedAnswer, '菜单');
  assert.ok(!zh.prompt.includes('carta'));

  const en = buildExercise(uv(1), nounEntry(), 'LISTENING', 'A1', 'en');
  assert.equal(en.expectedAnswer, 'menu');
  assert.equal(listeningMeaning(nounEntry(), 'zh-CN'), '菜单');
  assert.equal(listeningMeaning(nounEntry(), 'es'), 'menu');
});

test('SENTENCE：造句题 expectedAnswer 为原词，题干含提示释义', () => {
  const ex = buildExercise(uv(1), verbEntry(), 'SENTENCE', 'A1', 'zh-CN');
  assert.equal(ex.expectedAnswer, 'recomendar');
  assert.ok(ex.prompt.includes('recomendar'));
  assert.ok(ex.prompt.includes('推荐'));
});

// -------------------- 四题型判分 --------------------

test('判分：CLOZE 精确匹配变位形式', () => {
  const entry = verbEntry();
  const { expectedAnswer } = buildExercise(uv(1), entry, 'CLOZE', 'A1', 'zh-CN');
  assert.equal(gradeExerciseAnswer(entry, 'CLOZE', expectedAnswer, 'recomienda'), true);
  assert.equal(gradeExerciseAnswer(entry, 'CLOZE', expectedAnswer, 'Recomienda.'), true);
  assert.equal(gradeExerciseAnswer(entry, 'CLOZE', expectedAnswer, 'recomiendo'), false);
});

test('判分：TRANSLATION 带冠词名词接受去冠词形式', () => {
  const entry = nounEntry();
  const { expectedAnswer } = buildExercise(uv(1), entry, 'TRANSLATION', 'A1', 'zh-CN');
  assert.equal(gradeExerciseAnswer(entry, 'TRANSLATION', expectedAnswer, 'carta'), true);
  assert.equal(gradeExerciseAnswer(entry, 'TRANSLATION', expectedAnswer, 'el carta'), false);
});

test('判分：LISTENING 选义与 locale 释义精确匹配', () => {
  const entry = nounEntry();
  const { expectedAnswer } = buildExercise(uv(1), entry, 'LISTENING', 'A1', 'zh-CN');
  assert.equal(gradeExerciseAnswer(entry, 'LISTENING', expectedAnswer, '菜单'), true);
  assert.equal(gradeExerciseAnswer(entry, 'LISTENING', expectedAnswer, '账单'), false);
});

test('判分：SENTENCE 须为句子（≥2 词）且包含该词', () => {
  const entry = verbEntry();
  assert.equal(isSentenceAnswerValid(entry, 'Yo recomiendo el pescado.'), true);
  assert.equal(isSentenceAnswerValid(entry, '¿Me recomiendas algo?'), true);
  assert.equal(isSentenceAnswerValid(entry, 'recomendar'), false); // 单词不是句子
  assert.equal(isSentenceAnswerValid(entry, 'Como paella.'), false); // 未用该词
  assert.equal(isSentenceAnswerValid(entry, ''), false);
});

test('SENTENCE 动词接受变位表任意形式（含重音词形）', () => {
  const entry = verbEntry();
  const forms = sentenceAcceptableForms(entry);
  assert.ok(forms.includes('recomiendo'));
  assert.ok(forms.includes('recomendó'));
  assert.equal(isSentenceAnswerValid(entry, 'Ayer él recomendó el pescado.'), true);
  // 词形边界：不得把 "recomienda" 误认成包含 "recomiendo" 之外的近似词
  assert.equal(isSentenceAnswerValid(entry, 'La recomendación es buena.'), false);
});

test('SENTENCE 名词去冠词后仍可命中', () => {
  const entry = nounEntry();
  assert.equal(isSentenceAnswerValid(entry, 'La carta es larga.'), true);
  assert.equal(isSentenceAnswerValid(entry, 'Quiero ver carta.'), true);
  assert.equal(isSentenceAnswerValid(entry, 'La cartas es larga.'), false); // 词形不一致
});
