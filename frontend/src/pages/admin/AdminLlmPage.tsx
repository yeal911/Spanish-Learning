import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  createLlmProvider,
  fetchLlmCostReport,
  fetchLlmLogs,
  fetchLlmProviders,
  updateLlmProvider,
  type LlmApiFormat,
  type LlmCostReport,
  type LlmLogEntry,
  type LlmProvider,
} from '../../lib/admin';
import {
  Card,
  DotBadge,
  EmptyState,
  ErrorBanner,
  PageHeader,
  Skeleton,
  StatCard,
  SuccessNotice,
  inputClass,
  primaryButtonClass,
  secondaryButtonSmClass,
  tdClass,
  thClass,
  trClass,
} from './ui';

/**
 * LLM 供应商与调用日志页（§8 /admin/llm）：
 * 供应商 CRUD（API Key 脱敏展示、留空不改）+ 调用日志审计
 * （分页、agentKey / cacheHit 过滤 —— 缓存命中率即 §7 监控口径）
 * + 成本报表（Token 支出分析、缓存节省统计、报错率告警，§7）。
 */

const PAGE_SIZE = 15;

export default function AdminLlmPage() {
  const { t, i18n } = useTranslation();
  const [providers, setProviders] = useState<LlmProvider[] | null>(null);
  const [logs, setLogs] = useState<{ items: LlmLogEntry[]; total: number } | null>(null);
  const [costReport, setCostReport] = useState<LlmCostReport | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // 供应商新建表单（apiFormat：POLA-69 双格式，缺省 OpenAI 兼容）
  const [form, setForm] = useState<{
    provider: string;
    modelName: string;
    apiKey: string;
    baseUrl: string;
    apiFormat: LlmApiFormat;
  }>({ provider: '', modelName: '', apiKey: '', baseUrl: '', apiFormat: 'openai_compatible' });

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

  const reloadCostReport = useCallback(async () => {
    try {
      setCostReport(await fetchLlmCostReport(30));
    } catch (err) {
      setError(err);
    }
  }, []);

  useEffect(() => {
    void reloadProviders();
  }, [reloadProviders]);

  useEffect(() => {
    void reloadLogs();
  }, [reloadLogs]);

  useEffect(() => {
    void reloadCostReport();
  }, [reloadCostReport]);

  async function handleCreateProvider() {
    setBusy(true);
    setNotice(null);
    try {
      await createLlmProvider({
        provider: form.provider.trim(),
        modelName: form.modelName.trim(),
        apiKey: form.apiKey || undefined,
        baseUrl: form.baseUrl || undefined,
        apiFormat: form.apiFormat,
      });
      setNotice(t('admin.llm.providerCreated'));
      setForm({ provider: '', modelName: '', apiKey: '', baseUrl: '', apiFormat: 'openai_compatible' });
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

  const percentFormatter = useMemo(
    () => new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 1 }),
    [i18n.language],
  );
  const numberFormatter = useMemo(() => new Intl.NumberFormat(i18n.language), [i18n.language]);

  return (
    <>
      <PageHeader sticky title={t('admin.nav.llm')} description={t('admin.llm.description')} />

      {error !== null && <ErrorBanner error={error} />}
      {notice && <div className="mb-3"><SuccessNotice message={notice} /></div>}

      <Card title={t('admin.llm.providersTitle')}>
        {!providers ? (
          <Skeleton rows={3} />
        ) : providers.length === 0 ? (
          <EmptyState>{t('admin.llm.noProviders')}</EmptyState>
        ) : (
          <ul className="divide-y divide-neutral-100">
            {providers.map((p) => (
              <li key={p.id} className="flex items-center gap-3 py-2 hover:bg-neutral-50">
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 truncate text-sm font-medium text-neutral-800">
                    {p.provider} · {p.modelName}
                    <DotBadge>
                      {t(
                        p.apiFormat === 'anthropic'
                          ? 'admin.llm.apiFormatAnthropic'
                          : 'admin.llm.apiFormatOpenai',
                      )}
                    </DotBadge>
                    {!p.isActive && <DotBadge>{t('admin.llm.inactive')}</DotBadge>}
                  </p>
                  <p className="truncate text-xs text-neutral-400">
                    {p.hasApiKey
                      ? t('admin.llm.keyConfigured', { masked: p.maskedApiKey })
                      : t('admin.llm.keyMissing')}
                  </p>
                </div>
                <button type="button" className={secondaryButtonSmClass} onClick={() => toggleActive(p)} disabled={busy}>
                  {p.isActive ? t('admin.llm.disable') : t('admin.llm.enable')}
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="mt-3 grid gap-3 border-t border-neutral-100 pt-3 md:grid-cols-2">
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
          <select
            className={inputClass}
            aria-label={t('admin.llm.apiFormat')}
            value={form.apiFormat}
            onChange={(e) => setForm({ ...form, apiFormat: e.target.value as LlmApiFormat })}
          >
            <option value="openai_compatible">{t('admin.llm.apiFormatOpenai')}</option>
            <option value="anthropic">{t('admin.llm.apiFormatAnthropic')}</option>
          </select>
          <div className="flex gap-2">
            <input
              className={inputClass}
              placeholder={
                form.apiFormat === 'anthropic'
                  ? t('admin.llm.baseUrlPlaceholderAnthropic')
                  : t('admin.llm.baseUrl')
              }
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

      <Card title={t('admin.llm.costReportTitle')}>
        {!costReport ? (
          <Skeleton rows={4} />
        ) : (
          <>
            {costReport.totals.errorRateAlert && (
              <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-600">
                {t('admin.llm.errorRateAlert', {
                  rate: percentFormatter.format(costReport.totals.errorRate),
                })}
              </p>
            )}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard
                label={t('admin.llm.statTotalTokens')}
                value={numberFormatter.format(costReport.totals.totalTokens)}
                hint={t('admin.llm.statTokenSplit', {
                  prompt: numberFormatter.format(costReport.totals.promptTokens),
                  completion: numberFormatter.format(costReport.totals.completionTokens),
                })}
              />
              <StatCard
                label={t('admin.llm.statCacheHitRate')}
                value={<span className="text-green-700">{percentFormatter.format(costReport.totals.cacheHitRate)}</span>}
                hint={t('admin.llm.statCacheCounts', {
                  hits: numberFormatter.format(costReport.totals.cacheHits),
                  real: numberFormatter.format(costReport.totals.realCalls),
                })}
              />
              <StatCard
                label={t('admin.llm.statSavedTokens')}
                value={<span className="text-brand-600">{numberFormatter.format(costReport.totals.estimatedSavedTokens)}</span>}
                hint={t('admin.llm.statSavedHint')}
              />
              <StatCard
                label={t('admin.llm.statErrorRate')}
                value={
                  <span className={costReport.totals.errorRateAlert ? 'text-red-600' : ''}>
                    {percentFormatter.format(costReport.totals.errorRate)}
                  </span>
                }
                hint={t('admin.llm.statErrorCounts', {
                  errors: numberFormatter.format(costReport.totals.errors),
                  real: numberFormatter.format(costReport.totals.realCalls),
                })}
              />
            </div>

            <div className="mt-4 overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-neutral-100">
                    <th className={thClass}>{t('admin.llm.colAgent')}</th>
                    <th className={thClass}>{t('admin.llm.costColCalls')}</th>
                    <th className={thClass}>{t('admin.llm.costColCacheHits')}</th>
                    <th className={thClass}>{t('admin.llm.colTokens')}</th>
                    <th className={thClass}>{t('admin.llm.costColErrorRate')}</th>
                  </tr>
                </thead>
                <tbody>
                  {costReport.byAgent.map((row) => (
                    <tr key={row.agentKey} className={trClass}>
                      <td className={`${tdClass} font-medium text-neutral-700`}>{row.agentKey}</td>
                      <td className={`${tdClass} text-neutral-600`}>
                        {numberFormatter.format(row.realCalls)}
                      </td>
                      <td className={`${tdClass} text-green-700`}>
                        {numberFormatter.format(row.cacheHits)}
                      </td>
                      <td className={`${tdClass} text-neutral-600`}>
                        {numberFormatter.format(row.totalTokens)}
                      </td>
                      <td
                        className={`${tdClass} ${
                          row.realCalls > 0 && row.errorRate > 0.05 ? 'text-red-600' : 'text-neutral-500'
                        }`}
                      >
                        {percentFormatter.format(row.errorRate)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-xs text-neutral-400">
              {t('admin.llm.costReportWindow', { days: costReport.days })}
            </p>
          </>
        )}
      </Card>

      <Card title={t('admin.llm.logsTitle')}>
        <div className="mb-3 flex flex-wrap gap-2">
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
          <Skeleton rows={6} />
        ) : logs.items.length === 0 ? (
          <EmptyState>{t('admin.llm.noLogs')}</EmptyState>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-neutral-100">
                    <th className={thClass}>{t('admin.llm.colTime')}</th>
                    <th className={thClass}>{t('admin.llm.colAgent')}</th>
                    <th className={thClass}>{t('admin.llm.colCache')}</th>
                    <th className={thClass}>{t('admin.llm.colLatency')}</th>
                    <th className={thClass}>{t('admin.llm.colTokens')}</th>
                    <th className={thClass}>{t('admin.llm.colStatus')}</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.items.map((log) => (
                    <tr key={log.id} className={trClass}>
                      <td className={`${tdClass} text-xs text-neutral-500`}>{dateFormatter.format(new Date(log.createdAt))}</td>
                      <td className={`${tdClass} font-medium text-neutral-700`}>{log.agentKey}</td>
                      <td className={tdClass}>
                        {log.cacheHit ? (
                          <DotBadge tone="green">{t('admin.llm.cacheHit')}</DotBadge>
                        ) : (
                          <span className="text-xs text-neutral-400">{t('admin.llm.realCall')}</span>
                        )}
                      </td>
                      <td className={`${tdClass} text-neutral-600`}>{log.latencyMs} ms</td>
                      <td className={`${tdClass} text-xs text-neutral-500`}>
                        {log.promptTokens} / {log.completionTokens}
                      </td>
                      <td className={tdClass}>
                        <span className={`text-xs ${log.status === 'SUCCESS' ? 'text-green-600' : 'text-red-600'}`}>
                          {log.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-3 flex items-center justify-between text-[13px] text-neutral-500">
              <span>{t('admin.llm.totalCalls', { count: logs.total })}</span>
              <div className="flex items-center gap-2">
                <button type="button" className={secondaryButtonSmClass} disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                  {t('admin.common.prevPage')}
                </button>
                <span>{t('admin.common.pageIndicator', { page, total: totalPages })}</span>
                <button
                  type="button"
                  className={secondaryButtonSmClass}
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
