/**
 * 多语 JSON 字段解析（POLA-94）。
 *
 * Topic.titleLocal / descriptionLocal 等列以 JSON 文本存储
 * （{"zh-CN": "...", "en": "..."}，§3.0 静态配置表口径）。服务端按 User.locale
 * 解析后透出，前端不解析 JSON 列。回退链：本语言 → en → zh-CN → 任意已有语言
 * → null（存量行该列为 NULL，前端容忍不渲染）。
 */

/** 解析多语 JSON 列；列缺失 / JSON 非法 / 无可用语言时返回 null。 */
export function resolveLocalized(raw: string | null, locale: string): string | null {
  if (!raw) return null;
  let values: Record<string, string>;
  try {
    values = JSON.parse(raw) as Record<string, string>;
  } catch {
    return null;
  }
  const pick = (key: string): string | null => {
    const value = values[key];
    return typeof value === 'string' && value.trim() ? value : null;
  };
  return (
    pick(locale) ??
    pick('en') ??
    pick('zh-CN') ??
    // 其余语言键（管理端可维护任意语言）：取字典中第一个非空值
    Object.values(values).find((v) => typeof v === 'string' && v.trim()) ??
    null
  );
}
