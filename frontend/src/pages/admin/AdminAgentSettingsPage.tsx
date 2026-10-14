import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  deleteAgent,
  fetchAgents,
  fetchLlmProviders,
  updateAgent,
  type AgentConfig,
  type EffectiveLlm,
  type LlmProvider,
} from '../../lib/admin';
import { DotBadge } from '@/components/ui/badge';
import { SectionCard } from '@/components/ui/card';
import { ErrorBanner } from '@/components/ui/error-banner';
import { inputClass } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { SuccessNotice } from '@/components/ui/success-notice';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

/**
 * Agent Prompt 热更新页（§8 /admin/agent-settings）：
 * 查看 4 大 Agent 配置，编辑 systemPrompt / temperature；
 * Prompt 变更保存后 promptVersion+1 → 内容缓存失效（§7）。
 * POLA-70：按 Agent 绑定调用 LLM（llmConfigId），列表显性化实际生效来源（effectiveLlm）。
 * POLA-84-1：Agent 级超时（timeoutMs）可配置；空值 = 跟随 env 全局默认。
 * POLA-100：默认 Agent 展示「默认」徽标且不渲染删除入口；非默认 Agent 可删（确认后调用）。
 */

/** 生效来源 → i18n key（显式映射，避免动态拼接 key）。 */
const SOURCE_KEYS: Record<EffectiveLlm['source'], string> = {
  AGENT: 'admin.agents.sourceAgent',
  GLOBAL: 'admin.agents.sourceGlobal',
  ENV: 'admin.agents.sourceEnv',
  OFFLINE: 'admin.agents.sourceOffline',
};

/** 生效 LLM 徽标文案：来源 + 供应商/模型（ENV 只有模型，OFFLINE 只有来源）。 */
function effectiveLlmText(
  t: (key: string, opts?: Record<string, unknown>) => string,
  effective: EffectiveLlm,
): string {
  const source = t(SOURCE_KEYS[effective.source]);
  const detail =
    effective.providerName && effective.modelName
      ? `${effective.providerName} · ${effective.modelName}`
      : (effective.modelName ?? '');
  return detail ? t('admin.agents.effectiveWithDetail', { source, detail }) : source;
}

/** 供应商下拉选项文案：provider · model + 启用/Key 状态。 */
function providerOptionText(t: (key: string, opts?: Record<string, unknown>) => string, p: LlmProvider): string {
  const status = !p.isActive
    ? t('admin.llm.inactive')
    : p.hasApiKey
      ? ''
      : t('admin.llm.keyMissing');
  return status ? `${p.provider} · ${p.modelName}（${status}）` : `${p.provider} · ${p.modelName}`;
}

