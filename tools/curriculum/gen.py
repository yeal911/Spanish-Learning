# -*- coding: utf-8 -*-
"""课程大纲生成器（POLA-54）。

读取 repo 根目录《现代西班牙语topic.xlsx》（88 个 Topic，A1-C2），
合并人工审校的词条释义映射（words_a/b/c.py）与 Topic 元数据（本文件 TOPIC_META），
生成 backend/src/curriculum/data/ 下的 TS 数据文件：

  entries.ts    全部唯一词条（VocabSeed 字典，key = xlsx 原词）
  topics-a1.ts ~ topics-c2.ts   各级别 TopicSeed（vocab 引用 entries）

用法：python3 tools/curriculum/gen.py（在 repo 根目录执行）
校验：xlsx 中每个词必须有释义映射（缺失即报错）；映射中未被引用的词给出警告。
"""
import sys
from pathlib import Path

import openpyxl

sys.path.insert(0, str(Path(__file__).parent))
from words_a import WORDS as WORDS_A
from words_b import WORDS as WORDS_B
from words_c import WORDS as WORDS_C

REPO = Path(__file__).resolve().parents[2]
XLSX = REPO / '现代西班牙语topic.xlsx'
OUT_DIR = REPO / 'backend' / 'src' / 'curriculum' / 'data'

WORDS = {**WORDS_A, **WORDS_B, **WORDS_C}

