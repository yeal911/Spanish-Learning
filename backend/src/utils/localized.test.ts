import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolveLocalized } from './localized';

describe('resolveLocalized（POLA-94 多语 JSON 列解析）', () => {
  const both = JSON.stringify({ 'zh-CN': '在餐厅点餐与结账', en: 'Ordering and paying at a restaurant' });

  it('命中 User.locale 对应语言', () => {
    assert.equal(resolveLocalized(both, 'zh-CN'), '在餐厅点餐与结账');
    assert.equal(resolveLocalized(both, 'en'), 'Ordering and paying at a restaurant');
  });

  it('locale 缺失回退另一语言（zh-CN 缺失 → en）', () => {
    const zhOnly = JSON.stringify({ en: 'Ordering and paying at a restaurant' });
    assert.equal(resolveLocalized(zhOnly, 'zh-CN'), 'Ordering and paying at a restaurant');
  });

  it('locale 缺失回退另一语言（en 缺失 → zh-CN）', () => {
    const enMissing = JSON.stringify({ 'zh-CN': '在餐厅点餐与结账' });
    assert.equal(resolveLocalized(enMissing, 'en'), '在餐厅点餐与结账');
  });

  it('未知 locale（如 es）回退 en', () => {
    assert.equal(resolveLocalized(both, 'es'), 'Ordering and paying at a restaurant');
  });

  it('列为 NULL / JSON 非法 / 全空值 → null（存量行容忍）', () => {
    assert.equal(resolveLocalized(null, 'zh-CN'), null);
    assert.equal(resolveLocalized('', 'zh-CN'), null);
    assert.equal(resolveLocalized('not json', 'zh-CN'), null);
    assert.equal(resolveLocalized(JSON.stringify({ 'zh-CN': ' ', en: '' }), 'zh-CN'), null);
  });

  it('管理端自定义语言键：locale 与 en 均缺失时取第一个非空值', () => {
    const custom = JSON.stringify({ fr: 'Commander au restaurant' });
    assert.equal(resolveLocalized(custom, 'zh-CN'), 'Commander au restaurant');
  });
});