export default function AdminAgentSettingsPage() {
  const { t } = useTranslation();
  const [agents, setAgents] = useState<AgentConfig[] | null>(null);
  const [providers, setProviders] = useState<LlmProvider[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [prompt, setPrompt] = useState('');
  const [temperature, setTemperature] = useState(0);
  // 下拉本地值：'' = 跟随全局默认（llmConfigId=null），否则为供应商 id
  const [llmConfigId, setLlmConfigId] = useState('');
  // 超时本地值（秒）：'' = 跟随全局默认（提交 timeoutMs=null），否则为 3–300 的整数秒
  const [timeoutSec, setTimeoutSec] = useState('');
  // 待确认删除的 Agent（POLA-100）：仅非默认 Agent 可进入该状态
  const [deleting, setDeleting] = useState<AgentConfig | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetchAgents()
      .then((res) => setAgents(res.agents))
      .catch(setError);
    fetchLlmProviders()
      .then((res) => setProviders(res.providers))
      .catch(setError);
  }, []);

  function select(agent: AgentConfig) {
    setSelectedKey(agent.agentKey);
    setPrompt(agent.systemPrompt);
    setTemperature(agent.temperature);
    setLlmConfigId(agent.llmConfigId == null ? '' : String(agent.llmConfigId));
    setTimeoutSec(agent.timeoutMs == null ? '' : String(agent.timeoutMs / 1000));
    setNotice(null);
    setError(null);
  }

  /** 超时输入是否合法：空 = 跟随默认；非空须为 3–300 的整数秒（与后端 3000–300000ms 同口径）。 */
  const timeoutValid = timeoutSec === '' || (Number.isInteger(Number(timeoutSec)) && Number(timeoutSec) >= 3 && Number(timeoutSec) <= 300);

  async function handleSave() {
    if (!selectedKey) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await updateAgent(selectedKey, {
        systemPrompt: prompt,
        temperature,
        llmConfigId: llmConfigId === '' ? null : Number(llmConfigId),
        timeoutMs: timeoutSec === '' ? null : Number(timeoutSec) * 1000,
      });
      setNotice(
        res.cacheInvalidated
          ? t('admin.agents.savedInvalidated', { version: res.promptVersion })
          : t('admin.agents.saved', { version: res.promptVersion }),
      );
      const list = await fetchAgents();
      setAgents(list.agents);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  /** 确认删除（POLA-100）：成功后刷新列表；403 AGENT_CANNOT_DELETE_DEFAULT 走全局错误提示。 */
  async function handleDeleteConfirmed() {
    if (!deleting) return;
    setBusy(true);
    setNotice(null);
    try {
      await deleteAgent(deleting.agentKey);
      setNotice(t('admin.agents.deleted', { name: deleting.agentName }));
      // 被删 Agent 的编辑面板若开着，一并收起
      if (selectedKey === deleting.agentKey) setSelectedKey(null);
      setDeleting(null);
      const list = await fetchAgents();
      setAgents(list.agents);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  const selected = agents?.find((a) => a.agentKey === selectedKey) ?? null;

  return (
    <>
      <PageHeader sticky title={t('admin.agents.title')} description={t('admin.agents.description')} />

      {error !== null && <ErrorBanner error={error} />}
      {notice && <div className="mb-3"><SuccessNotice message={notice} /></div>}

      <SectionCard>
        {!agents ? (
          <Skeleton rows={4} />
        ) : (
          <ul className="divide-y divide-border-soft">
            {agents.map((agent) => (
              <li key={agent.agentKey} className="flex items-center gap-3 py-2 hover:bg-muted">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-foreground">
                    {agent.agentName}
                    {agent.isDefault && (
                      <span className="ml-2 rounded bg-secondary px-1.5 py-0.5 text-xs text-muted-foreground">
                        {t('admin.agents.defaultBadge')}
                      </span>
                    )}
                    <span className="ml-2 rounded bg-secondary px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
                      {agent.agentKey}
                    </span>
                  </p>
                  <p className="truncate text-xs text-foreground-faint">
                    {t('admin.agents.version', { version: agent.promptVersion })} ·{' '}
                    {t('admin.agents.temperature', { value: agent.temperature })}
                  </p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-foreground-faint">
                    <span>{t('admin.agents.effectiveLabel')}</span>
                    <DotBadge
                      tone={
                        agent.effectiveLlm.source === 'AGENT'
                          ? 'green'
                          : agent.effectiveLlm.source === 'OFFLINE'
                            ? 'red'
                            : 'neutral'
                      }
                    >
                      {effectiveLlmText(t, agent.effectiveLlm)}
                    </DotBadge>
                    {agent.llmConfigId != null && agent.effectiveLlm.source !== 'AGENT' && (
                      <span className="text-warning">{t('admin.agents.bindingFallbackNotice')}</span>
                    )}
                  </p>
                </div>
                {/* POLA-100：默认 Agent 不渲染删除入口（服务端守卫是最终防线，UI 不给入口是第一道） */}
                {!agent.isDefault && (
                  <Button type="button" variant="danger" size="sm" onClick={() => setDeleting(agent)}>
                    {t('admin.agents.delete')}
                  </Button>
                )}
                <Button type="button" variant="secondary" size="sm" onClick={() => select(agent)}>
                  {t('admin.common.edit')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      {/* 删除确认（POLA-100）：确认后才调 DELETE；403 由全局错误提示渲染 */}
      {deleting && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-overlay/30 p-4">
          <div className="w-full max-w-md rounded-xl bg-card p-5 shadow-soft">
            <h3 className="text-base font-semibold text-foreground">
              {t('admin.agents.deleteConfirm', { name: deleting.agentName })}
            </h3>
            <div className="mt-4 flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setDeleting(null)}
                disabled={busy}
              >
                {t('common.cancel')}
              </Button>
              <Button
                type="button"
                variant="danger"
                onClick={handleDeleteConfirmed}
                disabled={busy}
              >
                {t('admin.agents.delete')}
              </Button>
            </div>
          </div>
        </div>
      )}

      {selected && (
        <SectionCard title={t('admin.agents.editTitle', { name: selected.agentName })}>
          <label className="block space-y-1">
            <span className="text-xs text-muted-foreground">{t('admin.agents.systemPrompt')}</span>
            <textarea
              className={`${inputClass} min-h-40 font-mono text-xs leading-relaxed`}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
            />
          </label>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">{t('admin.agents.temperatureLabel')}</span>
              <Input
                className="w-28"
                type="number"
                min={0}
                max={2}
                step={0.1}
                value={temperature}
                onChange={(e) => setTemperature(Number(e.target.value))}
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">{t('admin.agents.llmLabel')}</span>
              <select
                className={`${inputClass} max-w-72`}
                value={llmConfigId}
                onChange={(e) => setLlmConfigId(e.target.value)}
              >
                <option value="">{t('admin.agents.llmFollowGlobal')}</option>
                {(providers ?? []).map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {providerOptionText(t, p)}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">{t('admin.agents.timeoutLabel')}</span>
              <Input
                className="w-28"
                type="number"
                min={3}
                max={300}
                step={1}
                placeholder={t('admin.agents.timeoutFollowDefault')}
                value={timeoutSec}
                onChange={(e) => setTimeoutSec(e.target.value)}
              />
            </label>
            <Button
              type="button"
             
              onClick={handleSave}
              disabled={busy || !prompt.trim() || !timeoutValid}
            >
              {busy ? t('common.loading') : t('admin.common.save')}
            </Button>
            <Button type="button" variant="secondary" size="sm" onClick={() => setSelectedKey(null)}>
              {t('common.cancel')}
            </Button>
          </div>
          <p className="mt-2 text-xs text-foreground-faint">{t('admin.agents.hotUpdateNotice')}</p>
          <p className="mt-1 text-xs text-foreground-faint">{t('admin.agents.llmBindingNotice')}</p>
          <p className="mt-1 text-xs text-foreground-faint">{t('admin.agents.timeoutHint')}</p>
        </SectionCard>
      )}
    </>
  );
}