# Topic 元数据：topic_ID -> (西语标题, 英文标题, 训练错误标签)
# 错误标签从 §6.1 十项字典选取，供 Planner 弱点匹配调度。
TOPIC_META = {
    # ---------- A1 ----------
    'A1-001': ('El alfabeto y la pronunciación', 'The alphabet and pronunciation', ['SPELLING']),
    'A1-002': ('Saludos y expresiones cotidianas', 'Greetings and everyday expressions', ['REGISTER', 'SPELLING']),
    'A1-003': ('Pronombres personales y ser/estar', 'Personal pronouns and ser/estar', ['SER_ESTAR', 'PRONOUN', 'VERB_CONJ']),
    'A1-004': ('Género y número del sustantivo', 'Noun gender and number', ['GENDER_AGREEMENT']),
    'A1-005': ('Artículos definidos e indefinidos', 'Definite and indefinite articles', ['GENDER_AGREEMENT', 'SPELLING']),
    'A1-006': ('Concordancia del adjetivo', 'Adjective agreement', ['GENDER_AGREEMENT', 'WORD_ORDER']),
    'A1-007': ('Adjetivos posesivos', 'Possessive adjectives', ['GENDER_AGREEMENT', 'PRONOUN']),
    'A1-008': ('Demostrativos', 'Demonstratives', ['GENDER_AGREEMENT', 'PRONOUN']),
    'A1-009': ('Números y expresión de la hora', 'Numbers and telling time', ['SPELLING', 'WORD_CHOICE']),
    'A1-010': ('Preposiciones básicas', 'Basic prepositions', ['PREPOSITION']),
    'A1-011': ('Interrogativos y preguntas', 'Question words and questions', ['WORD_ORDER', 'SPELLING']),
    'A1-012': ('Presente de indicativo: verbos regulares', 'Present indicative: regular verbs', ['VERB_CONJ']),
    'A1-013': ('Presente: verbos irregulares', 'Present tense: irregular verbs', ['VERB_CONJ', 'SPELLING']),
    'A1-014': ('Verbos reflexivos', 'Reflexive verbs', ['VERB_CONJ', 'PRONOUN']),
    'A1-015': ('Perífrasis: ir a / tener que / querer + infinitivo', 'Verb phrases: ir a / tener que / querer + infinitive', ['VERB_CONJ', 'PREPOSITION']),
    'A1-016': ('Negación y pronombres indefinidos', 'Negation and indefinite pronouns', ['WORD_CHOICE', 'PRONOUN']),
    'A1-017': ('Exclamaciones', 'Exclamations', ['SPELLING', 'WORD_ORDER']),
    'A1-018': ('El tiempo y la fecha', 'Weather and dates', ['SER_ESTAR', 'WORD_CHOICE']),
    'A1-019': ('La familia y la descripción personal', 'Family and personal description', ['GENDER_AGREEMENT', 'SER_ESTAR']),
    'A1-020': ('Actividades y aficiones', 'Activities and hobbies', ['VERB_CONJ', 'WORD_CHOICE']),
    'A1-021': ('Comida y compras', 'Food and shopping', ['GENDER_AGREEMENT', 'WORD_CHOICE']),
    'A1-022': ('Localización espacial', 'Spatial location', ['PREPOSITION', 'SER_ESTAR']),
    'A1-023': ('Pronombres de complemento directo', 'Direct object pronouns', ['PRONOUN', 'WORD_ORDER']),
    'A1-024': ('Repaso general y comunicación', 'General review and communication', ['WORD_ORDER', 'WORD_CHOICE']),
    # ---------- A2 ----------
    'A2-001': ('Participio como adjetivo', 'Past participle as adjective', ['GENDER_AGREEMENT', 'SPELLING']),
    'A2-002': ('Pretérito indefinido', 'Simple past tense', ['TENSE', 'VERB_CONJ']),
    'A2-003': ('Pretérito imperfecto', 'Imperfect past tense', ['TENSE', 'VERB_CONJ']),
    'A2-004': ('Indefinido vs. imperfecto', 'Preterite vs. imperfect', ['TENSE', 'WORD_CHOICE']),
    'A2-005': ('Pretérito perfecto compuesto', 'Present perfect tense', ['TENSE', 'VERB_CONJ']),
    'A2-006': ('Imperativo afirmativo', 'Affirmative imperative', ['VERB_CONJ', 'REGISTER']),
    'A2-007': ('Imperativo negativo y subjuntivo', 'Negative imperative and subjunctive', ['VERB_CONJ', 'WORD_ORDER']),
    'A2-008': ('Gerundio', 'Gerund', ['VERB_CONJ', 'SPELLING']),
    'A2-009': ('Futuro imperfecto', 'Simple future tense', ['TENSE', 'VERB_CONJ']),
    'A2-010': ('Complemento indirecto y pronombres dobles', 'Indirect object and double pronouns', ['PRONOUN', 'WORD_ORDER']),
    'A2-011': ('Posición de los pronombres', 'Pronoun placement', ['PRONOUN', 'WORD_ORDER']),
    'A2-012': ('Relativos y oraciones de relativo', 'Relative pronouns and clauses', ['WORD_ORDER', 'PRONOUN']),
    'A2-013': ('El cuerpo y la salud', 'Body and health', ['SER_ESTAR', 'GENDER_AGREEMENT']),
    'A2-014': ('El tiempo y la naturaleza', 'Weather and nature', ['SER_ESTAR', 'WORD_CHOICE']),
    'A2-015': ('Perífrasis verbales de uso diario', 'Everyday verbal periphrases', ['VERB_CONJ', 'PREPOSITION']),
    'A2-016': ('Coordinación y subordinación', 'Coordination and subordination', ['WORD_ORDER', 'PREPOSITION']),
    'A2-017': ('Los usos de se', 'The uses of se', ['PRONOUN', 'VERB_CONJ']),
    'A2-018': ('Colocaciones verbales cotidianas', 'Everyday verb collocations', ['VERB_CONJ', 'WORD_CHOICE']),
    # ---------- B1 ----------
    'B1-001': ('Subjuntivo presente: introducción', 'Present subjunctive: introduction', ['VERB_CONJ', 'SPELLING']),
    'B1-002': ('Disparadores del subjuntivo', 'Subjunctive triggers', ['VERB_CONJ', 'WORD_CHOICE']),
    'B1-003': ('Subjuntivo imperfecto', 'Imperfect subjunctive', ['VERB_CONJ', 'TENSE']),
    'B1-004': ('Los pasados en contraste', 'Past tenses in contrast', ['TENSE', 'WORD_CHOICE']),
    'B1-005': ('Pluscuamperfecto', 'Pluperfect tense', ['TENSE', 'VERB_CONJ']),
    'B1-006': ('Condicional simple', 'Simple conditional', ['TENSE', 'VERB_CONJ']),
    'B1-007': ('Oraciones condicionales', 'Conditional clauses', ['TENSE', 'VERB_CONJ']),
    'B1-008': ('Oraciones sustantivas', 'Noun clauses', ['WORD_ORDER', 'VERB_CONJ']),
    'B1-009': ('Oraciones de relativo en profundidad', 'Relative clauses in depth', ['PRONOUN', 'WORD_ORDER']),
    'B1-010': ('Oraciones subordinadas adverbiales', 'Adverbial subordinate clauses', ['TENSE', 'WORD_ORDER']),
    'B1-011': ('Estilo indirecto: introducción', 'Reported speech: introduction', ['TENSE', 'VERB_CONJ']),
    'B1-012': ('Vocabulario de temas sociales', 'Social issues vocabulary', ['WORD_CHOICE', 'REGISTER']),
    'B1-013': ('Contrastes culturales', 'Cultural contrasts', ['WORD_CHOICE', 'REGISTER']),
    'B1-014': ('Vocabulario especializado', 'Specialized vocabulary', ['WORD_CHOICE', 'SPELLING']),
    'B1-015': ('Sinonimia, antonimia y colocaciones', 'Synonyms, antonyms and collocations', ['WORD_CHOICE', 'PREPOSITION']),
    'B1-016': ('Opinión y argumentación', 'Expressing opinion and argument', ['REGISTER', 'WORD_ORDER']),
    # ---------- B2 ----------
    'B2-001': ('Subjuntivo pluscuamperfecto', 'Pluperfect subjunctive', ['VERB_CONJ', 'TENSE']),
    'B2-002': ('Subjuntivo futuro', 'Future subjunctive', ['VERB_CONJ', 'SPELLING']),
    'B2-003': ('Condicional compuesto', 'Conditional perfect', ['TENSE', 'VERB_CONJ']),
    'B2-004': ('Condicionales en profundidad', 'Conditionals in depth', ['TENSE', 'VERB_CONJ']),
    'B2-005': ('Estilo indirecto avanzado', 'Advanced reported speech', ['TENSE', 'VERB_CONJ']),
    'B2-006': ('De la cita al estilo indirecto', 'From quotation to reported speech', ['TENSE', 'VERB_CONJ']),
    'B2-007': ('Voz pasiva y pasiva refleja', 'Passive voice and reflexive passive', ['VERB_CONJ', 'WORD_ORDER']),
    'B2-008': ('Relativos compuestos', 'Compound relative pronouns', ['PRONOUN', 'WORD_ORDER']),
    'B2-009': ('Conectores y cohesión discursiva', 'Connectors and discourse cohesion', ['WORD_ORDER', 'WORD_CHOICE']),
    'B2-010': ('Pronombres enclíticos y proclíticos', 'Enclitic and proclitic pronouns', ['PRONOUN', 'WORD_ORDER']),
    'B2-011': ('Sustitución léxica avanzada', 'Advanced lexical substitution', ['WORD_CHOICE', 'REGISTER']),
    'B2-012': ('Debate y argumentación', 'Debate and argumentation', ['REGISTER', 'WORD_ORDER']),
    'B2-013': ('Escritura formal y académica', 'Formal and academic writing', ['REGISTER', 'WORD_ORDER']),
    'B2-014': ('Coherencia y lógica del discurso', 'Discourse coherence and logic', ['WORD_ORDER', 'WORD_CHOICE']),
    # ---------- C1 ----------
    'C1-001': ('Subordinadas complejas y subjuntivo', 'Complex clauses and subjunctive', ['VERB_CONJ', 'TENSE']),
    'C1-002': ('Registro formal e informal', 'Formal and informal register', ['REGISTER', 'WORD_CHOICE']),
    'C1-003': ('Metáforas culturales e idiotismos', 'Cultural metaphors and idioms', ['WORD_CHOICE', 'REGISTER']),
    'C1-004': ('Comprensión e inferencia avanzadas', 'Advanced comprehension and inference', ['WORD_CHOICE', 'TENSE']),
    'C1-005': ('Mediación y síntesis de información', 'Mediation and information synthesis', ['WORD_CHOICE', 'REGISTER']),
    'C1-006': ('Pragmática y cortesía avanzadas', 'Advanced pragmatics and politeness', ['REGISTER', 'WORD_CHOICE']),
    'C1-007': ('Análisis del discurso académico', 'Academic discourse analysis', ['WORD_CHOICE', 'WORD_ORDER']),
    'C1-008': ('Cohesión y coherencia evaluadas', 'Cohesion and coherence assessed', ['WORD_ORDER', 'WORD_CHOICE']),
    # ---------- C2 ----------
    'C2-001': ('Lenguaje literario y retórica', 'Literary language and rhetoric', ['WORD_CHOICE', 'REGISTER']),
    'C2-002': ('Escritura académica avanzada', 'Advanced academic writing', ['REGISTER', 'WORD_ORDER']),
    'C2-003': ('Mediación intercultural', 'Intercultural mediation', ['REGISTER', 'WORD_CHOICE']),
    'C2-004': ('Discurso multimodal y digital', 'Multimodal and digital discourse', ['WORD_CHOICE', 'SPELLING']),
    'C2-005': ('Lenguaje de especialidad', 'Specialist language', ['WORD_CHOICE', 'REGISTER']),
    'C2-006': ('Variedades del español', 'Varieties of Spanish', ['WORD_CHOICE', 'REGISTER']),
    'C2-007': ('Implicaturas y sobreentendidos', 'Implicatures and presuppositions', ['WORD_CHOICE', 'REGISTER']),
    'C2-008': ('Español clásico e histórico', 'Classical and historical Spanish', ['WORD_CHOICE', 'SPELLING']),
}

