import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  batchDeleteStudentLlmLogs,
  deleteAllStudentLlmLogs,
  fetchStudentLlmLogDetail,
  fetchStudentLlmLogs,
  type LlmLogStatus,
  type StudentLlmLogDetail,
  type StudentLlmLogEntry,
} from '../lib/student';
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
} from './admin/ui';

/**
 * 学生端 LLM 调用日志页（POLA-72-3，/llm-logs）：
 * 复用管理端 AdminLlmLogsPage 的表格/筛选模式 —— agentKey 与状态筛选、分页、
 * 状态徽标三色（SUCCESS 绿 / ERROR 红 / FALLBACK 琥珀）、cacheHit 标记。
 * 列表为本人日志的隐私裁剪版（无 requestPrompt / responseBody）；
 * POLA-72-6：每行可点开详情 Dialog（Prompt / 响应全文，按需全量拉取）。
 * errorMessage 以悬停提示展示（排障需要）。
 * POLA-84-4：复选框选中 + 删除选中 / 删除所有（仅本人日志，强确认）。
 */

const PAGE_SIZE = 15;

/** 状态徽标配色：SUCCESS 绿 / ERROR 红 / FALLBACK 琥珀（POLA-74 三色口径）。 */
function statusColorClass(status: LlmLogStatus): string {
  if (status === 'SUCCESS') return 'text-success';
  if (status === 'ERROR') return 'text-destructive';
  return 'text-warning';
}

function statusLabelKey(status: LlmLogStatus): string {
  if (status === 'SUCCESS') return 'student.llmLogs.statusSuccess';
  if (status === 'ERROR') return 'student.llmLogs.statusError';
  return 'student.llmLogs.statusFallback';
}

