# -*- coding: utf-8 -*-
"""词条构造辅助与共享不规则动词变位表（POLA-54）。

数据源：repo 根目录《现代西班牙语topic.xlsx》。
本目录脚本生成 backend/src/curriculum/data/ 下的 TS 数据文件，请勿手改生成物。

词条构造器：
  P(zh, en)            PHRASE（短语/功能词/语法形式等）
  A(zh, en)            ADJ（形容词）
  N(art, g, zh, en)    NOUN（art: el/la/los/las，g: M/F；词条形式 = art + 原词）
  V(zh, en, ...)       VERB（stem= 词干音变；irr= 显式变位表；refl= 反身标记）
"""

# 变位表时态顺序（§3.1）：PRESENTE / PRETERITO / IMPERFECTO / FUTURO / CONDICIONAL
# 每时态 6 人称：yo / tú / él / nosotros / vosotros / ellos


def P(zh, en):
    return dict(t='PHRASE', zh=zh, en=en)


def A(zh, en):
    return dict(t='ADJ', zh=zh, en=en)


def N(art, g, zh, en):
    return dict(t='NOUN', art=art, g=g, zh=zh, en=en)


def V(zh, en, stem=None, irr=None, refl=False):
    return dict(t='VERB', zh=zh, en=en, stem=stem, irr=irr, refl=refl)


# -------------------- 不规则动词显式变位表 --------------------
# 高频九动词沿用原 common.ts 审校表；其余为本次按词典补全。

