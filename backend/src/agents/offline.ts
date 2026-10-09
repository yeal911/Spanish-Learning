/**
 * 离线确定性回退生成器（仅开发/测试环境使用）。
 *
 * 触发条件：未配置任何 LLM 供应商（LlmProviderConfig 与环境变量均无 Key）。
 * 目的：让四阶段闭环在无 API Key 的环境下可完整走通与验收；
 * 生产环境配置 Key 后自动切换为真实 LLM 调用，本模块不再被命中。
 *
 * 注意：这里的西语学习内容与 locale 讲解模板是对 "Agent 按 locale 生成"
 * （§10.1）的确定性模拟，不是 UI 文案 —— UI 文案仍全部走前端 i18n 键。
 */
import type {
  InputCardVocab,
  ScenarioCorrection,
  SummarizerOutput,
  TutorLlmOutput,
} from './types';
import type { SrsGrade } from '../services/srs';

type Locale = string;

/** 语法讲解模板（按 locale，模拟 SUMMARIZER 的 locale 相关输出）。 */
const EXPLANATIONS: Record<Locale, Record<string, string>> = {
  'zh-CN': {
    GENDER_AGREEMENT: '西语名词有阴阳性，冠词需要与名词保持一致。',
    VERB_CONJ: '西语动词需要按主语人称变位，不能直接使用原形。',
  },
  en: {
    GENDER_AGREEMENT: 'Spanish nouns have gender; the article must agree with the noun.',
    VERB_CONJ: 'Spanish verbs must be conjugated for the subject; the infinitive cannot stand alone.',
  },
  es: {
    GENDER_AGREEMENT: 'Los sustantivos en español tienen género; el artículo debe concordar.',
    VERB_CONJ: 'Los verbos en español deben conjugarse según el sujeto; el infinitivo no puede ir solo.',
  },
};

function explanationFor(locale: string, tagKey: string): string {
  return (
    EXPLANATIONS[locale]?.[tagKey] ??
    EXPLANATIONS.en[tagKey] ??
    EXPLANATIONS.en.GENDER_AGREEMENT
  );
}

/**
 * TUTOR 离线回退：goldenPhrase 优先取字典 PHRASE 词条的例句（如
 * "¿Me trae la cuenta, por favor?"），否则任一词条例句；scenarioQuestion
 * 用 Topic 标题构造通用情景（西语出题，符合 §9.3 示例语言）。
 */
export function offlineTutor(topicTitle: string, vocab: InputCardVocab[]): TutorLlmOutput {
  const phraseEntry = vocab.find((v) => v.type === 'PHRASE');
  const firstWithExample = vocab.find((v) => v.exampleSentence);
  const goldenPhrase =
    phraseEntry?.exampleSentence ??
    phraseEntry?.word ??
    firstWithExample?.exampleSentence ??
    vocab[0]?.word ??
    '';
  const scenarioQuestion =
    `Imagina una situación real relacionada con "${topicTitle}". ` +
    'Escribe 2-3 frases en español: qué pasa y qué dices.';
  return { goldenPhrase, scenarioQuestion };
}

interface OfflineDetectorContext {
  answer: string;
  locale: string;
  /** 学生词库中的名词（用于阴阳性配合检测）。 */
  nouns: { word: string; gender: string }[];
  /** 学生词库中的动词（原形 → 各人称变位，用于变位检测）。 */
  verbs: { infinitive: string; presente: Record<string, string> }[];
}

/**
 * SUMMARIZER 离线回退：基于字典数据的启发式批改。
 *
 * 检测器（确定性，可复现）：
 * - 冠词-名词阴阳性不一致 → GENDER_AGREEMENT（如 "el carta"）
 * - 人称代词后直接跟动词原形 → VERB_CONJ（如 "Yo recomendar ..."）
 *
 * 评分：基础分 + 话题词汇使用 + 长度加成 - 每处扣分；四档由分数推导。
 * QA 可用含上述错误的作答验证 errorTags 结构化输出与 UserErrorTagStat 累积。
 */
export function offlineSummarizer(ctx: OfflineDetectorContext): SummarizerOutput {
  const answer = ctx.answer.trim();
  if (!answer) {
    return { corrections: [], errorTags: [], grade: 'AGAIN', score: 1 };
  }

  const corrections: ScenarioCorrection[] = [];
  const errorTags = new Set<string>();
  const lower = answer.toLowerCase();

  // 检测器 1：冠词与名词阴阳性不一致
  for (const noun of ctx.nouns) {
    const bare = noun.word.replace(/^(el|la|los|las)\s+/i, '').toLowerCase();
    if (!bare) continue;
    const wrongArticle = noun.gender === 'M' ? 'la' : 'el';
    const rightArticle = noun.gender === 'M' ? 'el' : 'la';
    const pattern = new RegExp(`\\b${wrongArticle}\\s+${bare.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    const hit = answer.match(pattern);
    if (hit) {
      const original = hit[0];
      corrections.push({
        original,
        nativeAlternative: original.replace(new RegExp(`^${wrongArticle}`, 'i'), rightArticle),
        explanation: explanationFor(ctx.locale, 'GENDER_AGREEMENT'),
        errorTags: ['GENDER_AGREEMENT'],
      });
      errorTags.add('GENDER_AGREEMENT');
    }
  }

  // 检测器 2：人称代词 + 动词原形（未变位）
  const pronounToPerson: Record<string, string> = {
    yo: 'yo',
    tú: 'tú',
    'él': 'él',
    ella: 'él',
    usted: 'él',
    nosotros: 'nosotros',
    nosotras: 'nosotros',
    vosotros: 'vosotros',
    vosotras: 'vosotros',
    ellos: 'ellos',
    ellas: 'ellos',
  };
  for (const verb of ctx.verbs) {
    const pattern = new RegExp(
      `\\b(yo|tú|él|ella|usted|nosotros|nosotras|vosotros|vosotras|ellos|ellas)\\s+${verb.infinitive.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`,
      'i',
    );
    const hit = answer.match(pattern);
    if (hit) {
      const pronoun = hit[1].toLowerCase();
      const person = pronounToPerson[pronoun];
      const conjugated = verb.presente[person];
      if (conjugated) {
        corrections.push({
          original: hit[0],
          nativeAlternative: hit[0].replace(new RegExp(verb.infinitive, 'i'), conjugated),
          explanation: explanationFor(ctx.locale, 'VERB_CONJ'),
          errorTags: ['VERB_CONJ'],
        });
        errorTags.add('VERB_CONJ');
      }
    }
  }

  // 评分：长度 + 词汇丰富度 - 错误扣分
  const wordCount = lower.split(/\s+/).filter(Boolean).length;
  let score = 40 + Math.min(20, wordCount * 2) - corrections.length * 15;
  score = Math.max(1, Math.min(100, score));

  const grade: SrsGrade = score >= 85 ? 'EASY' : score >= 65 ? 'GOOD' : score >= 45 ? 'HARD' : 'AGAIN';

  return {
    corrections,
    errorTags: [...errorTags],
    grade,
    score,
  };
}
