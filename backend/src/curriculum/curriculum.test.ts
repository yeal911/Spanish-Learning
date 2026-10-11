/**
 * 课程大纲数据契约校验（对应 POLA-54 验收标准）。
 *
 * 覆盖设计文档 §3 / §3.1 / §6.1 的数据契约：
 * - 每级别 Topic 数与《现代西班牙语topic.xlsx》一致（A1:24 A2:18 B1:16 B2:14 C1:8 C2:8），
 *   sortOrder 级别内从 1 连续递增；
 * - 每个 Topic 关联 5-30 个词条；
 * - NOUN 必带阴阳性（M/F）且冠词与阴阳性一致；
 * - VERB 必带五时态 × 六人称变位表（§3.1）；
 * - 中英释义双必填；errorTagKeys 取自 §6.1 十项字典；
 * - 同一词条跨 Topic 复用时定义一致（VocabEntry.word 全局唯一）。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CURRICULUM, ERROR_TAG_KEYS, uniqueVocabEntries } from './index';
import type { Tense, Person } from './conjugations';
import type { TopicSeed, VocabSeed } from './types';

const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const;
const TENSES: Tense[] = ['PRESENTE', 'PRETERITO', 'IMPERFECTO', 'FUTURO', 'CONDICIONAL'];
const PERSONS: Person[] = ['yo', 'tú', 'él', 'nosotros', 'vosotros', 'ellos'];

/** 阴阳性例外：单数阴性名词因重读 a 开头用 el（RAE 规则） */
const ARTICLE_GENDER_EXCEPTIONS = new Set(['el agua']);

function assertArticleMatchesGender(entry: VocabSeed): void {
  const article = entry.word.split(' ')[0];
  const expected = entry.gender === 'M' ? ['el', 'los'] : ['la', 'las'];
  if (ARTICLE_GENDER_EXCEPTIONS.has(entry.word)) return;
  assert.ok(
    expected.includes(article),
    `${entry.word}: gender ${entry.gender} 不匹配冠词 ${article}`,
  );
}

/** 各级别 Topic 数（与《现代西班牙语topic.xlsx》数据源一致） */
const EXPECTED_LEVEL_COUNTS: Record<string, number> = {
  A1: 24,
  A2: 18,
  B1: 16,
  B2: 14,
  C1: 8,
  C2: 8,
};

describe('级别覆盖与排序', () => {
  it('A1-C2 各级别 Topic 数与 xlsx 数据源一致（共 88）', () => {
    assert.equal(CURRICULUM.length, 88, 'Topic 总数应为 88');
    for (const level of LEVELS) {
      const count = CURRICULUM.filter((t) => t.level === level).length;
      assert.equal(
        count,
        EXPECTED_LEVEL_COUNTS[level],
        `${level} 应有 ${EXPECTED_LEVEL_COUNTS[level]} 个 Topic，实际 ${count}`,
      );
    }
  });

  it('sortOrder 级别内从 1 起连续递增', () => {
    for (const level of LEVELS) {
      const orders = CURRICULUM.filter((t) => t.level === level).map((t) => t.sortOrder);
      assert.deepEqual(orders, [...orders].sort((a, b) => a - b), `${level} sortOrder 未按顺序排列`);
      assert.deepEqual(orders, Array.from({ length: orders.length }, (_, i) => i + 1), `${level} sortOrder 不连续`);
    }
  });
});

describe('Topic 数据契约（§3 / §6.1）', () => {
  it('title / titleLocal(zh-CN, en) / grammarFocus 完整', () => {
    for (const topic of CURRICULUM) {
      assert.ok(topic.title.trim(), `${topic.level}-${topic.sortOrder} title 为空`);
      assert.ok(topic.titleLocal['zh-CN'].trim(), `${topic.title} titleLocal.zh-CN 为空`);
      assert.ok(topic.titleLocal.en.trim(), `${topic.title} titleLocal.en 为空`);
      assert.ok(topic.grammarFocus.trim(), `${topic.title} grammarFocus 为空`);
    }
  });

  it('description(zh-CN, en) 全量非空（POLA-94，88 个 Topic 均有说明）', () => {
    for (const topic of CURRICULUM) {
      assert.ok(topic.description['zh-CN'].trim(), `${topic.title} description.zh-CN 为空`);
      assert.ok(topic.description.en.trim(), `${topic.title} description.en 为空`);
    }
  });

  it('errorTagKeys 非空且取自 §6.1 十项字典', () => {
    for (const topic of CURRICULUM) {
      assert.ok(topic.errorTagKeys.length > 0, `${topic.title} errorTagKeys 为空`);
      for (const key of topic.errorTagKeys) {
        assert.ok(
          (ERROR_TAG_KEYS as readonly string[]).includes(key),
          `${topic.title} 含非法错误标签 ${key}`,
        );
      }
    }
  });

  it('每个 Topic 关联 5-30 个词条', () => {
    for (const topic of CURRICULUM) {
      assert.ok(
        topic.vocab.length >= 5 && topic.vocab.length <= 30,
        `${topic.title} 关联 ${topic.vocab.length} 个词条，应在 5-30 之间`,
      );
    }
  });

  it('同一 Topic 内词条不重复', () => {
    for (const topic of CURRICULUM) {
      const words = topic.vocab.map((v) => v.word);
      assert.equal(new Set(words).size, words.length, `${topic.title} 内词条重复`);
    }
  });
});

