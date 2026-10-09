import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { irregularVerb, verb } from './conjugations';

describe('verb() 规则动词', () => {
  it('hablar: 五时态 × 六人称', () => {
    const t = verb('hablar');
    assert.equal(t.irregular, false);
    assert.equal(t.stemChange, null);
    assert.equal(t.reflexive, false);
    assert.deepEqual(t.tenses.PRESENTE, {
      yo: 'hablo', tú: 'hablas', él: 'habla', nosotros: 'hablamos', vosotros: 'habláis', ellos: 'hablan',
    });
    assert.deepEqual(t.tenses.PRETERITO, {
      yo: 'hablé', tú: 'hablaste', él: 'habló', nosotros: 'hablamos', vosotros: 'hablasteis', ellos: 'hablaron',
    });
    assert.deepEqual(t.tenses.IMPERFECTO, {
      yo: 'hablaba', tú: 'hablabas', él: 'hablaba', nosotros: 'hablábamos', vosotros: 'hablabais', ellos: 'hablaban',
    });
    assert.deepEqual(t.tenses.FUTURO, {
      yo: 'hablaré', tú: 'hablarás', él: 'hablará', nosotros: 'hablaremos', vosotros: 'hablaréis', ellos: 'hablarán',
    });
    assert.deepEqual(t.tenses.CONDICIONAL, {
      yo: 'hablaría', tú: 'hablarías', él: 'hablaría', nosotros: 'hablaríamos', vosotros: 'hablaríais', ellos: 'hablarían',
    });
  });

  it('comer / vivir: -er 与 -ir 变位', () => {
    assert.deepEqual(verb('comer').tenses.PRESENTE, {
      yo: 'como', tú: 'comes', él: 'come', nosotros: 'comemos', vosotros: 'coméis', ellos: 'comen',
    });
    assert.deepEqual(verb('vivir').tenses.PRETERITO, {
      yo: 'viví', tú: 'viviste', él: 'vivió', nosotros: 'vivimos', vosotros: 'vivisteis', ellos: 'vivieron',
    });
  });
});

describe('verb() 元音变化动词', () => {
  it('pensar (e→ie): nosotros/vosotros 不变', () => {
    const t = verb('pensar', { stemChange: 'e→ie' });
    assert.deepEqual(t.tenses.PRESENTE, {
      yo: 'pienso', tú: 'piensas', él: 'piensa', nosotros: 'pensamos', vosotros: 'pensáis', ellos: 'piensan',
    });
    // -ar 动词简单过去时不变元音
    assert.equal(t.tenses.PRETERITO.yo, 'pensé');
    assert.equal(t.tenses.PRETERITO.ellos, 'pensaron');
  });

  it('pedir (e→i): 简单过去时第三人称 e→i', () => {
    const t = verb('pedir', { stemChange: 'e→i' });
    assert.equal(t.tenses.PRESENTE.yo, 'pido');
    assert.equal(t.tenses.PRETERITO.él, 'pidió');
    assert.equal(t.tenses.PRETERITO.ellos, 'pidieron');
    assert.equal(t.tenses.PRETERITO.yo, 'pedí');
  });

  it('doler (o→ue): -er 动词简单过去时不变元音', () => {
    const t = verb('doler', { stemChange: 'o→ue' });
    assert.equal(t.tenses.PRESENTE.él, 'duele');
    assert.equal(t.tenses.PRETERITO.él, 'dolió');
  });

  it('acostarse (o→ue 反身): 原形带 se，将来时加在裸原形上', () => {
    const t = verb('acostarse', { stemChange: 'o→ue', reflexive: true });
    assert.equal(t.infinitive, 'acostarse');
    assert.equal(t.reflexive, true);
    assert.equal(t.tenses.PRESENTE.yo, 'acuesto');
    assert.equal(t.tenses.PRESENTE.nosotros, 'acostamos');
    assert.equal(t.tenses.FUTURO.yo, 'acostaré');
    assert.equal(t.tenses.CONDICIONAL.yo, 'acostaría');
  });

  it('非原形输入抛错', () => {
    assert.throws(() => verb('mesa'));
  });
});

describe('irregularVerb() 显式不规则动词', () => {
  it('ser: 全表与教材一致', () => {
    const t = irregularVerb('ser', {
      PRESENTE: ['soy', 'eres', 'es', 'somos', 'sois', 'son'],
      PRETERITO: ['fui', 'fuiste', 'fue', 'fuimos', 'fuisteis', 'fueron'],
      IMPERFECTO: ['era', 'eras', 'era', 'éramos', 'erais', 'eran'],
      FUTURO: ['seré', 'serás', 'será', 'seremos', 'seréis', 'serán'],
      CONDICIONAL: ['sería', 'serías', 'sería', 'seríamos', 'seríais', 'serían'],
    });
    assert.equal(t.irregular, true);
    assert.equal(t.tenses.PRESENTE.yo, 'soy');
    assert.equal(t.tenses.PRETERITO.ellos, 'fueron');
  });
});
