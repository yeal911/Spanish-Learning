/*
 * 对比度走查脚本（POLA-115）：解析 src/index.css 的 5 套主题 token，
 * 对全站实际使用的「文字色 × 底色」组合计算 WCAG 对比度并报告不达标项。
 * 用法：node scripts/contrast-audit.mjs
 */
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');

/** 解析 :root 与 :root[data-theme='x'] 块中的 --token: r g b; */
function parseTheme(block) {
  const vars = {};
  const re = /--([a-z0-9-]+):\s*(\d+)\s+(\d+)\s+(\d+)/g;
  let m;
  while ((m = re.exec(block))) vars[m[1]] = [+m[2], +m[3], +m[4]];
  return vars;
}

const themes = { light: parseTheme(css.match(/:root\s*{([\s\S]*?)\n}/)[1]) };
for (const m of css.matchAll(/:root\[data-theme='(\w+)'\]\s*{([\s\S]*?)\n}/g)) {
  themes[m[1]] = { ...themes.light, ...parseTheme(m[2]) };
}

function srgb(c) {
  const a = c.map((v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
}

function ratio(fg, bg) {
  const [l1, l2] = [srgb(fg), srgb(bg)].sort((a, b) => b - a);
  return (l1 + 0.05) / (l2 + 0.05);
}

/** 全站实际使用的组合：[说明, 文字 token, 底 token, 最低要求] */
const PAIRS = [
  ['正文 on 页面基底', 'foreground', 'background', 4.5],
  ['正文 on 卡片', 'foreground', 'card', 4.5],
  ['次级正文 on 卡片', 'foreground-secondary', 'card', 4.5],
  ['表格正文 on 卡片', 'foreground-tertiary', 'card', 4.5],
  ['辅助说明 on 卡片', 'muted-foreground', 'card', 4.5],
  ['辅助说明 on 页面基底', 'muted-foreground', 'background', 4.5],
  // body 极光渐变暗端：页面下半部分的 muted 文字实际落在这层上（POLA-115 走查发现）
  ['辅助说明 on 渐变暗端', 'muted-foreground', 'bg-gradient-end', 4.5],
  ['占位/表头 on 渐变暗端', 'foreground-faint', 'bg-gradient-end', 4.5],
  ['占位/表头 on 卡片', 'foreground-faint', 'card', 4.5],
  // POLA-115 走查新增：faint/muted 也会落在 secondary 徽标底 / 分段轨道上（步骤条待办态等）
  ['占位/表头 on 徽标底', 'foreground-faint', 'secondary', 4.5],
  ['辅助说明 on 徽标底', 'muted-foreground', 'secondary', 4.5],
  ['tint 标题 on tint 面板', 'primary', 'accent', 4.5],
  ['主按钮文字 on 主色', 'primary-foreground', 'primary', 4.5],
  // POLA-115 走查新增：-500 档兼任渐变亮端 / 分段激活底（LanguageSwitcher），直接压文字
  ['渐变亮端/激活底文字 on -500', 'primary-foreground', 'primary-500', 4.5],
  ['tint 文字 on accent', 'accent-foreground', 'accent', 4.5],
  ['徽标文字 on secondary', 'secondary-foreground', 'secondary', 4.5],
  ['弹层正文 on popover', 'popover-foreground', 'popover', 4.5],
  ['错误文字 on 错误 tint', 'destructive', 'destructive-50', 4.5],
  ['错误文字 on 卡片', 'destructive', 'card', 4.5],
  ['成功状态文字 on 卡片', 'success', 'card', 4.5],
  ['警示状态文字 on 卡片', 'warning', 'card', 4.5],
  ['成功 tint 标题 on success-50', 'success-700', 'success-50', 4.5],
  ['警示 tint 标题 on warning-50', 'warning-800', 'warning-50', 4.5],
  ['警示 tint 正文 on warning-50', 'warning-700', 'warning-50', 4.5],
  ['完成态文字 on completed-100', 'completed', 'completed-100', 4.5],
  ['进行中文字 on info-100', 'info', 'info-100', 4.5],
  ['点缀徽标 on highlight-soft', 'highlight', 'highlight-soft', 4.5],
  // -500 档在浅色主题仅作图标（配相邻文字说明，非文字 3:1 即可）；
  // 深色主题作深 tint 面板上的正文，由覆盖值保证 4.5:1（实测 7.99–10.5:1）
  ['状态图标 on 状态 tint', 'destructive-500', 'destructive-50', 3.0],
  ['状态图标 on 状态 tint', 'success-500', 'success-50', 3.0],
  ['状态图标 on 状态 tint', 'warning-500', 'warning-50', 3.0],
  // 非文字对比（WCAG 1.4.11）：焦点环 / 输入描边 ≥ 3:1
  ['焦点环 vs 页面基底', 'ring', 'background', 3.0],
  ['焦点环 vs 卡片', 'ring', 'card', 3.0],
  ['输入描边 vs 卡片', 'input', 'card', 3.0],
  ['主色按钮 vs 页面基底', 'primary', 'background', 3.0],
  // 进度条填充 vs 分段轨道（1.4.11 信息性图形）；激活档描边 vs tint 底
  ['进度条填充 vs 轨道', 'primary-500', 'secondary', 3.0],
  ['激活档描边 vs tint 底', 'primary-500', 'accent', 3.0],
  // 装饰性分隔线 / 卡片描边：WCAG 1.4.11 豁免，仅记录不设门槛
  ['边框 vs 卡片（装饰，豁免）', 'border', 'card', 1.0],
];

let failures = 0;
for (const [name, theme] of Object.entries(themes)) {
  console.log(`\n=== ${name} ===`);
  for (const [label, fg, bg, min] of PAIRS) {
    if (!theme[fg] || !theme[bg]) continue; // 该主题未定义该组合（如浅色主题无深 tint 浅字用法）
    const r = ratio(theme[fg], theme[bg]);
    const ok = r >= min;
    if (!ok) failures++;
    console.log(
      `${ok ? '  ok ' : 'FAIL'} ${label.padEnd(24)} ${fg} on ${bg}  ${r.toFixed(2)}:1 (需 ≥${min})`,
    );
  }
}
console.log(`\n${failures === 0 ? '✅ 全部通过' : `❌ ${failures} 项不达标`}`);
process.exit(failures === 0 ? 0 : 1);