TENSE_ORDER = ['PRESENTE', 'PRETERITO', 'IMPERFECTO', 'FUTURO', 'CONDICIONAL']


def load_topics():
    """解析 xlsx：返回按出现顺序的 topic 列表（词已按保留首现顺序去重）。"""
    wb = openpyxl.load_workbook(XLSX, data_only=True)
    ws = wb['工作表1']
    topics = []
    for row in list(ws.iter_rows(values_only=True))[1:]:
        if not row[0]:
            continue
        topic_id = str(row[0]).strip()
        level, num = topic_id.split('-')
        words = [w.strip() for w in str(row[5]).split('|') if w.strip()]
        seen, deduped = set(), []
        for w in words:
            if w not in seen:
                seen.add(w)
                deduped.append(w)
        if len(deduped) < len(words):
            dupes = [w for w in words if words.count(w) > 1]
            print(f'  note: {topic_id} 去除重复词: {sorted(set(dupes))}')
        grammar = [g.strip() for g in str(row[4]).split('|') if g.strip()]
        topics.append({
            'id': topic_id,
            'level': level,
            'sortOrder': int(num),
            'name_zh': str(row[2]).strip(),
            'desc': str(row[3]).strip() if row[3] else '',
            'grammar': grammar,
            'words': deduped,
        })
    return topics


