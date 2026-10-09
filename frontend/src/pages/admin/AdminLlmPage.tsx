import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  createLlmProvider,
  fetchLlmLogs,
  fetchLlmProviders,
  updateLlmProvider,
  type LlmLogEntry,
  type LlmProvider,
} from '../../lib/admin';
import { Card, ErrorBanner, Loading, SuccessNotice, inputClass, primaryButtonClass, secondaryButtonClass } from './ui';

/**
 * LLM 供应商与调用日志页（§8 /admin/llm）：
 * 供应商 CRUD（API Key 脱敏展示、留空不改）+ 调用日志审计
 * （分页、agentKey / cacheHit 过滤 —— 缓存命中率即 §7 监控口径）。
 */

const PAGE_SIZE = 15;

export default function AdminLlmPage() {
  const { t, i18n } = useTranslation();
  const [providers, setProviders] = useState<LlmProvider[] | null>(null);
  const [logs, setLogs] = useState<{ items: LlmLogEntry[]; total: number } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // 供应商新建表单
  const [form, setForm] = useState({ provider: '', modelName: '', apiKey: '', baseUrl: '' });

  // 日志过滤
  const [agentKey, setAgentKey] = useState('');
  const [cacheHit, setCacheHit] = useState<'' | 'true' | 'false'>('');
  const [page, setPage] = useState(1);

  const dateFormatter = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { dateStyle: 'short', timeStyle: 'medium' }),
    [i18n.language],
  );

  const reloadProviders = useCallback(async () => {
    try {
      const res = await fetchLlmProviders();
      setProviders(res.providers);
    } catch (err) {
      setError(err);
    }
  }, []);

  const reloadLogs = useCallback(async () => {
    try {
      const res = await fetchLlmLogs({
        agentKey: agentKey || undefined,
        cacheHit: cacheHit === '' ? undefined : cacheHit === 'true',
        page,
        limit: PAGE_SIZE,
      });
      setLogs(res);
      setError(null);
    } catch (err) {
      setError(err);
    }
  }, [agentKey, cacheHit, page]);

  useEffect(() => {
    void reloadProviders();
  }, [reloadProviders]);

  useEffect(() => {
    void reloadLogs();
  }, [reloadLogs]);

  async function handleCreateProvider() {
    setBusy(true);
    setNotice(null);
    try {
      await createLlmProvider({
        provider: form.provider.trim(),
        modelName: form.modelName.trim(),
        apiKey: form.apiKey || undefined,
        baseUrl: form.baseUrl || undefined,
      });
      setNotice(t('admin.llm.providerCreated'));
      setForm({ provider: '', modelName: '', apiKey: '', baseUrl: '' });
      await reloadProviders();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(p: LlmProvider) {
    setBusy(true);
    try {
      await updateLlmProvider(p.id, { isActive: !p.isActive });
      await reloadProviders();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  const totalPages = logs ? Math.max(1, Math.ceil(logs.total / PAGE_SIZE)) : 1;

  return (
    <>
      <Card title={t('admin.llm.providersTitle')}>
        {error !== null && <ErrorBanner error={error} />}
        {notice && <div className="mb-3"><SuccessNotice message={notice} /></div>}
        {!providers ? (
          <Loading />
        ) : providers.length === 0 ? (
          <p className="text-sm text-neutral-400">{t('admin.llm.noProviders')}</p>
        ) : (
          <ul className="divide-y divide-neutral-100">
            {providers.map((p) => (
              <li key={p.id} className="flex items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-neutral-800">
                    {p.provider} · {p.modelName}
                    {!p.isActive && (
                      <span className="ml-2 rounded bg-neutral-100 px-1.5 py-0.5 text-xs text-neutral-400">
                        {t('admin.llm.inactive')}
                      </span>
                    )}
                  </p>
                  <p className="truncate text-xs text-neutral-400">
                    {p.hasApiKey
                      ? t('admin.llm.keyConfigured', { masked: p.maskedApiKey })
                      : t('admin.llm.keyMissing')}
                  </p>
                </div>
                <button type="button" className={secondaryButtonClass} onClick={() => toggleActive(p)} disabled={busy}>
                  {p.isActive ? t('admin.llm.disable') : t('admin.llm.enable')}
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="mt-4 grid gap-2 border-t border-neutral-100 pt-4 sm:grid-cols-4">
          <input
            className={inputClass}
            placeholder={t('admin.llm.providerName')}
            value={form.provider}
            onChange={(e) => setForm({ ...form, provider: e.target.value })}
          />
          <input
            className={inputClass}
            placeholder={t('admin.llm.modelName')}
            value={form.modelName}
            onChange={(e) => setForm({ ...form, modelName: e.target.value })}
          />
          <input
            className={inputClass}
            type="password"
            placeholder={t('admin.llm.apiKey')}
            value={form.apiKey}
            onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
          />
          <div className="flex gap-2">
            <input
              className={inputClass}
              placeholder={t('admin.llm.baseUrl')}
              value={form.baseUrl}
              onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
            />
            <button
              type="button"
              className={primaryButtonClass}
              onClick={handleCreateProvider}
              disabled={busy || !form.provider.trim() || !form.modelName.trim()}
            >
              {t('admin.common.add')}
            </button>
          </div>
        </div>
      </Card>

      <Card title={t('admin.llm.logsTitle')}>
        <div className="mb-4 flex flex-wrap gap-2">
          <input
            className={`${inputClass} max-w-40`}
            placeholder={t('admin.llm.filterAgentKey')}
            value={agentKey}
            onChange={(e) => {
              setPage(1);
              setAgentKey(e.target.value);
            }}
          />
          <select
            className={`${inputClass} max-w-40`}
            value={cacheHit}
            onChange={(e) => {
              setPage(1);
              setCacheHit(e.target.value as '' | 'true' | 'false');
            }}
          >
            <option value="">{t('admin.llm.filterAll')}</option>
            <option value="true">{t('admin.llm.filterCacheHit')}</option>
            <option value="false">{t('admin.llm.filterRealCall')}</option>
          </select>
        </div>

        {!logs ? (
          <Loading />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-neutral-100 text-left text-xs text-neutral-400">
                    <th className="py-2 pr-3">{t('admin.llm.colTime')}</th>
                    <th className="py-2 pr-3">{t('admin.llm.colAgent')}</th>
                    <th className="py-2 pr-3">{t('admin.llm.colCache')}</th>
                    <th className="py-2 pr-3">{t('admin.llm.colLatency')}</th>
                    <th className="py-2 pr-3">{t('admin.llm.colTokens')}</th>
                    <th className="py-2 pr-3">{t('admin.llm.colStatus')}</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.items.map((log) => (
                    <tr key={log.id} className="border-b border-neutral-50">
                      <td className="py-2 pr-3 text-xs text-neutral-500">{dateFormatter.format(new Date(log.createdAt))}</td>
                      <td className="py-2 pr-3 font-medium text-neutral-700">{log.agentKey}</td>
                      <td className="py-2 pr-3">
                        {log.cacheHit ? (
                          <span className="rounded-full bg-green-50 px-2 py-0.5 text-xs text-green-700">
                            {t('admin.llm.cacheHit')}
                          </span>
                        ) : (
                          <span className="text-xs text-neutral-400">{t('admin.llm.realCall')}</span>
                        )}
                      </td>
                      <td className="py-2 pr-3 text-neutral-600">{log.latencyMs} ms</td>
                      <td className="py-2 pr-3 text-xs text-neutral-500">
                        {log.promptTokens} / {log.completionTokens}
                      </td>
                      <td className="py-2 pr-3">
                        <span className={`text-xs ${log.status === 'SUCCESS' ? 'text-green-600' : 'text-red-600'}`}>
                          {log.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4 flex items-center justify-between text-sm text-neutral-500">
              <span>{t('admin.llm.totalCalls', { count: logs.total })}</span>
              <div className="flex gap-2">
                <button type="button" className={secondaryButtonClass} disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                  {t('admin.common.prevPage')}
                </button>
                <span className="px-2 py-2">{t('admin.common.pageIndicator', { page, total: totalPages })}</span>
                <button
                  type="button"
                  className={secondaryButtonClass}
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  {t('admin.common.nextPage')}
                </button>
              </div>
            </div>
          </>
        )}
      </Card>
    </>
  );
}
