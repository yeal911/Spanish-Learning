/**
 * 跨 Topic 复用的高频词条（VocabEntry.word 全局唯一，多处引用必须定义一致）。
 * 高频不规则动词（ser / estar / ir / tener / hacer / poder / querer…）在此集中维护。
 */
import { irregularVerb, verb } from '../conjugations';
import type { VocabSeed } from '../types';

// -------------------- 高频不规则动词（§3.1 显式变位表） --------------------

export const SER: VocabSeed = {
  word: 'ser',
  wordType: 'VERB',
  translationZh: '是（本质、身份、属性）',
  translationEn: 'to be (essence/identity)',
  conjugations: irregularVerb('ser', {
    PRESENTE: ['soy', 'eres', 'es', 'somos', 'sois', 'son'],
    PRETERITO: ['fui', 'fuiste', 'fue', 'fuimos', 'fuisteis', 'fueron'],
    IMPERFECTO: ['era', 'eras', 'era', 'éramos', 'erais', 'eran'],
    FUTURO: ['seré', 'serás', 'será', 'seremos', 'seréis', 'serán'],
    CONDICIONAL: ['sería', 'serías', 'sería', 'seríamos', 'seríais', 'serían'],
  }),
  exampleSentence: 'La paella es típica de Valencia.',
};

export const ESTAR: VocabSeed = {
  word: 'estar',
  wordType: 'VERB',
  translationZh: '在；处于（状态、位置）',
  translationEn: 'to be (state/location)',
  conjugations: irregularVerb('estar', {
    PRESENTE: ['estoy', 'estás', 'está', 'estamos', 'estáis', 'están'],
    PRETERITO: ['estuve', 'estuviste', 'estuvo', 'estuvimos', 'estuvisteis', 'estuvieron'],
    IMPERFECTO: ['estaba', 'estabas', 'estaba', 'estábamos', 'estabais', 'estaban'],
    FUTURO: ['estaré', 'estarás', 'estará', 'estaremos', 'estaréis', 'estarán'],
    CONDICIONAL: ['estaría', 'estarías', 'estaría', 'estaríamos', 'estaríais', 'estarían'],
  }),
  exampleSentence: 'El restaurante está en el centro.',
};

export const IR: VocabSeed = {
  word: 'ir',
  wordType: 'VERB',
  translationZh: '去',
  translationEn: 'to go',
  conjugations: irregularVerb('ir', {
    PRESENTE: ['voy', 'vas', 'va', 'vamos', 'vais', 'van'],
    PRETERITO: ['fui', 'fuiste', 'fue', 'fuimos', 'fuisteis', 'fueron'],
    IMPERFECTO: ['iba', 'ibas', 'iba', 'íbamos', 'ibais', 'iban'],
    FUTURO: ['iré', 'irás', 'irá', 'iremos', 'iréis', 'irán'],
    CONDICIONAL: ['iría', 'irías', 'iría', 'iríamos', 'iríais', 'irían'],
  }),
  exampleSentence: 'Voy al museo en metro.',
};

export const TENER: VocabSeed = {
  word: 'tener',
  wordType: 'VERB',
  translationZh: '有；拥有',
  translationEn: 'to have',
  conjugations: irregularVerb('tener', {
    PRESENTE: ['tengo', 'tienes', 'tiene', 'tenemos', 'tenéis', 'tienen'],
    PRETERITO: ['tuve', 'tuviste', 'tuvo', 'tuvimos', 'tuvisteis', 'tuvieron'],
    IMPERFECTO: ['tenía', 'tenías', 'tenía', 'teníamos', 'teníais', 'tenían'],
    FUTURO: ['tendré', 'tendrás', 'tendrá', 'tendremos', 'tendréis', 'tendrán'],
    CONDICIONAL: ['tendría', 'tendrías', 'tendría', 'tendríamos', 'tendríais', 'tendrían'],
  }),
  exampleSentence: 'Tengo dos hermanos.',
};

export const HACER: VocabSeed = {
  word: 'hacer',
  wordType: 'VERB',
  translationZh: '做；干（天气现象 hace calor 等）',
  translationEn: 'to do; to make (weather: hace calor)',
  conjugations: irregularVerb('hacer', {
    PRESENTE: ['hago', 'haces', 'hace', 'hacemos', 'hacéis', 'hacen'],
    PRETERITO: ['hice', 'hiciste', 'hizo', 'hicimos', 'hicisteis', 'hicieron'],
    IMPERFECTO: ['hacía', 'hacías', 'hacía', 'hacíamos', 'hacíais', 'hacían'],
    FUTURO: ['haré', 'harás', 'hará', 'haremos', 'haréis', 'harán'],
    CONDICIONAL: ['haría', 'harías', 'haría', 'haríamos', 'haríais', 'harían'],
  }),
  exampleSentence: 'En verano hace mucho calor.',
};

