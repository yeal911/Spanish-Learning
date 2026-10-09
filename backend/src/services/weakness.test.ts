/**
 * 弱点画像时间衰减单测（§6.1：近 7 天命中权重 1.0，30 天前 0.3）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accumulateWeaknessScore, decayWeight } from './weakness';

test('衰减权重：≤7 天 1.0，≥30 天 0.3，中间线性过渡', () => {
  assert.equal(decayWeight(0), 1.0);
  assert.equal(decayWeight(7), 1.0);
  assert.ok(decayWeight(14) > decayWeight(20));
  assert.ok(Math.abs(decayWeight(18.5) - (1.0 - (0.7 * 11.5) / 23)) < 1e-9);
  assert.equal(decayWeight(30), 0.3);
  assert.equal(decayWeight(90), 0.3);
});

test('首次命中：0 → 0.25', () => {
  assert.equal(accumulateWeaknessScore(0, 0), 0.25);
});

test('近期反复命中快速逼近 1（7 天内权重 1.0）', () => {
  let score = 0;
  for (let i = 0; i < 10; i++) score = accumulateWeaknessScore(score, 1);
  assert.equal(score, 1.0); // 封顶
});

test('长期未命中自然衰减', () => {
  // 上次命中 30 天前（权重 0.3）：1.0 → 1.0×0.3 + 0.25 = 0.55
  assert.equal(accumulateWeaknessScore(1.0, 30), 0.55);
  // 上次命中 60 天前：同样衰减到 0.55（≥30 天恒 0.3）
  assert.equal(accumulateWeaknessScore(1.0, 60), 0.55);
});
