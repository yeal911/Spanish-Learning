/**
 * 主题系统（POLA-114）：<html data-theme="..."> 驱动的 5 套可切换主题。
 * 机制为纯 CSS 变量覆盖（见 index.css），换主题只改变量、不改类名。
 * 选择持久化到 localStorage（key: app-theme）；首次访问无存储时
 * 跟随 prefers-color-scheme（仅映射 light/dark 二选一）。
 */

export const THEMES = ['light', 'dark', 'ocean', 'forest', 'sunset'] as const;
export type AppTheme = (typeof THEMES)[number];

const STORAGE_KEY = 'app-theme';

export function isAppTheme(value: string | null): value is AppTheme {
  return (THEMES as readonly string[]).includes(value ?? '');
}

/**
 * 解析当前主题：index.html 的防闪烁内联脚本已在渲染前写入 data-theme，
 * 正常情况下直接读取；读取失败时回退 localStorage，再回退系统偏好。
 */
export function initialTheme(): AppTheme {
  const current = document.documentElement.getAttribute('data-theme');
  if (isAppTheme(current)) return current;

  const stored = localStorage.getItem(STORAGE_KEY);
  if (isAppTheme(stored)) return stored;

  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/** 应用主题到 <html> 并持久化。 */
export function applyTheme(theme: AppTheme): void {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem(STORAGE_KEY, theme);
}