def ts_str(s):
    return "'" + s.replace('\\', '\\\\').replace("'", "\\'") + "'"


def emit_entry(key, spec):
    """生成单个词条的 TS 对象字面量（不含 conjugations）。"""
    t = spec['t']
    lines = []
    if t == 'NOUN':
        word = f"{spec['art']} {key}"
        lines.append(f'  {ts_str(key)}: {{')
        lines.append(f"    word: {ts_str(word)},")
        lines.append("    wordType: 'NOUN',")
        lines.append(f"    translationZh: {ts_str(spec['zh'])},")
        lines.append(f"    translationEn: {ts_str(spec['en'])},")
        lines.append(f"    gender: '{spec['g']}',")
    elif t == 'VERB':
        lines.append(f'  {ts_str(key)}: {{')
        lines.append(f"    word: {ts_str(key)},")
        lines.append("    wordType: 'VERB',")
        lines.append(f"    translationZh: {ts_str(spec['zh'])},")
        lines.append(f"    translationEn: {ts_str(spec['en'])},")
        conj = emit_conjugations(key, spec)
        lines.append(f'    conjugations: {conj},')
    else:
        wt = 'ADJ' if t == 'ADJ' else 'PHRASE'
        lines.append(f'  {ts_str(key)}: {{')
        lines.append(f"    word: {ts_str(key)},")
        lines.append(f"    wordType: '{wt}',")
        lines.append(f"    translationZh: {ts_str(spec['zh'])},")
        lines.append(f"    translationEn: {ts_str(spec['en'])},")
    lines.append('  },')
    return '\n'.join(lines)


def emit_conjugations(key, spec):
    """生成 verb(...) / irregularVerb(...) 调用。"""
    if spec.get('irr'):
        forms = spec['irr']
        body = ',\n'.join(
            f'      {t}: [' + ', '.join(ts_str(f) for f in forms[t]) + ']'
            for t in TENSE_ORDER
        )
        opts = ', { reflexive: true }' if spec.get('refl') else ''
        return f"irregularVerb({ts_str(key)}, {{\n{body},\n    }}{opts})"
    opts = []
    if spec.get('stem'):
        opts.append(f"stemChange: {ts_str(spec['stem'])}")
    if spec.get('refl'):
        opts.append('reflexive: true')
    opt_str = f"{{ {', '.join(opts)} }}" if opts else ''
    return f"verb({ts_str(key)}{', ' + opt_str if opt_str else ''})"


