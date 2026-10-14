import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  batchDeleteLlmLogs,
  deleteAllLlmLogs,
  fetchLlmLogDetail,
  fetchLlmLogs,
  type LlmLogDetail,
  type LlmLogEntry,
} from '../../lib/admin';
import {
  Card,
  DotBadge,
  EmptyState,
  ErrorBanner,
  PageHeader,
  Skeleton,
  dangerButtonSmClass,
  inputClass,
  secondaryButtonSmClass,
  tdClass,
  thClass,
  trClass,
} from './ui';

/**
 * LLM 调用日志页（POLA-68-3，§8 /admin/llm-logs）：
 * 独立菜单呈现调用审计 —— 用户维度查询（username 模糊筛选）、
 * 每条记录可点开详情 Dialog（输入/输出全量展示，JSON 自动格式化缩进）。
 * POLA-74：状态口径三分（SUCCESS 绿 / ERROR 红 / FALLBACK 琥珀），
 * 列表与详情展示实际调用的供应商 / 模型。
 * POLA-84-4：复选框选中 + 删除选中 / 删除所有（所有用户，强确认）。
 */

const PAGE_SIZE = 15;

/** 状态徽标配色：SUCCESS 绿 / ERROR 红 / FALLBACK 琥珀（POLA-74 三色口径）。 */
function statusColorClass(status: string): string {
  if (status === 'SUCCESS') return 'text-success';
  if (status === 'ERROR') return 'text-destructive';
  return 'text-warning';
}