describe('词条数据契约（§3 / §3.1）', () => {
  it('中英释义双必填', () => {
    for (const entry of uniqueVocabEntries()) {
      assert.ok(entry.translationZh.trim(), `${entry.word} translationZh 为空`);
      assert.ok(entry.translationEn.trim(), `${entry.word} translationEn 为空`);
    }
  });

  it('同一词条跨 Topic 定义一致', () => {
    const seen = new Map<string, VocabSeed>();
    for (const topic of CURRICULUM) {
      for (const entry of topic.vocab) {
        const prev = seen.get(entry.word);
        if (prev) {
          assert.deepEqual(
            entry,
            prev,
            `词条 ${entry.word} 在 ${topic.title} 与其他 Topic 中定义不一致`,
          );
        } else {
          seen.set(entry.word, entry);
        }
      }
    }
  });

  it('NOUN 必带 gender (M/F)，且冠词与阴阳性一致', () => {
    for (const entry of uniqueVocabEntries()) {
      if (entry.wordType !== 'NOUN') continue;
      assert.ok(entry.gender === 'M' || entry.gender === 'F', `${entry.word} 缺少 gender`);
      assertArticleMatchesGender(entry);
    }
  });

  it('非 NOUN 不带 gender；非 VERB 不带 conjugations', () => {
    for (const entry of uniqueVocabEntries()) {
      if (entry.wordType !== 'NOUN') {
        assert.equal(entry.gender, undefined, `${entry.word}（${entry.wordType}）不应带 gender`);
      }
      if (entry.wordType !== 'VERB') {
        assert.equal(entry.conjugations, undefined, `${entry.word}（${entry.wordType}）不应带 conjugations`);
      }
    }
  });

  it('VERB 必带五时态 × 六人称完整变位表（§3.1）', () => {
    for (const entry of uniqueVocabEntries()) {
      if (entry.wordType !== 'VERB') continue;
      const table = entry.conjugations;
      assert.ok(table, `${entry.word} 缺少变位表`);
      assert.ok(table!.infinitive === entry.word, `${entry.word} 变位表 infinitive 不一致`);
      assert.equal(table!.reflexive, entry.word.endsWith('se'), `${entry.word} reflexive 标记与原形不符`);
      assert.equal(typeof table!.irregular, 'boolean');
      for (const tense of TENSES) {
        const forms = table!.tenses[tense];
        assert.ok(forms, `${entry.word} 缺少 ${tense}`);
        for (const person of PERSONS) {
          assert.ok(forms![person]?.trim(), `${entry.word} ${tense}.${person} 为空`);
        }
      }
    }
  });
});

describe('验收抽查', () => {
  it('抽查动词：五时态变位完整、中英释义齐全', () => {
    const byWord = new Map(uniqueVocabEntries().map((v) => [v.word, v]));
    const querer = byWord.get('querer');
    assert.ok(querer, '缺少 querer');
    assert.equal(querer!.conjugations!.tenses.PRESENTE.yo, 'quiero');
    assert.equal(querer!.conjugations!.tenses.PRETERITO.él, 'quiso');
    assert.equal(querer!.conjugations!.tenses.FUTURO.yo, 'querré');
    assert.ok(querer!.translationZh && querer!.translationEn);
  });

  it('抽查名词：阴阳性正确（含 el agua 例外）', () => {
    const byWord = new Map(uniqueVocabEntries().map((v) => [v.word, v]));
    assert.equal(byWord.get('el libro')!.gender, 'M');
    assert.equal(byWord.get('la mesa')!.gender, 'F');
    assert.equal(byWord.get('el agua')!.gender, 'F');
    assert.equal(byWord.get('la mano')!.gender, 'F');
  });

  it('全部 Topic 可供 seed 使用：无空 vocab', () => {
    for (const topic of CURRICULUM) {
      assert.ok(topic.vocab.length > 0, `${topic.title} vocab 为空`);
    }
  });
});
