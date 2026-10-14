import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  createLlmProvider,
  fetchLlmCostReport,
  fetchLlmProviders,
  updateLlmProvider,
  type LlmApiFormat,
  type LlmCostReport,
  type LlmProvider,
} from '../../lib/admin';
import { DotBadge } from '@/components/ui/badge';
import { SectionCard } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorBanner } from '@/components/ui/error-banner';
import { inputClass } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { StatCard } from '@/components/ui/stat-card';
import { SuccessNotice } from '@/components/ui/success-notice';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

/**
 * LLM 供应商页（§8 /admin/llm）：
 * 供应商 CRUD（API Key 脱敏展示、留空不改）
 * + 成本报表（Token 支出分析、缓存节省统计、报错率告警，§7）。
 * 调用日志审计已拆分至独立页 /admin/llm-logs（POLA-68-3）。
 */

export default function AdminLlmPage() {
  const { t, i18n } = useTranslation();
  const [providers, setProviders] = useState<LlmProvider[] | null>(null);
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

  // 行内编辑态（POLA-73）：editingId 为当前编辑的供应商 id；apiKey 留空 → 不传 → 后端不覆盖
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editForm, setEditForm] = useState<{
    provider: string;
    modelName: string;
    apiKey: string;
    baseUrl: string;
    apiFormat: LlmApiFormat;
  }>({ provider: '', modelName: '', apiKey: '', baseUrl: '', apiFormat: 'openai_compatible' });

  const reloadProviders = useCallback(async () => {
    try {
      const res = await fetchLlmProviders();
      setProviders(res.providers);
    } catch (err) {
      setError(err);
    }
  }, []);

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

  function startEdit(p: LlmProvider) {
    setEditingId(p.id);
    setEditForm({
      provider: p.provider,
      modelName: p.modelName,
      apiKey: '',
      baseUrl: p.baseUrl ?? '',
      apiFormat: p.apiFormat,
    });
  }

  async function handleSaveEdit(p: LlmProvider) {
    setBusy(true);
    setNotice(null);
    try {
      await updateLlmProvider(p.id, {
        provider: editForm.provider.trim(),
        modelName: editForm.modelName.trim(),
        baseUrl: editForm.baseUrl.trim() || undefined,
        apiFormat: editForm.apiFormat,
        // 留空不传：后端对缺省/空串 apiKey 不覆盖既有 Key
        apiKey: editForm.apiKey.trim() || undefined,
      });
      setNotice(t('admin.llm.providerUpdated'));
      setEditingId(null);
      await reloadProviders();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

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

      <SectionCard title={t('admin.llm.providersTitle')}>
        {!providers ? (
          <Skeleton rows={3} />
        ) : providers.length === 0 ? (
          <EmptyState>{t('admin.llm.noProviders')}</EmptyState>
        ) : (
          <ul className="divide-y divide-border-soft">
            {providers.map((p) => (
              <li key={p.id} className="py-2 hover:bg-muted">
                <div className="flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 truncate text-sm font-medium text-foreground">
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
                    <p className="truncate text-xs text-foreground-faint">
                      {p.hasApiKey
                        ? t('admin.llm.keyConfigured', { masked: p.maskedApiKey })
                        : t('admin.llm.keyMissing')}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="secondary" size="sm"
                    onClick={() => startEdit(p)}
                    disabled={busy}
                  >
                    {t('admin.llm.edit')}
                  </Button>
                  {/* 编辑态与启用/停用互斥：该行编辑中时禁用 toggle */}
                  <Button
                    type="button"
                    variant="secondary" size="sm"
                    onClick={() => toggleActive(p)}
                    disabled={busy || editingId === p.id}
                  >
                    {p.isActive ? t('admin.llm.disable') : t('admin.llm.enable')}
                  </Button>
                </div>
                {editingId === p.id && (
                  <div
                    className="mt-2 grid gap-3 rounded-lg bg-muted p-3 md:grid-cols-2"
                    aria-label={t('admin.llm.editProvider')}
                  >
                    <Input
                     
                      placeholder={t('admin.llm.providerName')}
                      value={editForm.provider}
                      onChange={(e) => setEditForm({ ...editForm, provider: e.target.value })}
                    />
                    <Input
                     
                      placeholder={t('admin.llm.modelName')}
                      value={editForm.modelName}
                      onChange={(e) => setEditForm({ ...editForm, modelName: e.target.value })}
                    />
                    <Input
                     
                      type="password"
                      placeholder={t('admin.llm.apiKeyKeepHint')}
                      value={editForm.apiKey}
                      onChange={(e) => setEditForm({ ...editForm, apiKey: e.target.value })}
                    />
                    <select
                      className={inputClass}
                      aria-label={t('admin.llm.apiFormat')}
                      value={editForm.apiFormat}
                      onChange={(e) => setEditForm({ ...editForm, apiFormat: e.target.value as LlmApiFormat })}
                    >
                      <option value="openai_compatible">{t('admin.llm.apiFormatOpenai')}</option>
                      <option value="anthropic">{t('admin.llm.apiFormatAnthropic')}</option>
                    </select>
                    <div className="flex gap-2 md:col-span-2">
                      <Input
                       
                        placeholder={
                          editForm.apiFormat === 'anthropic'
                            ? t('admin.llm.baseUrlPlaceholderAnthropic')
                            : t('admin.llm.baseUrl')
                        }
                        value={editForm.baseUrl}
                        onChange={(e) => setEditForm({ ...editForm, baseUrl: e.target.value })}
                      />
                      <Button
                        type="button"
                       
                        onClick={() => handleSaveEdit(p)}
                        disabled={busy || !editForm.provider.trim() || !editForm.modelName.trim()}
                      >
                        {t('admin.llm.save')}
                      </Button>
                      <Button
                        type="button"
                        variant="secondary" size="sm"
                        onClick={() => setEditingId(null)}
                        disabled={busy}
                      >
                        {t('common.cancel')}
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}

        <div className="mt-3 grid gap-3 border-t border-border-soft pt-3 md:grid-cols-2">
          <Input
           
            placeholder={t('admin.llm.providerName')}
            value={form.provider}
            onChange={(e) => setForm({ ...form, provider: e.target.value })}
          />
          <Input
           
            placeholder={t('admin.llm.modelName')}
            value={form.modelName}
            onChange={(e) => setForm({ ...form, modelName: e.target.value })}
          />
          <Input
           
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
            <Input
             
              placeholder={
                form.apiFormat === 'anthropic'
                  ? t('admin.llm.baseUrlPlaceholderAnthropic')
                  : t('admin.llm.baseUrl')
              }
              value={form.baseUrl}
              onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
            />
            <Button
              type="button"
             
              onClick={handleCreateProvider}
              disabled={busy || !form.provider.trim() || !form.modelName.trim()}
            >
              {t('admin.common.add')}
            </Button>
          </div>
        </div>
      </SectionCard>

      <SectionCard title={t('admin.llm.costReportTitle')}>
        {!costReport ? (
          <Skeleton rows={4} />
        ) : (
          <>
            {costReport.totals.errorRateAlert && (
              <p className="mb-3 rounded-lg bg-destructive-50 px-3 py-2 text-sm font-medium text-destructive">
                {t('admin.llm.errorRateAlert', {
                  rate: percentFormatter.format(costReport.totals.errorRate),
                })}
              </p>
            )}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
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
                value={<span className="text-success-700">{percentFormatter.format(costReport.totals.cacheHitRate)}</span>}
                hint={t('admin.llm.statCacheCounts', {
                  hits: numberFormatter.format(costReport.totals.cacheHits),
                  real: numberFormatter.format(costReport.totals.realCalls),
                })}
              />
              <StatCard
                label={t('admin.llm.statSavedTokens')}
                value={<span className="text-primary">{numberFormatter.format(costReport.totals.estimatedSavedTokens)}</span>}
                hint={t('admin.llm.statSavedHint')}
              />
              <StatCard
                label={t('admin.llm.statErrorRate')}
                value={
                  <span className={costReport.totals.errorRateAlert ? 'text-destructive' : ''}>
                    {percentFormatter.format(costReport.totals.errorRate)}
                  </span>
                }
                hint={t('admin.llm.statErrorCounts', {
                  errors: numberFormatter.format(costReport.totals.errors),
                  real: numberFormatter.format(costReport.totals.realCalls),
                })}
              />
              <StatCard
                label={t('admin.llm.statFallbackRate')}
                value={<span className="text-warning">{percentFormatter.format(costReport.totals.fallbackRate)}</span>}
                hint={t('admin.llm.statFallbacks', {
                  fallbacks: numberFormatter.format(costReport.totals.fallbacks),
                  calls: numberFormatter.format(costReport.totals.calls),
                })}
              />
            </div>

            <div className="mt-4 overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('admin.llm.colAgent')}</TableHead>
                    <TableHead>{t('admin.llm.costColCalls')}</TableHead>
                    <TableHead>{t('admin.llm.costColCacheHits')}</TableHead>
                    <TableHead>{t('admin.llm.colTokens')}</TableHead>
                    <TableHead>{t('admin.llm.costColErrorRate')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {costReport.byAgent.map((row) => (
                    <TableRow key={row.agentKey}>
                      <TableCell className="font-medium text-foreground-secondary">{row.agentKey}</TableCell>
                      <TableCell className="text-foreground-tertiary">
                        {numberFormatter.format(row.realCalls)}
                      </TableCell>
                      <TableCell className="text-success-700">
                        {numberFormatter.format(row.cacheHits)}
                      </TableCell>
                      <TableCell className="text-foreground-tertiary">
                        {numberFormatter.format(row.totalTokens)}
                      </TableCell>
                      <TableCell
                        className="${
                          row.realCalls > 0 && row.errorRate > 0.05 ? 'text-destructive' : 'text-muted-foreground'
                        }"
                      >
                        {percentFormatter.format(row.errorRate)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <p className="mt-3 text-xs text-foreground-faint">
              {t('admin.llm.costReportWindow', { days: costReport.days })}
            </p>
          </>
        )}
      </SectionCard>
    </>
  );
}
