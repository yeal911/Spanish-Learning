/**
 * §3.1 动词变位表构建器（POLA-54）。
 *
 * 释义与变位是确定性数据，不走 LLM（§3.1）：这里用纯函数生成
 * 五时态（PRESENTE / PRETERITO / IMPERFECTO / FUTURO / CONDICIONAL）× 六人称的变位表。
 *
 * - `verb()`：规则动词与元音变化动词（e→ie / e→i / o→ue / u→ue）按规则推导；
 * - `irregularVerb()`：其余不规则动词（ser/estar/ir 家族、不规则将来时、正字法变化等）
 *   在数据文件中显式给出全部变位，避免规则推导出错。
 *
 * 反身动词以原形带 se（如 levantarse）声明，`reflexive: true`；
 * 变位形式本身不含代词（levanto / acostó），代词由练习生成侧单独处理。
 */

/** §3.1 规定的五个时态 */
export type Tense = 'PRESENTE' | 'PRETERITO' | 'IMPERFECTO' | 'FUTURO' | 'CONDICIONAL';

/** 六个人称（§3.1 示例中的键） */
export type Person = 'yo' | 'tú' | 'él' | 'nosotros' | 'vosotros' | 'ellos';

/** §3.1 变位表 JSON 结构（入库前 JSON.stringify） */
export interface ConjugationTable {
  infinitive: string;
  irregular: boolean;
  stemChange: string | null;
  reflexive: boolean;
  tenses: Record<Tense, Record<Person, string>>;
}

/** 六人称顺序：yo, tú, él, nosotros, vosotros, ellos */
export type Forms = [string, string, string, string, string, string];

/** 元音变化（词干最后一个匹配元音发生替换） */
export type StemChange = 'e→ie' | 'e→i' | 'o→ue' | 'u→ue';

const PERSONS: Person[] = ['yo', 'tú', 'él', 'nosotros', 'vosotros', 'ellos'];

const PRESENTE_ENDINGS: Record<'ar' | 'er' | 'ir', string[]> = {
  ar: ['o', 'as', 'a', 'amos', 'áis', 'an'],
  er: ['o', 'es', 'e', 'emos', 'éis', 'en'],
  ir: ['o', 'es', 'e', 'imos', 'ís', 'en'],
};

const PRETERITO_ENDINGS: Record<'ar' | 'er' | 'ir', string[]> = {
  ar: ['é', 'aste', 'ó', 'amos', 'asteis', 'aron'],
  er: ['í', 'iste', 'ió', 'imos', 'isteis', 'ieron'],
  ir: ['í', 'iste', 'ió', 'imos', 'isteis', 'ieron'],
};

const IMPERFECTO_ENDINGS: Record<'ar' | 'er' | 'ir', string[]> = {
  ar: ['aba', 'abas', 'aba', 'ábamos', 'abais', 'aban'],
  er: ['ía', 'ías', 'ía', 'íamos', 'íais', 'ían'],
  ir: ['ía', 'ías', 'ía', 'íamos', 'íais', 'ían'],
};

const FUTURO_ENDINGS = ['é', 'ás', 'á', 'emos', 'éis', 'án'];
const CONDICIONAL_ENDINGS = ['ía', 'ías', 'ía', 'íamos', 'íais', 'ían'];

/** -ir 元音变化动词在简单过去时第三人称单复数再变元音：pidió / durmió */
const PRETERITO_STEM_CHANGE: Partial<Record<StemChange, [string, string]>> = {
  'e→ie': ['e', 'i'],
  'e→i': ['e', 'i'],
  'o→ue': ['o', 'u'],
};

function splitInfinitive(infinitive: string): { stem: string; ending: 'ar' | 'er' | 'ir' } {
  for (const ending of ['ar', 'er', 'ir'] as const) {
    if (infinitive.endsWith(ending)) {
      return { stem: infinitive.slice(0, -2), ending };
    }
  }
  throw new Error(`Not an infinitive: ${infinitive}`);
}

/** 元音变化作用于词干中最后一个匹配元音（querer → quie-，empezar → empie-） */
function applyVowelChange(stem: string, from: string, to: string): string {
  const idx = stem.lastIndexOf(from);
  if (idx < 0) {
    throw new Error(`Stem "${stem}" does not contain "${from}"`);
  }
  return stem.slice(0, idx) + to + stem.slice(idx + 1);
}

function zipForms(forms: Forms): Record<Person, string> {
  return Object.fromEntries(PERSONS.map((p, i) => [p, forms[i]])) as Record<Person, string>;
}

function conjugateForms(stem: string, endings: string[]): Forms {
  return endings.map((e) => stem + e) as Forms;
}

export interface VerbOptions {
  stemChange?: StemChange;
  reflexive?: boolean;
}

/** 规则 / 元音变化动词：按规则推导五时态变位。 */
export function verb(infinitive: string, opts: VerbOptions = {}): ConjugationTable {
  const change = opts.stemChange ?? null;
  // 反身原形（levantarse）先剥离 se 再切词干；将来时/条件时态加在裸原形上
  const base = opts.reflexive && infinitive.endsWith('se') ? infinitive.slice(0, -2) : infinitive;
  const { stem, ending } = splitInfinitive(base);

  // 现在时：1/2/3/6 人称变元音，nosotros/vosotros 不变（pensamos, no *piensamos）
  const presenteStem = change
    ? applyVowelChange(stem, change[0], change.slice(2))
    : stem;
  const presente = PRESENTE_ENDINGS[ending].map((e, i) =>
    (i === 3 || i === 4 ? stem : presenteStem) + e,
  ) as Forms;

  // 简单过去时：仅 -ir 元音变化动词在第三人称单复数再变元音（pidió / durmieron）
  const preteritoPair = change ? PRETERITO_STEM_CHANGE[change] : undefined;
  const preteritoStem3 =
    ending === 'ir' && preteritoPair ? applyVowelChange(stem, preteritoPair[0], preteritoPair[1]) : stem;
  const preterito = PRETERITO_ENDINGS[ending].map((e, i) =>
    (i === 2 || i === 5 ? preteritoStem3 : stem) + e,
  ) as Forms;

  const imperfecto = conjugateForms(stem, IMPERFECTO_ENDINGS[ending]);
  const futuro = conjugateForms(base, FUTURO_ENDINGS);
  const condicional = conjugateForms(base, CONDICIONAL_ENDINGS);

  return {
    infinitive,
    irregular: false,
    stemChange: change,
    reflexive: opts.reflexive ?? false,
    tenses: {
      PRESENTE: zipForms(presente),
      PRETERITO: zipForms(preterito),
      IMPERFECTO: zipForms(imperfecto),
      FUTURO: zipForms(futuro),
      CONDICIONAL: zipForms(condicional),
    },
  };
}

export interface IrregularVerbOptions {
  stemChange?: string | null;
  reflexive?: boolean;
}

/** 不规则动词：显式给出五时态 × 六人称全部变位。 */
export function irregularVerb(
  infinitive: string,
  tenses: Record<Tense, Forms>,
  opts: IrregularVerbOptions = {},
): ConjugationTable {
  return {
    infinitive,
    irregular: true,
    stemChange: opts.stemChange ?? null,
    reflexive: opts.reflexive ?? false,
    tenses: {
      PRESENTE: zipForms(tenses.PRESENTE),
      PRETERITO: zipForms(tenses.PRETERITO),
      IMPERFECTO: zipForms(tenses.IMPERFECTO),
      FUTURO: zipForms(tenses.FUTURO),
      CONDICIONAL: zipForms(tenses.CONDICIONAL),
    },
  };
}