/** JSON 可解析则格式化缩进展示，否则原样文本返回。 */
function prettyJson(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

export default function AdminLlmLogsPage() {
  const { t, i18n } = useTranslation();
  const [logs, setLogs] = useState<{ items: LlmLogEntry[]; total: number } | null>(null);
  const [error, setError] = useState<unknown>(null);

  // 过滤条件
  const [agentKey, setAgentKey] = useState('');
  const [username, setUsername] = useState('');
  const [cacheHit, setCacheHit] = useState<'' | 'true' | 'false'>('');
  const [status, setStatus] = useState<'' | 'SUCCESS' | 'ERROR' | 'FALLBACK'>('');
  const [page, setPage] = useState(1);

  // 详情 Dialog
  const [detail, setDetail] = useState<LlmLogDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // 删除选中 / 删除所有（POLA-84-4）
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [deleting, setDeleting] = useState(false);

  const dateFormatter = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { dateStyle: 'short', timeStyle: 'medium' }),
    [i18n.language],
  );

  const reloadLogs = useCallback(async () => {
    try {
      const res = await fetchLlmLogs({
        agentKey: agentKey || undefined,
        username: username || undefined,
        cacheHit: cacheHit === '' ? undefined : cacheHit === 'true',
        status: status || undefined,
        page,
        limit: PAGE_SIZE,
      });
      setLogs(res);
      setError(null);
    } catch (err) {
      setError(err);
    }
  }, [agentKey, username, cacheHit, status, page]);

  useEffect(() => {
    void reloadLogs();
  }, [reloadLogs]);

  async function openDetail(id: number) {
    setDetailLoading(true);
    try {
      setDetail(await fetchLlmLogDetail(id));
      setError(null);
    } catch (err) {
      setError(err);
    } finally {
      setDetailLoading(false);
    }
  }

  function closeDetail() {
    if (!detailLoading) setDetail(null);
  }

  // 选中集合（POLA-84-4）：行 checkbox + 表头全选（仅当前页）
  const pageIds = useMemo(() => logs?.items.map((l) => l.id) ?? [], [logs]);
  const allOnPageSelected = pageIds.length > 0 && pageIds.every((id) => selectedIds.has(id));

  function toggleSelectAllOnPage() {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allOnPageSelected) {
        for (const id of pageIds) next.delete(id);
      } else {
        for (const id of pageIds) next.add(id);
      }
      return next;
    });
  }

  function toggleSelect(id: number) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  /** 删除成功后：清空选中、回到第一页刷新（页码变化由 useEffect 触发 reload）。 */
  function refreshAfterDelete() {
    setSelectedIds(new Set());
    if (page === 1) {
      void reloadLogs();
    } else {
      setPage(1);
    }
  }

  async function handleDeleteSelected() {
    if (selectedIds.size === 0 || deleting) return;
    if (!window.confirm(t('admin.llmLogs.confirmDeleteSelected', { count: selectedIds.size }))) return;
    setDeleting(true);
    try {
      await batchDeleteLlmLogs([...selectedIds]);
      refreshAfterDelete();
    } catch (err) {
      setError(err);
    } finally {
      setDeleting(false);
    }
  }

  // 强确认：文案明确提示将删除所有用户的日志，不可恢复
  async function handleDeleteAll() {
    if (deleting) return;
    if (!window.confirm(t('admin.llmLogs.confirmDeleteAll'))) return;
    setDeleting(true);
    try {
      await deleteAllLlmLogs();
      refreshAfterDelete();
    } catch (err) {
      setError(err);
    } finally {
      setDeleting(false);
    }
  }

  const totalPages = logs ? Math.max(1, Math.ceil(logs.total / PAGE_SIZE)) : 1;

  return (
    <>
      <PageHeader sticky title={t('admin.nav.llmLogs')} description={t('admin.llmLogs.description')} />

      {error !== null && <ErrorBanner error={error} />}

      <Card>
        <div className="mb-3 flex flex-wrap gap-2">
          <input
            className={`${inputClass} max-w-40`}
            placeholder={t('admin.llmLogs.filterAgentKey')}
            value={agentKey}
            onChange={(e) => {
              setPage(1);
              setAgentKey(e.target.value);
            }}
          />
          <input
            className={`${inputClass} max-w-40`}
            placeholder={t('admin.llmLogs.filterUsername')}
            value={username}
            onChange={(e) => {
              setPage(1);
              setUsername(e.target.value);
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
            <option value="">{t('admin.llmLogs.filterAll')}</option>
            <option value="true">{t('admin.llmLogs.filterCacheHit')}</option>
            <option value="false">{t('admin.llmLogs.filterRealCall')}</option>
          </select>
          <select
            className={`${inputClass} max-w-36`}
            value={status}
            onChange={(e) => {
              setPage(1);
              setStatus(e.target.value as '' | 'SUCCESS' | 'ERROR' | 'FALLBACK');
            }}
          >
            <option value="">{t('admin.llmLogs.filterAllStatus')}</option>
            <option value="SUCCESS">{t('admin.llmLogs.statusSuccess')}</option>
            <option value="ERROR">{t('admin.llmLogs.statusError')}</option>
            <option value="FALLBACK">{t('admin.llmLogs.statusFallback')}</option>
          </select>
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              className={dangerButtonSmClass}
              disabled={selectedIds.size === 0 || deleting}
              onClick={() => void handleDeleteSelected()}
            >
              {t('admin.llmLogs.deleteSelected')}
            </button>
            <button
              type="button"
              className={dangerButtonSmClass}
              disabled={(logs?.total ?? 0) === 0 || deleting}
              onClick={() => void handleDeleteAll()}
            >
              {t('admin.llmLogs.deleteAll')}
            </button>
          </div>
        </div>

        {!logs ? (
          <Skeleton rows={6} />
        ) : logs.items.length === 0 ? (
          <EmptyState>{t('admin.llmLogs.noLogs')}</EmptyState>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-border-soft">
                    <th className={thClass}>
                      <input
                        type="checkbox"
                        aria-label={t('admin.llmLogs.selectAllOnPage')}
                        checked={allOnPageSelected}
                        onChange={toggleSelectAllOnPage}
                      />
                    </th>
                    <th className={thClass}>{t('admin.llmLogs.colTime')}</th>
                    <th className={thClass}>{t('admin.llmLogs.colAgent')}</th>
                    <th className={thClass}>{t('admin.llmLogs.colUser')}</th>
                    <th className={thClass}>{t('admin.llmLogs.colProvider')}</th>
                    <th className={thClass}>{t('admin.llmLogs.colModel')}</th>
                    <th className={thClass}>{t('admin.llmLogs.colCache')}</th>
                    <th className={thClass}>{t('admin.llmLogs.colTokens')}</th>
                    <th className={thClass}>{t('admin.llmLogs.colLatency')}</th>
                    <th className={thClass}>{t('admin.llmLogs.colStatus')}</th>
                    <th className={thClass} />
                  </tr>
                </thead>
                <tbody>
                  {logs.items.map((log) => (
                    <tr key={log.id} className={trClass}>
                      <td className={tdClass}>
                        <input
                          type="checkbox"
                          aria-label={t('admin.llmLogs.selectRow')}
                          checked={selectedIds.has(log.id)}
                          onChange={() => toggleSelect(log.id)}
                        />
                      </td>
                      <td className={`${tdClass} text-xs text-muted-foreground`}>
                        {dateFormatter.format(new Date(log.createdAt))}
                      </td>
                      <td className={`${tdClass} font-medium text-foreground-secondary`}>{log.agentKey}</td>
                      <td className={`${tdClass} text-foreground-tertiary`}>
                        {log.username ?? <span className="text-xs text-foreground-faint">{t('admin.llmLogs.noUser')}</span>}
                      </td>
                      <td className={`${tdClass} text-xs text-foreground-tertiary`}>
                        {log.providerName ?? <span className="text-foreground-faint">—</span>}
                      </td>
                      <td className={`${tdClass} text-xs text-foreground-tertiary`}>
                        {log.modelName ?? <span className="text-foreground-faint">—</span>}
                      </td>
                      <td className={tdClass}>
                        {log.cacheHit ? (
                          <DotBadge tone="green">{t('admin.llmLogs.cacheHit')}</DotBadge>
                        ) : (
                          <span className="text-xs text-foreground-faint">{t('admin.llmLogs.realCall')}</span>
                        )}
                      </td>
                      <td className={`${tdClass} text-xs text-muted-foreground`}>
                        {log.promptTokens} / {log.completionTokens}
                      </td>
                      <td className={`${tdClass} text-foreground-tertiary`}>{log.latencyMs} ms</td>
                      <td className={tdClass}>
                        <span className={`text-xs font-medium ${statusColorClass(log.status)}`}>{log.status}</span>
                      </td>
                      <td className={`${tdClass} text-right`}>
                        <button
                          type="button"
                          className={secondaryButtonSmClass}
                          onClick={() => void openDetail(log.id)}
                        >
                          {t('admin.llmLogs.viewDetail')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-3 flex items-center justify-between text-[13px] text-muted-foreground">
              <span>{t('admin.llmLogs.totalCalls', { count: logs.total })}</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className={secondaryButtonSmClass}
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                >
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

      {/* 详情 Dialog：元数据 + 输入/输出（JSON 自动格式化，等宽可滚动） */}
      {detail !== null && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-overlay-strong/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={t('admin.llmLogs.detailTitle')}
          onClick={closeDetail}
        >
          <div
            className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-card shadow-soft"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-border-soft px-5 py-3">
              <h2 className="text-base font-bold text-foreground">{t('admin.llmLogs.detailTitle')}</h2>
              <button type="button" className={secondaryButtonSmClass} onClick={closeDetail}>
                {t('admin.llmLogs.close')}
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
                <div>
                  <dt className="text-xs uppercase tracking-wide text-foreground-faint">{t('admin.llmLogs.colAgent')}</dt>
                  <dd className="text-sm font-medium text-foreground-secondary">{detail.agentKey}</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-wide text-foreground-faint">{t('admin.llmLogs.colUser')}</dt>
                  <dd className="text-sm text-foreground-secondary">
                    {detail.username ?? t('admin.llmLogs.noUser')}
                    {detail.email ? ` (${detail.email})` : ''}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-wide text-foreground-faint">{t('admin.llmLogs.colTime')}</dt>
                  <dd className="text-sm text-foreground-secondary">{dateFormatter.format(new Date(detail.createdAt))}</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-wide text-foreground-faint">{t('admin.llmLogs.colProvider')}</dt>
                  <dd className="text-sm text-foreground-secondary">{detail.providerName ?? '—'}</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-wide text-foreground-faint">{t('admin.llmLogs.colModel')}</dt>
                  <dd className="text-sm text-foreground-secondary">{detail.modelName ?? '—'}</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-wide text-foreground-faint">{t('admin.llmLogs.colTokens')}</dt>
                  <dd className="text-sm text-foreground-secondary">
                    {t('admin.llmLogs.tokenSplit', {
                      prompt: detail.promptTokens,
                      completion: detail.completionTokens,
                    })}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-wide text-foreground-faint">{t('admin.llmLogs.colLatency')}</dt>
                  <dd className="text-sm text-foreground-secondary">{detail.latencyMs} ms</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-wide text-foreground-faint">{t('admin.llmLogs.colStatus')}</dt>
                  <dd className={`text-sm ${statusColorClass(detail.status)}`}>
                    {detail.status}
                    {detail.cacheHit ? ` · ${t('admin.llmLogs.cacheHit')}` : ''}
                  </dd>
                </div>
                {detail.errorMessage && (
                  <div className="sm:col-span-2">
                    <dt className="text-xs uppercase tracking-wide text-foreground-faint">
                      {t('admin.llmLogs.colErrorMessage')}
                    </dt>
                    <dd className="text-sm text-destructive">{detail.errorMessage}</dd>
                  </div>
                )}
              </dl>

              <h3 className="mt-4 text-sm font-bold text-foreground">{t('admin.llmLogs.detailPrompt')}</h3>
              <pre className="mt-1 max-h-60 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs leading-relaxed text-foreground-secondary">
                {prettyJson(detail.requestPrompt)}
              </pre>

              <h3 className="mt-4 text-sm font-bold text-foreground">{t('admin.llmLogs.detailResponse')}</h3>
              <pre className="mt-1 max-h-60 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs leading-relaxed text-foreground-secondary">
                {prettyJson(detail.responseBody)}
              </pre>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
