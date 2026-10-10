import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { addDaysUtc, localDateKeyInZone, localDayStartUtc, toIsoUtc } from './datetime';

describe('toIsoUtc', () => {
  it('formats seconds-precision ISO-8601 UTC with Z suffix', () => {
    assert.equal(toIsoUtc(new Date('2026-10-09T16:30:00.123Z')), '2026-10-09T16:30:00Z');
  });

  it('normalizes non-UTC inputs to UTC', () => {
    // 2026-10-09 00:30 in +08:00 === 2026-10-08T16:30:00Z
    assert.equal(toIsoUtc(new Date('2026-10-09T00:30:00+08:00')), '2026-10-08T16:30:00Z');
  });
});

describe('localDayStartUtc (§10.2 day boundary by User.timezone)', () => {
  it('UTC timezone: day boundary is UTC midnight', () => {
    const now = new Date('2026-10-09T15:42:00Z');
    assert.equal(toIsoUtc(localDayStartUtc(now, 'UTC')), '2026-10-09T00:00:00Z');
  });

  it('Asia/Shanghai (+8): local midnight is 16:00Z of the previous day', () => {
    // local 2026-10-09 07:42 (+08:00) === 2026-10-08T23:42Z → 本地日界 2026-10-09 00:00 +08
    const now = new Date('2026-10-08T23:42:00Z');
    assert.equal(toIsoUtc(localDayStartUtc(now, 'Asia/Shanghai')), '2026-10-08T16:00:00Z');
  });

  it('Asia/Shanghai: 15:59Z still belongs to the previous local day', () => {
    const now = new Date('2026-10-08T15:59:00Z'); // local 2026-10-08 23:59
    assert.equal(toIsoUtc(localDayStartUtc(now, 'Asia/Shanghai')), '2026-10-07T16:00:00Z');
  });

  it('America/New_York (-4 during DST): local midnight is 04:00Z same day', () => {
    const now = new Date('2026-10-09T15:42:00Z'); // local 2026-10-09 11:42 EDT
    assert.equal(toIsoUtc(localDayStartUtc(now, 'America/New_York')), '2026-10-09T04:00:00Z');
  });

  it('handles DST transition day (America/New_York, 2026-11-01 fall-back)', () => {
    const now = new Date('2026-11-01T12:00:00Z'); // local 2026-11-01 08:00 EST (after fall-back)
    // Local midnight 2026-11-01 00:00 EDT === 04:00Z (DST still in effect at midnight)
    assert.equal(toIsoUtc(localDayStartUtc(now, 'America/New_York')), '2026-11-01T04:00:00Z');
  });

  it('returns the exact day boundary regardless of sub-second input (idempotency unique key)', () => {
    const boundary = localDayStartUtc(new Date('2026-10-09T15:42:00.181Z'), 'UTC');
    assert.equal(boundary.getTime(), new Date('2026-10-09T00:00:00Z').getTime());
    // 同一本地日内任意时刻（含毫秒）计算结果恒定：(userId, practiceDate) 唯一键幂等依据
    assert.equal(
      localDayStartUtc(new Date('2026-10-09T15:42:00.999Z'), 'UTC').getTime(),
      boundary.getTime(),
    );
    assert.equal(
      localDayStartUtc(new Date('2026-10-09T23:59:59.500Z'), 'UTC').getTime(),
      boundary.getTime(),
    );
    assert.equal(localDayStartUtc(new Date('2026-10-08T23:42:00.317Z'), 'Asia/Shanghai').getMilliseconds(), 0);
  });
});

describe('localDateKeyInZone', () => {
  it('buckets by user-local calendar day', () => {
    assert.equal(localDateKeyInZone(new Date('2026-10-08T23:42:00Z'), 'Asia/Shanghai'), '2026-10-09');
    assert.equal(localDateKeyInZone(new Date('2026-10-08T23:42:00Z'), 'UTC'), '2026-10-08');
  });
});

describe('addDaysUtc', () => {
  it('adds whole days in UTC', () => {
    assert.equal(
      toIsoUtc(addDaysUtc(new Date('2026-10-09T16:30:00Z'), 7)),
      '2026-10-16T16:30:00Z',
    );
  });
});
