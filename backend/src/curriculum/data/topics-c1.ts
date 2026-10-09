/**
 * C1 课程大纲（数据源：《现代西班牙语topic.xlsx》，经 tools/curriculum/gen.py 生成）。
 */
import type { TopicSeed } from '../types';
import { pickVocab } from './entries';

export const C1: TopicSeed[] = [
  {
    level: 'C1',
    sortOrder: 1,
    title: 'Subordinadas complejas y subjuntivo',
    titleLocal: { 'zh-CN': '复杂从句与虚拟式深化', en: 'Complex clauses and subjunctive' },
    grammarFocus: '虚拟式过去未完成时在让步从句；关系从句中虚拟式与陈述式语义对立；条件式与虚拟式复合句结构；让步从句aunque+虚拟式；条件从句si+虚拟式复合',
    errorTagKeys: ['VERB_CONJ', 'TENSE'],
    vocab: pickVocab(['aunque sea', 'aunque fuera', 'aunque hubiera sido', 'como si', 'sin que', 'a menos que', 'con tal de que', 'por más que', 'por mucho que', 'siempre que', 'siempre y cuando']),
  },
  {
    level: 'C1',
    sortOrder: 2,
    title: 'Registro formal e informal',
    titleLocal: { 'zh-CN': '书面语与口语体差异', en: 'Formal and informal register' },
    grammarFocus: '无动词句结构；独立分词结构；语篇衔接成分正式与非正式替换；语域切换；书面语标记词',
    errorTagKeys: ['REGISTER', 'WORD_CHOICE'],
    vocab: pickVocab(['asimismo', 'por consiguiente', 'no obstante', 'así pues', 'o sea', 'este', 'o sea que', 'la verdad', 'venga ya', 'en fin', 'total', 'vamos', 'bueno', 'pues', 'mira', 'oye', '¿sabes?', '¿entiendes?']),
  },
  {
    level: 'C1',
    sortOrder: 3,
    title: 'Metáforas culturales e idiotismos',
    titleLocal: { 'zh-CN': '文化隐喻与习语运用', en: 'Cultural metaphors and idioms' },
    grammarFocus: '习语中的固定句法结构；隐喻的语法构造；文化典故引用；习语变体与地域差异',
    errorTagKeys: ['WORD_CHOICE', 'REGISTER'],
    vocab: pickVocab(['a ojos vistas', 'a pie juntillas', 'de la mano', 'echar una mano', 'dar la cara', 'tomar el pelo', 'hacer la vista gorda', 'estar en las nubes', 'no tener ni pies ni cabeza', 'costar un ojo de la cara']),
  },
  {
    level: 'C1',
    sortOrder: 4,
    title: 'Comprensión e inferencia avanzadas',
    titleLocal: { 'zh-CN': '高级语篇理解与推理', en: 'Advanced comprehension and inference' },
    grammarFocus: '指代消解的语法线索；语篇连贯的时态序列控制；隐含信息推导；语篇基调识别；作者意图推断',
    errorTagKeys: ['WORD_CHOICE', 'TENSE'],
    vocab: pickVocab(['implícito', 'explícito', 'inferir', 'deducir', 'presuponer', 'insinuar', 'subyacer', 'tono', 'registro', 'estilo', 'ironía', 'sarcasmo', 'ambigüedad', 'doble sentido']),
  },
  {
    level: 'C1',
    sortOrder: 5,
    title: 'Mediación y síntesis de información',
    titleLocal: { 'zh-CN': '中介与信息整合', en: 'Mediation and information synthesis' },
    grammarFocus: '间接引语时态退让规则深化；信息压缩的句法重构；跨语言信息整合；摘要结构；翻译策略',
    errorTagKeys: ['WORD_CHOICE', 'REGISTER'],
    vocab: pickVocab(['resumir', 'sintetizar', 'parafrasear', 'traducir', 'interpretar', 'mediar', 'transmitir', 'reformular', 'condensar', 'extraer', 'seleccionar', 'jerarquizar', 'priorizar']),
  },
  {
    level: 'C1',
    sortOrder: 6,
    title: 'Pragmática y cortesía avanzadas',
    titleLocal: { 'zh-CN': '高级语用与礼貌策略', en: 'Advanced pragmatics and politeness' },
    grammarFocus: '礼貌策略的语法实现；语用失误修正；间接请求表达；委婉拒绝策略；面子保全理论',
    errorTagKeys: ['REGISTER', 'WORD_CHOICE'],
    vocab: pickVocab(['¿te importaría...?', '¿sería posible...?', '¿podría...?', 'me temo que', 'lamento informarle', 'si no le molesta', 'si fuera tan amable', 'con su permiso', 'si no es mucha molestia']),
  },
  {
    level: 'C1',
    sortOrder: 7,
    title: 'Análisis del discurso académico',
    titleLocal: { 'zh-CN': '学术语篇分析能力', en: 'Academic discourse analysis' },
    grammarFocus: '学术语篇结构分析；论证链识别；论据类型辨析；学术词汇理解；逻辑谬误识别',
    errorTagKeys: ['WORD_CHOICE', 'WORD_ORDER'],
    vocab: pickVocab(['hipótesis', 'metodología', 'variable', 'correlación', 'causalidad', 'empírico', 'teórico', 'cualitativo', 'cuantitativo', 'premisa', 'conclusión', 'corolario', 'axioma', 'teorema', 'postulado']),
  },
  {
    level: 'C1',
    sortOrder: 8,
    title: 'Cohesión y coherencia evaluadas',
    titleLocal: { 'zh-CN': '语篇连贯与cohesion评价', en: 'Cohesion and coherence assessed' },
    grammarFocus: '语篇连贯策略；衔接手段综合运用；词汇广度与精确性；修正能力；任务完成度',
    errorTagKeys: ['WORD_ORDER', 'WORD_CHOICE'],
    vocab: pickVocab(['cohesión', 'coherencia', 'adecuación', 'precisión', 'fluidez', 'interacción', 'mediación', 'alcance', 'corrección', 'competencia discursiva', 'competencia pragmática']),
  },
];
