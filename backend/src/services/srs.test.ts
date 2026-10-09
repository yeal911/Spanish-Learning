/**
 * SM-2 四档评分单测（§4.2 表格逐行验证）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applySrsGrade,
  isInDifficultPool,
  isSrsGrade,
  masteryFromInterval,
  type SrsState,
} from './srs';

const BASE: SrsState = { intervalDays: 2.5, easeFactor: 2.5, masteryLevel: 2 };
const NOW = new Date('2026-10-09T12:00:00Z');

test('AGAIN: 间隔重置 1 天，ease -0.20，mastery 降 1 级，errorCount +1', () => {
  const r = applySrsGrade(BASE, 'AGAIN', NOW);
  assert.equal(r.intervalAfter, 1.0);
  assert.equal(r.easeFactorAfter, 2.3);
  assert.equal(r.masteryLevelAfter, 1);
  assert.equal(r.errorCountDelta, 1);
  assert.equal(r.nextReviewAt.toISOString(), '2026-10-10T12:00:00.000Z');
});

test('HARD: 间隔 ×1.2，ease -0.15，mastery 不变', () => {
  const r = applySrsGrade(BASE, 'HARD', NOW);
  assert.equal(r.intervalAfter, 3.0); // 2.5 × 1.2
  assert.equal(r.easeFactorAfter, 2.35);
  assert.equal(r.masteryLevelAfter, 2);
  assert.equal(r.errorCountDelta, 0);
});

test('GOOD: 间隔 × easeFactor，ease 不变，mastery 按里程碑推导', () => {
  const r = applySrsGrade(BASE, 'GOOD', NOW);
  assert.equal(r.intervalAfter, 6.25); // 2.5 × 2.5
  assert.equal(r.easeFactorAfter, 2.5);
  // 间隔 6.25 天 → 里程碑 L3；不回退当前 L2
  assert.equal(r.masteryLevelAfter, 3);
});

test('EASY: 间隔 × easeFactor ×1.3，ease +0.15，mastery 升 1 级', () => {
  const r = applySrsGrade(BASE, 'EASY', NOW);
  assert.equal(r.intervalAfter, 8.13); // 2.5 × 2.5 × 1.3 ≈ 8.13
  assert.equal(r.easeFactorAfter, 2.65);
  // 升 1 级（L3）与里程碑（8.13 天 → L4）取较大者
  assert.equal(r.masteryLevelAfter, 4);
});

test('easeFactor 上下限：1.3 / 2.8', () => {
  const low = applySrsGrade({ intervalDays: 1, easeFactor: 1.3, masteryLevel: 1 }, 'AGAIN', NOW);
  assert.equal(low.easeFactorAfter, 1.3); // 1.3 - 0.2 → 下限 1.3

  const high = applySrsGrade({ intervalDays: 1, easeFactor: 2.8, masteryLevel: 5 }, 'EASY', NOW);
  assert.equal(high.easeFactorAfter, 2.8); // 2.8 + 0.15 → 上限 2.8
  assert.equal(high.masteryLevelAfter, 5); // L5 封顶
});

test('masteryLevel 里程碑：≥1→L2，≥3→L3，≥7→L4，≥16→L5', () => {
  assert.equal(masteryFromInterval(0.5), 1);
  assert.equal(masteryFromInterval(1), 2);
  assert.equal(masteryFromInterval(2.9), 2);
  assert.equal(masteryFromInterval(3), 3);
  assert.equal(masteryFromInterval(6.9), 3);
  assert.equal(masteryFromInterval(7), 4);
  assert.equal(masteryFromInterval(15.9), 4);
  assert.equal(masteryFromInterval(16), 5);
});

test('GOOD 里程碑推导不回退已有等级', () => {
  const r = applySrsGrade({ intervalDays: 10, easeFactor: 1.4, masteryLevel: 4 }, 'GOOD', NOW);
  assert.equal(r.intervalAfter, 14); // 10 × 1.4
  assert.equal(r.masteryLevelAfter, 4); // 里程碑 L4，不降级
});

test('困难词池：连续 2 次 AGAIN 进入，单次 AGAIN 不进入', () => {
  assert.equal(isInDifficultPool(['AGAIN', 'AGAIN']), true);
  assert.equal(isInDifficultPool(['AGAIN', 'GOOD']), false);
  assert.equal(isInDifficultPool(['AGAIN']), false);
  assert.equal(isInDifficultPool([]), false);
});

test('评分档位校验', () => {
  assert.equal(isSrsGrade('GOOD'), true);
  assert.equal(isSrsGrade('good'), false);
  assert.equal(isSrsGrade('PERFECT'), false);
  assert.equal(isSrsGrade(null), false);
});

test('intervalBefore/After 记录可解释（VocabReviewLog 验收口径）', () => {
  const r = applySrsGrade(BASE, 'GOOD', NOW);
  assert.equal(r.intervalBefore, 2.5);
  assert.equal(r.intervalAfter, 6.25);
});