/** JSON 可解析则格式化缩进展示，否则原样文本返回。 */
function prettyJson(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

export default function StudentLlmLogsPage() {
  const { t, i18n } = useTranslation();
  const [logs, setLogs] = useState<{ items: StudentLlmLogEntry[]; total: number } | null>(null);
  const [error, setError] = useState<unknown>(null);

  // 过滤条件
  const [agentKey, setAgentKey] = useState('');
  const [status, setStatus] = useState<'' | LlmLogStatus>('');
  const [page, setPage] = useState(1);

  // 详情 Dialog（POLA-72-6：按需全量拉取，列表保持裁剪口径）
  const [detail, setDetail] = useState<StudentLlmLogDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // 删除选中 / 删除所有（POLA-84-4，仅本人日志）
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [deleting, setDeleting] = useState(false);

  const dateFormatter = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { dateStyle: 'short', timeStyle: 'medium' }),
    [i18n.language],
  );

  const reloadLogs = useCallback(async () => {
    try {
      const res = await fetchStudentLlmLogs({
        agentKey: agentKey || undefined,
        status: status || undefined,
        page,
        limit: PAGE_SIZE,
      });
      setLogs(res);
      setError(null);
    } catch (err) {
      setError(err);
    }
  }, [agentKey, status, page]);

  useEffect(() => {
    void reloadLogs();
  }, [reloadLogs]);

  async function openDetail(id: number) {
    setDetailLoading(true);
    try {
      setDetail(await fetchStudentLlmLogDetail(id));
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
    if (!window.confirm(t('student.llmLogs.confirmDeleteSelected', { count: selectedIds.size }))) return;
    setDeleting(true);
    try {
      await batchDeleteStudentLlmLogs([...selectedIds]);
      refreshAfterDelete();
    } catch (err) {
      setError(err);
    } finally {
      setDeleting(false);
    }
  }

  // 强确认：文案明确提示不可恢复（服务端只删本人日志）
  async function handleDeleteAll() {
    if (deleting) return;
    if (!window.confirm(t('student.llmLogs.confirmDeleteAll'))) return;
    setDeleting(true);
    try {
      await deleteAllStudentLlmLogs();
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
      <PageHeader sticky title={t('student.llmLogs.title')} description={t('student.llmLogs.description')} />

      {error !== null && <ErrorBanner error={error} />}

      <Card>
        <div className="mb-3 flex flex-wrap gap-2">
          <input
            className={`${inputClass} max-w-40`}
            placeholder={t('student.llmLogs.filterAgentKey')}
            value={agentKey}
            onChange={(e) => {
              setPage(1);
              setAgentKey(e.target.value);
            }}
          />
          <select
            className={`${inputClass} max-w-36`}
            value={status}
            onChange={(e) => {
              setPage(1);
              setStatus(e.target.value as '' | LlmLogStatus);
            }}
          >
            <option value="">{t('student.llmLogs.filterAllStatus')}</option>
            <option value="SUCCESS">{t('student.llmLogs.statusSuccess')}</option>
            <option value="ERROR">{t('student.llmLogs.statusError')}</option>
            <option value="FALLBACK">{t('student.llmLogs.statusFallback')}</option>
          </select>
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              className={dangerButtonSmClass}
              disabled={selectedIds.size === 0 || deleting}
              onClick={() => void handleDeleteSelected()}
            >
              {t('student.llmLogs.deleteSelected')}
            </button>
            <button
              type="button"
              className={dangerButtonSmClass}
              disabled={(logs?.total ?? 0) === 0 || deleting}
              onClick={() => void handleDeleteAll()}
            >
              {t('student.llmLogs.deleteAll')}
            </button>
          </div>
        </div>

        {!logs ? (
          <Skeleton rows={6} />
        ) : logs.items.length === 0 ? (
          <EmptyState>{t('student.llmLogs.empty')}</EmptyState>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-border-soft">
                    <th className={thClass}>
                      <input
                        type="checkbox"
                        aria-label={t('student.llmLogs.selectAllOnPage')}
                        checked={allOnPageSelected}
                        onChange={toggleSelectAllOnPage}
                      />
                    </th>
                    <th className={thClass}>{t('student.llmLogs.colTime')}</th>
                    <th className={thClass}>{t('student.llmLogs.colAgent')}</th>
                    <th className={thClass}>{t('student.llmLogs.colProvider')}</th>
                    <th className={thClass}>{t('student.llmLogs.colModel')}</th>
                    <th className={thClass}>{t('student.llmLogs.colTokens')}</th>
                    <th className={thClass}>{t('student.llmLogs.colLatency')}</th>
                    <th className={thClass}>{t('student.llmLogs.colStatus')}</th>
                    <th className={thClass} />
                  </tr>
                </thead>
                <tbody>
                  {logs.items.map((log) => (
                    <tr key={log.id} className={trClass}>
                      <td className={tdClass}>
                        <input
                          type="checkbox"
                          aria-label={t('student.llmLogs.selectRow')}
                          checked={selectedIds.has(log.id)}
                          onChange={() => toggleSelect(log.id)}
                        />
                      </td>
                      <td className={`${tdClass} text-xs text-muted-foreground`}>
                        {dateFormatter.format(new Date(log.createdAt))}
                      </td>
                      <td className={`${tdClass} font-medium text-foreground-secondary`}>{log.agentKey}</td>
                      <td className={`${tdClass} text-xs text-foreground-tertiary`}>
                        {log.providerName ?? <span className="text-foreground-faint">—</span>}
                      </td>
                      <td className={`${tdClass} text-xs text-foreground-tertiary`}>
                        {log.modelName ?? <span className="text-foreground-faint">—</span>}
                      </td>
                      <td className={`${tdClass} text-xs text-muted-foreground`}>
                        {log.promptTokens} / {log.completionTokens}
                      </td>
                      <td className={`${tdClass} text-foreground-tertiary`}>{log.latencyMs} ms</td>
                      <td className={tdClass}>
                        <div className="flex items-center gap-1.5">
                          {log.cacheHit && <DotBadge tone="green">{t('student.llmLogs.cacheHit')}</DotBadge>}
                          <span
                            className={`text-xs font-medium ${statusColorClass(log.status)}`}
                            // ERROR / FALLBACK 的排障信息以悬停提示展示（数据非文案，不走 i18n）
                            title={log.errorMessage ?? undefined}
                          >
                            {t(statusLabelKey(log.status))}
                          </span>
                        </div>
                      </td>
                      <td className={`${tdClass} text-right`}>
                        <button
                          type="button"
                          className={secondaryButtonSmClass}
                          onClick={() => void openDetail(log.id)}
                        >
                          {t('student.llmLogs.viewDetail')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-3 flex items-center justify-between text-[13px] text-muted-foreground">
              <span>{t('student.llmLogs.totalCalls', { count: logs.total })}</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className={secondaryButtonSmClass}
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  {t('student.llmLogs.prevPage')}
                </button>
                <span>{t('student.llmLogs.pageIndicator', { page, total: totalPages })}</span>
                <button
                  type="button"
                  className={secondaryButtonSmClass}
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  {t('student.llmLogs.nextPage')}
                </button>
              </div>
            </div>
          </>
        )}
      </Card>

      {/* 详情 Dialog：元数据 + Prompt / 响应全文（JSON 自动格式化，等宽可滚动） */}
      {detail !== null && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-overlay-strong/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={t('student.llmLogs.detailTitle')}
          onClick={closeDetail}
        >
          <div
            className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-card shadow-soft"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-border-soft px-5 py-3">
              <h2 className="text-base font-bold text-foreground">{t('student.llmLogs.detailTitle')}</h2>
              <button type="button" className={secondaryButtonSmClass} onClick={closeDetail}>
                {t('student.llmLogs.close')}
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
                <div>
                  <dt className="text-xs uppercase tracking-wide text-foreground-faint">{t('student.llmLogs.colAgent')}</dt>
                  <dd className="text-sm font-medium text-foreground-secondary">{detail.agentKey}</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-wide text-foreground-faint">{t('student.llmLogs.colTime')}</dt>
                  <dd className="text-sm text-foreground-secondary">{dateFormatter.format(new Date(detail.createdAt))}</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-wide text-foreground-faint">{t('student.llmLogs.colProvider')}</dt>
                  <dd className="text-sm text-foreground-secondary">{detail.providerName ?? '—'}</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-wide text-foreground-faint">{t('student.llmLogs.colModel')}</dt>
                  <dd className="text-sm text-foreground-secondary">{detail.modelName ?? '—'}</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-wide text-foreground-faint">{t('student.llmLogs.colTokens')}</dt>
                  <dd className="text-sm text-foreground-secondary">
                    {t('student.llmLogs.tokenSplit', {
                      prompt: detail.promptTokens,
                      completion: detail.completionTokens,
                    })}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-wide text-foreground-faint">{t('student.llmLogs.colLatency')}</dt>
                  <dd className="text-sm text-foreground-secondary">{detail.latencyMs} ms</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-wide text-foreground-faint">{t('student.llmLogs.colStatus')}</dt>
                  <dd className={`text-sm ${statusColorClass(detail.status)}`}>
                    {t(statusLabelKey(detail.status))}
                    {detail.cacheHit ? ` · ${t('student.llmLogs.cacheHit')}` : ''}
                  </dd>
                </div>
                {detail.errorMessage && (
                  <div className="sm:col-span-2">
                    <dt className="text-xs uppercase tracking-wide text-foreground-faint">
                      {t('student.llmLogs.colErrorMessage')}
                    </dt>
                    <dd className="text-sm text-destructive">{detail.errorMessage}</dd>
                  </div>
                )}
              </dl>

              <h3 className="mt-4 text-sm font-bold text-foreground">{t('student.llmLogs.requestPrompt')}</h3>
              <pre className="mt-1 max-h-60 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs leading-relaxed text-foreground-secondary">
                {prettyJson(detail.requestPrompt)}
              </pre>

              <h3 className="mt-4 text-sm font-bold text-foreground">{t('student.llmLogs.responseBody')}</h3>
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
