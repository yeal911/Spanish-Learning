import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fetchAgents, updateAgent, type AgentConfig } from '../../lib/admin';
import { Card, ErrorBanner, Loading, SuccessNotice, inputClass, primaryButtonClass, secondaryButtonClass } from './ui';

/**
 * Agent Prompt 热更新页（§8 /admin/agent-settings）：
 * 查看 4 大 Agent 配置，编辑 systemPrompt / temperature；
 * Prompt 变更保存后 promptVersion+1 → 内容缓存失效（§7）。
 */
export default function AdminAgentSettingsPage() {
  const { t } = useTranslation();
  const [agents, setAgents] = useState<AgentConfig[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [prompt, setPrompt] = useState('');
  const [temperature, setTemperature] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetchAgents()
      .then((res) => setAgents(res.agents))
      .catch(setError);
  }, []);

  function select(agent: AgentConfig) {
    setSelectedKey(agent.agentKey);
    setPrompt(agent.systemPrompt);
    setTemperature(agent.temperature);
    setNotice(null);
    setError(null);
  }

  async function handleSave() {
    if (!selectedKey) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await updateAgent(selectedKey, { systemPrompt: prompt, temperature });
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

  const selected = agents?.find((a) => a.agentKey === selectedKey) ?? null;

  return (
    <>
      <Card title={t('admin.agents.title')}>
        {error !== null && <ErrorBanner error={error} />}
        {!agents ? (
          <Loading />
        ) : (
          <ul className="divide-y divide-neutral-100">
            {agents.map((agent) => (
              <li key={agent.agentKey} className="flex items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-neutral-800">
                    {agent.agentName}
                    <span className="ml-2 rounded bg-neutral-100 px-1.5 py-0.5 text-xs text-neutral-500">
                      {agent.agentKey}
                    </span>
                  </p>
                  <p className="truncate text-xs text-neutral-400">
                    {t('admin.agents.version', { version: agent.promptVersion })} ·{' '}
                    {t('admin.agents.temperature', { value: agent.temperature })}
                  </p>
                </div>
                <button type="button" className={secondaryButtonClass} onClick={() => select(agent)}>
                  {t('admin.common.edit')}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {selected && (
        <Card title={t('admin.agents.editTitle', { name: selected.agentName })}>
          {notice && <div className="mb-3"><SuccessNotice message={notice} /></div>}
          <label className="block space-y-1">
            <span className="text-xs text-neutral-500">{t('admin.agents.systemPrompt')}</span>
            <textarea
              className={`${inputClass} min-h-48 font-mono text-xs`}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
            />
          </label>
          <label className="mt-3 block space-y-1">
            <span className="text-xs text-neutral-500">{t('admin.agents.temperatureLabel')}</span>
            <input
              className={inputClass}
              type="number"
              min={0}
              max={2}
              step={0.1}
              value={temperature}
              onChange={(e) => setTemperature(Number(e.target.value))}
            />
          </label>
          <p className="mt-2 text-xs text-neutral-400">{t('admin.agents.hotUpdateNotice')}</p>
          <button
            type="button"
            className={`${primaryButtonClass} mt-4`}
            onClick={handleSave}
            disabled={busy || !prompt.trim()}
          >
            {busy ? t('common.loading') : t('admin.common.save')}
          </button>
        </Card>
      )}
    </>
  );
}
