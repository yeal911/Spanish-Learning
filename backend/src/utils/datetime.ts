/**
 * UTC 与时区工具（§10.2）。
 *
 * 规范：
 * - DB 与 API 时间戳一律 ISO-8601 UTC（`YYYY-MM-DDTHH:mm:ssZ`）。
 * - "每日任务"的日界按 `User.timezone` 计算：服务端取 UTC 换算为用户本地日界，
 *   再转回 UTC 表示；streak、日趋势、复习预报的分桶均以该日界为准。
 */

const PAD = (n: number) => String(n).padStart(2, '0');

/** 把 Date 格式化为 ISO-8601 UTC 字符串（秒级精度，`YYYY-MM-DDTHH:mm:ssZ`）。 */
export function toIsoUtc(date: Date): string {
  return (
    `${date.getUTCFullYear()}-${PAD(date.getUTCMonth() + 1)}-${PAD(date.getUTCDate())}` +
    `T${PAD(date.getUTCHours())}:${PAD(date.getUTCMinutes())}:${PAD(date.getUTCSeconds())}Z`
  );
}

export function utcNow(): Date {
  return new Date();
}

/**
 * 计算某时区在给定 UTC 时刻的偏移量（毫秒，东八区为 +8h）。
 * 基于 `Intl.DateTimeFormat`，无需额外时区库。
 *
 * 输入先截断到整秒：格式化部件只有秒级精度，若直接与含毫秒的输入相减，
 * 亚秒部分会混入偏移量（真实时区偏移均为整分/整秒），导致 localDayStartUtc
 * 返回值携带当前毫秒数 —— 同一天两次调用结果不同，破坏以日界为唯一键的
 * 幂等判定（POLA-80 ArticlePractice (userId, practiceDate)）。
 */
function zoneOffsetMs(utcMs: number, timeZone: string): number {
  const utcSecMs = Math.floor(utcMs / 1000) * 1000;
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const parts = dtf.formatToParts(new Date(utcSecMs));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0');
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour') % 24,
    get('minute'),
    get('second'),
  );
  return asUtc - utcSecMs;
}

/**
 * 用户本地日界（§10.2）：`now` 所在的、按 `timeZone` 换算的"今天零点"对应的 UTC 时刻。
 *
 * 例：timezone = "Asia/Shanghai"（UTC+8），本地 2026-10-09 任意时刻的日界
 * 均为 UTC 2026-10-08T16:00:00Z。
 */
export function localDayStartUtc(now: Date = utcNow(), timeZone = 'UTC'): Date {
  // 1. 用当前偏移把 UTC now 折算为"本地墙上时钟"（以 UTC 视角读取年月日）。
  const offsetNow = zoneOffsetMs(now.getTime(), timeZone);
  const localNow = new Date(now.getTime() + offsetNow);
  const localMidnightMs = Date.UTC(
    localNow.getUTCFullYear(),
    localNow.getUTCMonth(),
    localNow.getUTCDate(),
  );

  // 2. 把本地零点转回 UTC。偏移量以本地零点时刻为准（跨 DST 边界时与当前偏移可能不同），
  //    用两轮迭代收敛：candidate = localMidnight - offset(candidate)。
  let candidate = localMidnightMs - offsetNow;
  for (let i = 0; i < 2; i++) {
    const offsetAtCandidate = zoneOffsetMs(candidate, timeZone);
    const next = localMidnightMs - offsetAtCandidate;
    if (next === candidate) break;
    candidate = next;
  }
  return new Date(candidate);
}

/** 用户本地日期键（`YYYY-MM-DD`，按 timeZone 分桶 streak / 日趋势用）。 */
export function localDateKeyInZone(date: Date, timeZone = 'UTC'): string {
  const offset = zoneOffsetMs(date.getTime(), timeZone);
  const local = new Date(date.getTime() + offset);
  return `${local.getUTCFullYear()}-${PAD(local.getUTCMonth() + 1)}-${PAD(local.getUTCDate())}`;
}

/** UTC 日界（管理端群体分析分桶用，§6.4 全局视角按 UTC 日聚合）。 */
export function utcDayStart(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/** 在 UTC 上加 N 天（日界推算用）。 */
export function addDaysUtc(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}
