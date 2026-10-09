/**
 * C2 课程大纲（数据源：《现代西班牙语topic.xlsx》，经 tools/curriculum/gen.py 生成）。
 */
import type { TopicSeed } from '../types';
import { pickVocab } from './entries';

export const C2: TopicSeed[] = [
  {
    level: 'C2',
    sortOrder: 1,
    title: 'Lenguaje literario y retórica',
    titleLocal: { 'zh-CN': '文学语言与修辞分析', en: 'Literary language and rhetoric' },
    grammarFocus: '倒装句法的语用功能；文学时态特殊指代；省略与复指的修辞结构；隐喻与转喻；反讽与悖论',
    errorTagKeys: ['WORD_CHOICE', 'REGISTER'],
    vocab: pickVocab(['hipérbole', 'metáfora', 'metonimia', 'sinécdoque', 'ironía', 'paradoja', 'oxímoron', 'alusión', 'elipsis', 'anáfora', 'catáfora', 'quiasmo', 'paralelismo', 'gradación', 'énfasis']),
  },
  {
    level: 'C2',
    sortOrder: 2,
    title: 'Escritura académica avanzada',
    titleLocal: { 'zh-CN': '学术写作与高阶规范', en: 'Advanced academic writing' },
    grammarFocus: '被动语态在学术语篇高频运用；名词化倾向的句法转换；长句平衡与对称结构；学术引用规范；体例格式控制',
    errorTagKeys: ['REGISTER', 'WORD_ORDER'],
    vocab: pickVocab(['investigación', 'metodología', 'análisis', 'síntesis', 'evaluación', 'hipótesis', 'variable', 'correlación', 'significancia', 'empírico', 'conceptual', 'teórico', 'práctico', 'normativo', 'descriptivo']),
  },
  {
    level: 'C2',
    sortOrder: 3,
    title: 'Mediación intercultural',
    titleLocal: { 'zh-CN': '跨文化交际与语用调解', en: 'Intercultural mediation' },
    grammarFocus: '语用失误的语法修正；礼貌策略极端形式；文化预设的语言化标记；跨文化调解技巧；文化相对主义表达',
    errorTagKeys: ['REGISTER', 'WORD_CHOICE'],
    vocab: pickVocab(['intercultural', 'multicultural', 'diversidad', 'identidad', 'estereotipo', 'prejuicio', 'asimilación', 'integración', 'marginalización', 'etnocentrismo', 'relativismo', 'universalismo', 'mediación cultural']),
  },
  {
    level: 'C2',
    sortOrder: 4,
    title: 'Discurso multimodal y digital',
    titleLocal: { 'zh-CN': '多模态与数字语篇能力', en: 'Multimodal and digital discourse' },
    grammarFocus: '数字媒介语篇句法变异；跨平台叙事衔接机制；多模态元语言；数字身份管理；超文本结构',
    errorTagKeys: ['WORD_CHOICE', 'SPELLING'],
    vocab: pickVocab(['digital', 'multimodal', 'hipertexto', 'interactivo', 'convergencia', 'transmedia', 'redes sociales', 'blog', 'wiki', 'foro', 'podcast', 'streaming', 'infografía', 'meme', 'tuit', 'hashtag']),
  },
  {
    level: 'C2',
    sortOrder: 5,
    title: 'Lenguaje de especialidad',
    titleLocal: { 'zh-CN': '专业领域语言精通', en: 'Specialist language' },
    grammarFocus: '专业术语形态构造规则；复杂定义句解析与重构；领域特定句法；专业缩略词与符号；跨领域术语迁移',
    errorTagKeys: ['WORD_CHOICE', 'REGISTER'],
    vocab: pickVocab(['jurídico', 'medicina', 'economía', 'tecnología', 'ingeniería', 'legislación', 'jurisprudencia', 'diagnóstico', 'patología', 'síntoma', 'tratamiento', 'inflación', 'deflación', 'PIB', 'oferta', 'demanda']),
  },
  {
    level: 'C2',
    sortOrder: 6,
    title: 'Variedades del español',
    titleLocal: { 'zh-CN': '语言变体与地域方言辨识', en: 'Varieties of Spanish' },
    grammarFocus: '西班牙本土变体；拉美各国变体；vos形式用法；地域词汇差异；语音变体特征',
    errorTagKeys: ['WORD_CHOICE', 'REGISTER'],
    vocab: pickVocab(['vosotros', 'ustedes', 'vos', 'che', 'piola', 'guay', 'chido', 'fregón', 'vale', 'dale', 'órale', 'hombre', 'tío', 'tipo', 'güey', 'pibe', 'chaval', 'majo']),
  },
  {
    level: 'C2',
    sortOrder: 7,
    title: 'Implicaturas y sobreentendidos',
    titleLocal: { 'zh-CN': '语用隐含与言外之意', en: 'Implicatures and presuppositions' },
    grammarFocus: 'Grice合作原则；会话含义理论；言语行为理论；语用预设；言外之意推导',
    errorTagKeys: ['WORD_CHOICE', 'REGISTER'],
    vocab: pickVocab(['implicatura', 'presuposición', 'acto de habla', 'fuerza ilocutiva', 'efecto perlocutivo', 'implícito', 'sobreentendido', 'insinuación', 'subtexto', 'lectura entre líneas']),
  },
  {
    level: 'C2',
    sortOrder: 8,
    title: 'Español clásico e histórico',
    titleLocal: { 'zh-CN': '历史语言变体与古典表达', en: 'Classical and historical Spanish' },
    grammarFocus: '古典西班牙语语法特征；历史语序变体；古语词汇残留；文学历史语言；语体演变',
    errorTagKeys: ['WORD_CHOICE', 'SPELLING'],
    vocab: pickVocab(['do', 'ha', 'he', 'fermoso', 'fazer', 'fablar', 'señor', 'merced', 'vuestra merced', 'vos', 'vosotros', 'haí', 'facedes', 'sois', 'habéis', 'fuistes']),
  },
];