def main():
    topics = load_topics()
    print(f'解析 xlsx：{len(topics)} 个 Topic')

    # 校验：xlsx 每个词必须有释义映射
    used = []
    missing = []
    for t in topics:
        for w in t['words']:
            used.append(w)
            if w not in WORDS:
                missing.append(f"{t['id']}: {w}")
    if missing:
        print('缺少释义映射的词条：')
        for m in missing:
            print(f'  {m}')
        sys.exit(1)
    extra = sorted(set(WORDS) - set(used))
    if extra:
        print(f'警告：映射中未被 xlsx 引用的词条 {len(extra)} 个：')
        for w in extra:
            print(f'  {w}')

    # 校验：Topic 元数据全覆盖
    for t in topics:
        if t['id'] not in TOPIC_META:
            print(f"缺少 TOPIC_META: {t['id']}")
            sys.exit(1)
    unused_meta = sorted(set(TOPIC_META) - {t['id'] for t in topics})
    if unused_meta:
        print(f'警告：TOPIC_META 未被引用：{unused_meta}')

    # entries.ts：按首次出现顺序输出全部唯一词条
    order = []
    seen = set()
    for t in topics:
        for w in t['words']:
            if w not in seen:
                seen.add(w)
                order.append(w)

    out = []
    out.append('/**')
    out.append(' * 词汇字典（POLA-54）：《现代西班牙语》A1-C2 全部唯一词条。')
    out.append(' *')
    out.append(' * 数据源：repo 根目录《现代西班牙语topic.xlsx》，释义/词性/变位由')
    out.append(' * tools/curriculum/words_*.py 人工审校维护，经 tools/curriculum/gen.py 生成。')
    out.append(' * 请勿手改本文件 —— 修改映射后重新运行生成器。')
    out.append(' *')
    out.append(' * key 为 xlsx 原词；NOUN 词条形式带定冠词（如 "el libro"），与 VocabEntry 惯例一致。')
    out.append(' */')
    out.append("import { irregularVerb, verb } from '../conjugations';")
    out.append("import type { VocabSeed } from '../types';")
    out.append('')
    out.append('export const ENTRIES: Record<string, VocabSeed> = {')
    for key in order:
        out.append(emit_entry(key, WORDS[key]))
    out.append('};')
    out.append('')
    out.append('/** 按 xlsx 原词取词条；缺失视为数据错误，直接抛错。 */')
    out.append('export function pickVocab(words: string[]): VocabSeed[] {')
    out.append('  return words.map((w) => {')
    out.append('    const entry = ENTRIES[w];')
    out.append("    if (!entry) throw new Error(`curriculum entry missing: ${w}`);")
    out.append('    return entry;')
    out.append('  });')
    out.append('}')
    out.append('')
    (OUT_DIR / 'entries.ts').write_text('\n'.join(out), encoding='utf-8')

    # topics-<level>.ts
    by_level = {}
    for t in topics:
        by_level.setdefault(t['level'], []).append(t)
    for level, lv_topics in by_level.items():
        title_es, title_en, tags = TOPIC_META[lv_topics[0]['id']]
        _ = (title_es, title_en, tags)
        out = []
        out.append('/**')
        out.append(f' * {level} 课程大纲（数据源：《现代西班牙语topic.xlsx》，经 tools/curriculum/gen.py 生成）。')
        out.append(' */')
        out.append("import type { TopicSeed } from '../types';")
        out.append("import { pickVocab } from './entries';")
        out.append('')
        out.append(f'export const {level}: TopicSeed[] = [')
        for t in lv_topics:
            title_es, title_en, tags = TOPIC_META[t['id']]
            grammar = '；'.join(t['grammar'])
            out.append('  {')
            out.append(f"    level: '{t['level']}',")
            out.append(f"    sortOrder: {t['sortOrder']},")
            out.append(f'    title: {ts_str(title_es)},')
            out.append(f"    titleLocal: {{ 'zh-CN': {ts_str(t['name_zh'])}, en: {ts_str(title_en)} }},")
            out.append(f'    grammarFocus: {ts_str(grammar)},')
            out.append(f"    errorTagKeys: [{', '.join(ts_str(tag) for tag in tags)}],")
            out.append(f"    vocab: pickVocab([{', '.join(ts_str(w) for w in t['words'])}]),")
            out.append('  },')
        out.append('];')
        out.append('')
        (OUT_DIR / f'topics-{level.lower()}.ts').write_text('\n'.join(out), encoding='utf-8')

    total_links = sum(len(t['words']) for t in topics)
    print(f'生成完成：{len(order)} 唯一词条，{len(topics)} Topic，{total_links} 条 TopicVocab 关联')
    print(f'各级别 Topic 数：{" ".join(f"{lv}:{len(ts)}" for lv, ts in by_level.items())}')


if __name__ == '__main__':
    main()
