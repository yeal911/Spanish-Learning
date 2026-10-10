import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fetchStudentLlmLogs, type LlmLogStatus, type StudentLlmLogEntry } from '../lib/student';
import {
  Card,
  DotBadge,
  EmptyState,
  ErrorBanner,
  PageHeader,
  Skeleton,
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
 * 数据为本人日志的隐私裁剪版（无 requestPrompt / responseBody，故无详情 Dialog）；
 * errorMessage 以悬停提示展示（排障需要）。
 */

const PAGE_SIZE = 15;

/** 状态徽标配色：SUCCESS 绿 / ERROR 红 / FALLBACK 琥珀（POLA-74 三色口径）。 */
function statusColorClass(status: LlmLogStatus): string {
  if (status === 'SUCCESS') return 'text-green-600';
  if (status === 'ERROR') return 'text-red-600';
  return 'text-amber-600';
}

function statusLabelKey(status: LlmLogStatus): string {
  if (status === 'SUCCESS') return 'student.llmLogs.statusSuccess';
  if (status === 'ERROR') return 'student.llmLogs.statusError';
  return 'student.llmLogs.statusFallback';
}

export default function StudentLlmLogsPage() {
  const { t, i18n } = useTranslation();
  const [logs, setLogs] = useState<{ items: StudentLlmLogEntry[]; total: number } | null>(null);
  const [error, setError] = useState<unknown>(null);

  // 过滤条件
  const [agentKey, setAgentKey] = useState('');
  const [status, setStatus] = useState<'' | LlmLogStatus>('');
  const [page, setPage] = useState(1);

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
                  <tr className="border-b border-neutral-100">
                    <th className={thClass}>{t('student.llmLogs.colTime')}</th>
                    <th className={thClass}>{t('student.llmLogs.colAgent')}</th>
                    <th className={thClass}>{t('student.llmLogs.colProvider')}</th>
                    <th className={thClass}>{t('student.llmLogs.colModel')}</th>
                    <th className={thClass}>{t('student.llmLogs.colTokens')}</th>
                    <th className={thClass}>{t('student.llmLogs.colLatency')}</th>
                    <th className={thClass}>{t('student.llmLogs.colStatus')}</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.items.map((log) => (
                    <tr key={log.id} className={trClass}>
                      <td className={`${tdClass} text-xs text-neutral-500`}>
                        {dateFormatter.format(new Date(log.createdAt))}
                      </td>
                      <td className={`${tdClass} font-medium text-neutral-700`}>{log.agentKey}</td>
                      <td className={`${tdClass} text-xs text-neutral-600`}>
                        {log.providerName ?? <span className="text-neutral-400">—</span>}
                      </td>
                      <td className={`${tdClass} text-xs text-neutral-600`}>
                        {log.modelName ?? <span className="text-neutral-400">—</span>}
                      </td>
                      <td className={`${tdClass} text-xs text-neutral-500`}>
                        {log.promptTokens} / {log.completionTokens}
                      </td>
                      <td className={`${tdClass} text-neutral-600`}>{log.latencyMs} ms</td>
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
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-3 flex items-center justify-between text-[13px] text-neutral-500">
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
    </>
  );
}
