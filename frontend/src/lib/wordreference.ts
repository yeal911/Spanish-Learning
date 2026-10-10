/**
 * WordReference 外链共享模块（POLA-79-4）：
 * 划词工具条与生词本行内按钮共用，避免 URL / 打开方式双份维护。
 */

/** WordReference 西英词典 / 动词变位表（单词拼接在地址后）。 */
export const WR_ES_EN_URL = 'https://www.wordreference.com/esen/';
export const WR_CONJ_URL = 'https://www.wordreference.com/conj/esverbs.aspx?v=';

/** 新窗口打开外部词典页（noopener 防止反向引用泄漏）。 */
export function openReference(url: string, word: string): void {
  window.open(`${url}${encodeURIComponent(word)}`, '_blank', 'noopener,noreferrer');
}