IRR = {
    'ser': {
        'PRESENTE': ['soy', 'eres', 'es', 'somos', 'sois', 'son'],
        'PRETERITO': ['fui', 'fuiste', 'fue', 'fuimos', 'fuisteis', 'fueron'],
        'IMPERFECTO': ['era', 'eras', 'era', 'éramos', 'erais', 'eran'],
        'FUTURO': ['seré', 'serás', 'será', 'seremos', 'seréis', 'serán'],
        'CONDICIONAL': ['sería', 'serías', 'sería', 'seríamos', 'seríais', 'serían'],
    },
    'estar': {
        'PRESENTE': ['estoy', 'estás', 'está', 'estamos', 'estáis', 'están'],
        'PRETERITO': ['estuve', 'estuviste', 'estuvo', 'estuvimos', 'estuvisteis', 'estuvieron'],
        'IMPERFECTO': ['estaba', 'estabas', 'estaba', 'estábamos', 'estabais', 'estaban'],
        'FUTURO': ['estaré', 'estarás', 'estará', 'estaremos', 'estaréis', 'estarán'],
        'CONDICIONAL': ['estaría', 'estarías', 'estaría', 'estaríamos', 'estaríais', 'estarían'],
    },
    'ir': {
        'PRESENTE': ['voy', 'vas', 'va', 'vamos', 'vais', 'van'],
        'PRETERITO': ['fui', 'fuiste', 'fue', 'fuimos', 'fuisteis', 'fueron'],
        'IMPERFECTO': ['iba', 'ibas', 'iba', 'íbamos', 'ibais', 'iban'],
        'FUTURO': ['iré', 'irás', 'irá', 'iremos', 'iréis', 'irán'],
        'CONDICIONAL': ['iría', 'irías', 'iría', 'iríamos', 'iríais', 'irían'],
    },
    'irse': {
        'PRESENTE': ['me voy', 'te vas', 'se va', 'nos vamos', 'os vais', 'se van'],
        'PRETERITO': ['me fui', 'te fuiste', 'se fue', 'nos fuimos', 'os fuisteis', 'se fueron'],
        'IMPERFECTO': ['me iba', 'te ibas', 'se iba', 'nos íbamos', 'os ibais', 'se iban'],
        'FUTURO': ['me iré', 'te irás', 'se irá', 'nos iremos', 'os iréis', 'se irán'],
        'CONDICIONAL': ['me iría', 'te irías', 'se iría', 'nos iríamos', 'os iríais', 'se irían'],
    },
    'tener': {
        'PRESENTE': ['tengo', 'tienes', 'tiene', 'tenemos', 'tenéis', 'tienen'],
        'PRETERITO': ['tuve', 'tuviste', 'tuvo', 'tuvimos', 'tuvisteis', 'tuvieron'],
        'IMPERFECTO': ['tenía', 'tenías', 'tenía', 'teníamos', 'teníais', 'tenían'],
        'FUTURO': ['tendré', 'tendrás', 'tendrá', 'tendremos', 'tendréis', 'tendrán'],
        'CONDICIONAL': ['tendría', 'tendrías', 'tendría', 'tendríamos', 'tendríais', 'tendrían'],
    },
    'hacer': {
        'PRESENTE': ['hago', 'haces', 'hace', 'hacemos', 'hacéis', 'hacen'],
        'PRETERITO': ['hice', 'hiciste', 'hizo', 'hicimos', 'hicisteis', 'hicieron'],
        'IMPERFECTO': ['hacía', 'hacías', 'hacía', 'hacíamos', 'hacíais', 'hacían'],
        'FUTURO': ['haré', 'harás', 'hará', 'haremos', 'haréis', 'harán'],
        'CONDICIONAL': ['haría', 'harías', 'haría', 'haríamos', 'haríais', 'harían'],
    },
    'poder': {
        'PRESENTE': ['puedo', 'puedes', 'puede', 'podemos', 'podéis', 'pueden'],
        'PRETERITO': ['pude', 'pudiste', 'pudo', 'pudimos', 'pudisteis', 'pudieron'],
        'IMPERFECTO': ['podía', 'podías', 'podía', 'podíamos', 'podíais', 'podían'],
        'FUTURO': ['podré', 'podrás', 'podrá', 'podremos', 'podréis', 'podrán'],
        'CONDICIONAL': ['podría', 'podrías', 'podría', 'podríamos', 'podríais', 'podrían'],
    },
    'querer': {
        'PRESENTE': ['quiero', 'quieres', 'quiere', 'queremos', 'queréis', 'quieren'],
        'PRETERITO': ['quise', 'quisiste', 'quiso', 'quisimos', 'quisisteis', 'quisieron'],
        'IMPERFECTO': ['quería', 'querías', 'quería', 'queríamos', 'queríais', 'querían'],
        'FUTURO': ['querré', 'querrás', 'querrá', 'querremos', 'querréis', 'querrán'],
        'CONDICIONAL': ['querría', 'querrías', 'querría', 'querríamos', 'querríais', 'querrían'],
    },
    'decir': {
        'PRESENTE': ['digo', 'dices', 'dice', 'decimos', 'decís', 'dicen'],
        'PRETERITO': ['dije', 'dijiste', 'dijo', 'dijimos', 'dijisteis', 'dijeron'],
        'IMPERFECTO': ['decía', 'decías', 'decía', 'decíamos', 'decíais', 'decían'],
        'FUTURO': ['diré', 'dirás', 'dirá', 'diremos', 'diréis', 'dirán'],
        'CONDICIONAL': ['diría', 'dirías', 'diría', 'diríamos', 'diríais', 'dirían'],
    },
    'saber': {
        'PRESENTE': ['sé', 'sabes', 'sabe', 'sabemos', 'sabéis', 'saben'],
        'PRETERITO': ['supe', 'supiste', 'supo', 'supimos', 'supisteis', 'supieron'],
        'IMPERFECTO': ['sabía', 'sabías', 'sabía', 'sabíamos', 'sabíais', 'sabían'],
        'FUTURO': ['sabré', 'sabrás', 'sabrá', 'sabremos', 'sabréis', 'sabrán'],
        'CONDICIONAL': ['sabría', 'sabrías', 'sabría', 'sabríamos', 'sabríais', 'sabrían'],
    },
    'venir': {
        'PRESENTE': ['vengo', 'vienes', 'viene', 'venimos', 'venís', 'vienen'],
        'PRETERITO': ['vine', 'viniste', 'vino', 'vinimos', 'vinisteis', 'vinieron'],
        'IMPERFECTO': ['venía', 'venías', 'venía', 'veníamos', 'veníais', 'venían'],
        'FUTURO': ['vendré', 'vendrás', 'vendrá', 'vendremos', 'vendréis', 'vendrán'],
        'CONDICIONAL': ['vendría', 'vendrías', 'vendría', 'vendríamos', 'vendríais', 'vendrían'],
    },
    'ver': {
        'PRESENTE': ['veo', 'ves', 've', 'vemos', 'veis', 'ven'],
        'PRETERITO': ['vi', 'viste', 'vio', 'vimos', 'visteis', 'vieron'],
        'IMPERFECTO': ['veía', 'veías', 'veía', 'veíamos', 'veíais', 'veían'],
        'FUTURO': ['veré', 'verás', 'verá', 'veremos', 'veréis', 'verán'],
        'CONDICIONAL': ['vería', 'verías', 'vería', 'veríamos', 'veríais', 'verían'],
    },
    'dar': {
        'PRESENTE': ['doy', 'das', 'da', 'damos', 'dais', 'dan'],
        'PRETERITO': ['di', 'diste', 'dio', 'dimos', 'disteis', 'dieron'],
        'IMPERFECTO': ['daba', 'dabas', 'daba', 'dábamos', 'dabais', 'daban'],
        'FUTURO': ['daré', 'darás', 'dará', 'daremos', 'daréis', 'darán'],
        'CONDICIONAL': ['daría', 'darías', 'daría', 'daríamos', 'daríais', 'darían'],
    },
    'poner': {
        'PRESENTE': ['pongo', 'pones', 'pone', 'ponemos', 'ponéis', 'ponen'],
        'PRETERITO': ['puse', 'pusiste', 'puso', 'pusimos', 'pusisteis', 'pusieron'],
        'IMPERFECTO': ['ponía', 'ponías', 'ponía', 'poníamos', 'poníais', 'ponían'],
        'FUTURO': ['pondré', 'pondrás', 'pondrá', 'pondremos', 'pondréis', 'pondrán'],
        'CONDICIONAL': ['pondría', 'pondrías', 'pondría', 'pondríamos', 'pondríais', 'pondrían'],
    },
    'ponerse': {
        'PRESENTE': ['me pongo', 'te pones', 'se pone', 'nos ponemos', 'os ponéis', 'se ponen'],
        'PRETERITO': ['me puse', 'te pusiste', 'se puso', 'nos pusimos', 'os pusisteis', 'se pusieron'],
        'IMPERFECTO': ['me ponía', 'te ponías', 'se ponía', 'nos poníamos', 'os poníais', 'se ponían'],
        'FUTURO': ['me pondré', 'te pondrás', 'se pondrá', 'nos pondremos', 'os pondréis', 'se pondrán'],
        'CONDICIONAL': ['me pondría', 'te pondrías', 'se pondría', 'nos pondríamos', 'os pondríais', 'se pondrían'],
    },
    'salir': {
        'PRESENTE': ['salgo', 'sales', 'sale', 'salimos', 'salís', 'salen'],
        'PRETERITO': ['salí', 'saliste', 'salió', 'salimos', 'salisteis', 'salieron'],
        'IMPERFECTO': ['salía', 'salías', 'salía', 'salíamos', 'salíais', 'salían'],
        'FUTURO': ['saldré', 'saldrás', 'saldrá', 'saldremos', 'saldréis', 'saldrán'],
        'CONDICIONAL': ['saldría', 'saldrías', 'saldría', 'saldríamos', 'saldríais', 'saldrían'],
    },
    'leer': {
        'PRESENTE': ['leo', 'lees', 'lee', 'leemos', 'leéis', 'leen'],
        'PRETERITO': ['leí', 'leíste', 'leyó', 'leímos', 'leísteis', 'leyeron'],
        'IMPERFECTO': ['leía', 'leías', 'leía', 'leíamos', 'leíais', 'leían'],
        'FUTURO': ['leeré', 'leerás', 'leerá', 'leeremos', 'leeréis', 'leerán'],
        'CONDICIONAL': ['leería', 'leerías', 'leería', 'leeríamos', 'leeríais', 'leerían'],
    },
    'contribuir': {
        'PRESENTE': ['contribuyo', 'contribuyes', 'contribuye', 'contribuimos', 'contribuís', 'contribuyen'],
        'PRETERITO': ['contribuí', 'contribuiste', 'contribuyó', 'contribuimos', 'contribuisteis', 'contribuyeron'],
        'IMPERFECTO': ['contribuía', 'contribuías', 'contribuía', 'contribuíamos', 'contribuíais', 'contribuían'],
        'FUTURO': ['contribuiré', 'contribuirás', 'contribuirá', 'contribuiremos', 'contribuiréis', 'contribuirán'],
        'CONDICIONAL': ['contribuiría', 'contribuirías', 'contribuiría', 'contribuiríamos', 'contribuiríais', 'contribuirían'],
    },
    'traducir': {
        'PRESENTE': ['traduzco', 'traduces', 'traduce', 'traducimos', 'traducís', 'traducen'],
        'PRETERITO': ['traduje', 'tradujiste', 'tradujo', 'tradujimos', 'tradujisteis', 'tradujeron'],
        'IMPERFECTO': ['traducía', 'traducías', 'traducía', 'traducíamos', 'traducíais', 'traducían'],
        'FUTURO': ['traduciré', 'traducirás', 'traducirá', 'traduciremos', 'traduciréis', 'traducirán'],
        'CONDICIONAL': ['traduciría', 'traducirías', 'traduciría', 'traduciríamos', 'traduciríais', 'traducirían'],
    },
    'deducir': {
        'PRESENTE': ['deduzco', 'deduces', 'deduce', 'deducimos', 'deducís', 'deducen'],
        'PRETERITO': ['deduje', 'dedujiste', 'dedujo', 'dedujimos', 'dedujisteis', 'dedujeron'],
        'IMPERFECTO': ['deducía', 'deducías', 'deducía', 'deducíamos', 'deducíais', 'deducían'],
        'FUTURO': ['deduciré', 'deducirás', 'deducirá', 'deduciremos', 'deduciréis', 'deducirán'],
        'CONDICIONAL': ['deduciría', 'deducirías', 'deduciría', 'deduciríamos', 'deduciríais', 'deducirían'],
    },
    'extraer': {
        'PRESENTE': ['extraigo', 'extraes', 'extrae', 'extraemos', 'extraéis', 'extraen'],
        'PRETERITO': ['extraje', 'extrajiste', 'extrajo', 'extrajimos', 'extrajisteis', 'extrajeron'],
        'IMPERFECTO': ['extraía', 'extraías', 'extraía', 'extraíamos', 'extraíais', 'extraían'],
        'FUTURO': ['extraeré', 'extraerás', 'extraerá', 'extraeremos', 'extraeréis', 'extraerán'],
        'CONDICIONAL': ['extraería', 'extraerías', 'extraería', 'extraeríamos', 'extraeríais', 'extraerían'],
    },
    'presuponer': {
        'PRESENTE': ['presupongo', 'presupones', 'presupone', 'presuponemos', 'presuponéis', 'presuponen'],
        'PRETERITO': ['presupuse', 'presupusiste', 'presupuso', 'presupusimos', 'presupusisteis', 'presupusieron'],
        'IMPERFECTO': ['presuponía', 'presuponías', 'presuponía', 'presuponíamos', 'presuponíais', 'presuponían'],
        'FUTURO': ['presupondré', 'presupondrás', 'presupondrá', 'presupondremos', 'presupondréis', 'presupondrán'],
        'CONDICIONAL': ['presupondría', 'presupondrías', 'presupondría', 'presupondríamos', 'presupondríais', 'presupondrían'],
    },
    'subyacer': {
        'PRESENTE': ['subyazco', 'subyaces', 'subyace', 'subyacemos', 'subyacéis', 'subyacen'],
        'PRETERITO': ['subyací', 'subyaciste', 'subyació', 'subyacimos', 'subyacisteis', 'subyacieron'],
        'IMPERFECTO': ['subyacía', 'subyacías', 'subyacía', 'subyacíamos', 'subyacíais', 'subyacían'],
        'FUTURO': ['subyaceré', 'subyacerás', 'subyacerá', 'subyaceremos', 'subyaceréis', 'subyacerán'],
        'CONDICIONAL': ['subyacería', 'subyacerías', 'subyacería', 'subyaceríamos', 'subyaceríais', 'subyacerían'],
    },
}