export const PODER: VocabSeed = {
  word: 'poder',
  wordType: 'VERB',
  translationZh: '能；可以',
  translationEn: 'can; to be able to',
  conjugations: irregularVerb('poder', {
    PRESENTE: ['puedo', 'puedes', 'puede', 'podemos', 'podéis', 'pueden'],
    PRETERITO: ['pude', 'pudiste', 'pudo', 'pudimos', 'pudisteis', 'pudieron'],
    IMPERFECTO: ['podía', 'podías', 'podía', 'podíamos', 'podíais', 'podían'],
    FUTURO: ['podré', 'podrás', 'podrá', 'podremos', 'podréis', 'podrán'],
    CONDICIONAL: ['podría', 'podrías', 'podría', 'podríamos', 'podríais', 'podrían'],
  }),
  exampleSentence: '¿Puedo pagar con tarjeta?',
};

export const QUERER: VocabSeed = {
  word: 'querer',
  wordType: 'VERB',
  translationZh: '想要；爱',
  translationEn: 'to want; to love',
  conjugations: irregularVerb('querer', {
    PRESENTE: ['quiero', 'quieres', 'quiere', 'queremos', 'queréis', 'quieren'],
    PRETERITO: ['quise', 'quisiste', 'quiso', 'quisimos', 'quisisteis', 'quisieron'],
    IMPERFECTO: ['quería', 'querías', 'quería', 'queríamos', 'queríais', 'querían'],
    FUTURO: ['querré', 'querrás', 'querrá', 'querremos', 'querréis', 'querrán'],
    CONDICIONAL: ['querría', 'querrías', 'querría', 'querríamos', 'querríais', 'querrían'],
  }),
  exampleSentence: 'Quiero probarme esta camisa.',
};

export const DECIR: VocabSeed = {
  word: 'decir',
  wordType: 'VERB',
  translationZh: '说；告诉',
  translationEn: 'to say; to tell',
  conjugations: irregularVerb('decir', {
    PRESENTE: ['digo', 'dices', 'dice', 'decimos', 'decís', 'dicen'],
    PRETERITO: ['dije', 'dijiste', 'dijo', 'dijimos', 'dijisteis', 'dijeron'],
    IMPERFECTO: ['decía', 'decías', 'decía', 'decíamos', 'decíais', 'decían'],
    FUTURO: ['diré', 'dirás', 'dirá', 'diremos', 'diréis', 'dirán'],
    CONDICIONAL: ['diría', 'dirías', 'diría', 'diríamos', 'diríais', 'dirían'],
  }),
  exampleSentence: 'No me digas eso.',
};

export const SABER: VocabSeed = {
  word: 'saber',
  wordType: 'VERB',
  translationZh: '知道；会',
  translationEn: 'to know; to know how to',
  conjugations: irregularVerb('saber', {
    PRESENTE: ['sé', 'sabes', 'sabe', 'sabemos', 'sabéis', 'saben'],
    PRETERITO: ['supe', 'supiste', 'supo', 'supimos', 'supisteis', 'supieron'],
    IMPERFECTO: ['sabía', 'sabías', 'sabía', 'sabíamos', 'sabíais', 'sabían'],
    FUTURO: ['sabré', 'sabrás', 'sabrá', 'sabremos', 'sabréis', 'sabrán'],
    CONDICIONAL: ['sabría', 'sabrías', 'sabría', 'sabríamos', 'sabríais', 'sabrían'],
  }),
  exampleSentence: 'Si hubiera sabido la verdad, no habría venido.',
};

export const MAYOR: VocabSeed = {
  word: 'mayor',
  wordType: 'ADJ',
  translationZh: '更大的；年长的',
  translationEn: 'bigger; older',
  exampleSentence: 'Mi hermana mayor estudia en Madrid.',
};

// -------------------- 跨 Topic 复用的规则动词 --------------------

export const VIAJAR: VocabSeed = {
  word: 'viajar',
  wordType: 'VERB',
  translationZh: '旅行',
  translationEn: 'to travel',
  conjugations: verb('viajar'),
  exampleSentence: 'He viajado a tres países.',
};

export const TOMAR: VocabSeed = {
  word: 'tomar',
  wordType: 'VERB',
  translationZh: '拿；服用（药）；乘坐',
  translationEn: 'to take (medicine, transport)',
  conjugations: verb('tomar'),
  exampleSentence: 'Toma estas pastillas tres veces al día.',
};

