/**
 * System Prompt 模板变量渲染（§8 Agent & Prompt 模块）。
 *
 * AgentConfig.systemPrompt 支持占位符：{username} / {currentLevel} /
 * {topicTitle} / {topWeakTags} / {locale}（以及 {grammarFocus} / {interests}）。
 * 未提供值的占位符原样保留，便于管理端发现配置遗漏。
 */
export function renderPromptTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : match,
  );
}
