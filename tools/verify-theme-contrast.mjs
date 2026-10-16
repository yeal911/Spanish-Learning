/*
 * POLA-120 主题中性 token 对比度校验（WCAG 2.1）。
 * 用法：node tools/verify-theme-contrast.mjs
 * 校验 5 套主题下文字 token 对其实际所在表面的对比度：
 *   正文/辅助文字 ≥ 4.5:1；非文字（输入描边 / 焦点环）≥ 3:1；禁用态豁免。
 */
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const css = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), '../frontend/src/index.css'),
  'utf8'
);

/** 解析 index.css 里所有 `--token: r g b;`，按选择器分组（:root 无 data-theme 即 light）。 */
function parseThemesClean() {
  const themes = {};
  const re = /:root(?:\[data-theme='([^']+)'\])?\s*\{([^}]*)\}/g;
  let m;
  while ((m = re.exec(css))) {
    const name = m[1] ?? 'light';
    const vars = {};
    const varRe = /--([\w-]+):\s*(\d+)\s+(\d+)\s+(\d+)/g;
    let v;
    while ((v = varRe.exec(m[2]))) {
      vars[v[1]] = [Number(v[2]), Number(v[3]), Number(v[4])];
    }
    themes[name] = vars;
  }
  return themes;
}

function lum([r, g, b]) {
  const f = (c) => {
    c /= 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function contrast(a, b) {
  const [l1, l2] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

const themes = parseThemesClean();
const get = (theme, token) => themes[theme]?.[token] ?? themes.light[token];

/** [说明, 文字token, 表面token, 阈值] */
const TEXT_PAIRS = [
  ['foreground × background', 'foreground', 'background', 4.5],
  ['foreground × card', 'foreground', 'card', 4.5],
  ['foreground-secondary × card', 'foreground-secondary', 'card', 4.5],
  ['foreground-tertiary × card', 'foreground-tertiary', 'card', 4.5],
  ['muted-foreground × card', 'muted-foreground', 'card', 4.5],
  ['muted-foreground × background', 'muted-foreground', 'background', 4.5],
  ['muted-foreground × secondary(徽标底)', 'muted-foreground', 'secondary', 4.5],
  ['muted-foreground × bg-gradient-end(body 渐变暗端)', 'muted-foreground', 'bg-gradient-end', 4.5],
  ['foreground-faint × card', 'foreground-faint', 'card', 4.5],
  ['secondary-foreground × secondary', 'secondary-foreground', 'secondary', 4.5],
  ['accent-foreground × accent', 'accent-foreground', 'accent', 4.5],
  ['primary-foreground × primary(主按钮)', 'primary-foreground', 'primary', 4.5],
  ['primary-foreground × primary-500(渐变亮端/激活底)', 'primary-foreground', 'primary-500', 4.5],
  ['primary-foreground × primary-700(hover)', 'primary-foreground', 'primary-700', 4.5],
  ['destructive × destructive-50(tint 面板)', 'destructive', 'destructive-50', 4.5],
  ['card-foreground × card', 'card-foreground', 'card', 4.5],
];

/** 非文字对比（WCAG 1.4.11）：≥ 3:1 */
const NONT_TEXT_PAIRS = [
  ['input 描边 × card', 'input', 'card', 3],
  ['ring 焦点环 × background', 'ring', 'background', 3],
  ['border × card', 'border', 'card', 1], // 装饰性描边，仅记录
];

let failed = 0;
for (const theme of Object.keys(themes)) {
  console.log(`\n== ${theme} ==`);
  for (const [label, fg, bg, min] of TEXT_PAIRS) {
    const c = contrast(get(theme, fg), get(theme, bg));
    const ok = c >= min;
    if (!ok) failed++;
    console.log(`${ok ? ' ✓' : ' ✗'} ${label}: ${c.toFixed(2)}:1 (需 ≥${min})`);
  }
  for (const [label, fg, bg, min] of NONT_TEXT_PAIRS) {
    const c = contrast(get(theme, fg), get(theme, bg));
    const ok = c >= min;
    if (!ok) failed++;
    console.log(`${ok ? ' ✓' : ' ✗'} ${label}: ${c.toFixed(2)}:1 (需 ≥${min})`);
  }
}
console.log(failed === 0 ? '\n全部通过' : `\n${failed} 项不达标`);
process.exit(failed === 0 ? 0 : 1);