export const LLEGAR: VocabSeed = {
  word: 'llegar',
  wordType: 'VERB',
  translationZh: '到达',
  translationEn: 'to arrive',
  conjugations: verb('llegar'),
  exampleSentence: 'Cuando llegué, el tren ya había salido.',
};

export const PERDER: VocabSeed = {
  word: 'perder',
  wordType: 'VERB',
  translationZh: '错过；丢失',
  translationEn: 'to miss (a train); to lose',
  conjugations: verb('perder', { stemChange: 'e→ie' }),
  exampleSentence: 'Perdimos el tren de las ocho.',
};

// -------------------- 跨 Topic 复用的名词 / 短语 --------------------

export const LA_CASA: VocabSeed = {
  word: 'la casa',
  wordType: 'NOUN',
  translationZh: '房子；家',
  translationEn: 'house; home',
  gender: 'F',
  exampleSentence: 'Me gustaría tener una casa con jardín.',
};

export const EL_DINERO: VocabSeed = {
  word: 'el dinero',
  wordType: 'NOUN',
  translationZh: '钱',
  translationEn: 'money',
  gender: 'M',
  exampleSentence: 'Si tuviera dinero, compraría un piso.',
};

export const LA_ESTACION: VocabSeed = {
  word: 'la estación',
  wordType: 'NOUN',
  translationZh: '车站；季节',
  translationEn: 'station; season',
  gender: 'F',
  exampleSentence: 'Esperé una hora en la estación.',
};

export const EL_BILLETE: VocabSeed = {
  word: 'el billete',
  wordType: 'NOUN',
  translationZh: '票；钞票',
  translationEn: 'ticket; banknote',
  gender: 'M',
  exampleSentence: 'Compré dos billetes de ida y vuelta.',
};

export const EL_TREN: VocabSeed = {
  word: 'el tren',
  wordType: 'NOUN',
  translationZh: '火车',
  translationEn: 'train',
  gender: 'M',
  exampleSentence: 'El tren llegó con retraso.',
};

export const EL_RETRASO: VocabSeed = {
  word: 'el retraso',
  wordType: 'NOUN',
  translationZh: '延误；迟到',
  translationEn: 'delay',
  gender: 'M',
  exampleSentence: 'El retraso había causado muchos problemas.',
};

export const EL_DESEO: VocabSeed = {
  word: 'el deseo',
  wordType: 'NOUN',
  translationZh: '愿望',
  translationEn: 'wish, desire',
  gender: 'M',
  exampleSentence: 'Su mayor deseo es ver el mar.',
};

export const OJALA: VocabSeed = {
  word: 'ojalá',
  wordType: 'PHRASE',
  translationZh: '但愿；希望',
  translationEn: 'hopefully; I wish (followed by subjunctive)',
  exampleSentence: 'Ojalá haga buen tiempo mañana.',
};

export const EL_MUSEO: VocabSeed = {
  word: 'el museo',
  wordType: 'NOUN',
  translationZh: '博物馆',
  translationEn: 'museum',
  gender: 'M',
  exampleSentence: 'El cuadro desapareció del museo.',
};

export const EL_EMPLEO: VocabSeed = {
  word: 'el empleo',
  wordType: 'NOUN',
  translationZh: '职业；就业；工作',
  translationEn: 'job; employment',
  gender: 'M',
  exampleSentence: 'Busca un empleo bien pagado.',
};

export const APROVECHAR: VocabSeed = {
  word: 'aprovechar',
  wordType: 'VERB',
  translationZh: '充分利用',
  translationEn: 'to make the most of; to take advantage of',
  conjugations: verb('aprovechar'),
  exampleSentence: 'No aproveché la oportunidad que tuve.',
};

export const EL_ARGUMENTO: VocabSeed = {
  word: 'el argumento',
  wordType: 'NOUN',
  translationZh: '论据；情节',
  translationEn: 'argument; plot',
  gender: 'M',
  exampleSentence: 'Rebatiré sus argumentos con datos.',
};

export const LA_ENTREVISTA: VocabSeed = {
  word: 'la entrevista',
  wordType: 'NOUN',
  translationZh: '面试；采访',
  translationEn: 'interview',
  gender: 'F',
  exampleSentence: 'La entrevista se publicó el domingo.',
};

export const EL_ENSAYO: VocabSeed = {
  word: 'el ensayo',
  wordType: 'NOUN',
  translationZh: '文章；随笔',
  translationEn: 'essay',
  gender: 'M',
  exampleSentence: 'El ensayo se publicó en la revista.',
};
