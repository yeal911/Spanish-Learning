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
import { DotBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { SectionCard } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorBanner } from '@/components/ui/error-banner';
import { Input, inputClass } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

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

  // 删除选中 / 删除所有（POLA-84-4）：shadcn Dialog 强确认
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [deleting, setDeleting] = useState(false);
  const [confirmTarget, setConfirmTarget] = useState<'selected' | 'all' | null>(null);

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

  /** 确认弹窗提交：按目标执行删除，成功后关弹窗并刷新。 */
  async function handleConfirmDelete() {
    if (confirmTarget === null || deleting) return;
    setDeleting(true);
    try {
      if (confirmTarget === 'selected') {
        await batchDeleteLlmLogs([...selectedIds]);
      } else {
        await deleteAllLlmLogs();
      }
      setConfirmTarget(null);
      refreshAfterDelete();
    } catch (err) {
      setError(err);
      setConfirmTarget(null);
    } finally {
      setDeleting(false);
    }
  }

  const totalPages = logs ? Math.max(1, Math.ceil(logs.total / PAGE_SIZE)) : 1;

  return (
    <>
      <PageHeader sticky title={t('admin.nav.llmLogs')} description={t('admin.llmLogs.description')} />

      {error !== null && <ErrorBanner error={error} />}

      <SectionCard>
        <div className="mb-3 flex flex-wrap gap-2">
          <Input
            className="max-w-40"
            placeholder={t('admin.llmLogs.filterAgentKey')}
            value={agentKey}
            onChange={(e) => {
              setPage(1);
              setAgentKey(e.target.value);
            }}
          />
          <Input
            className="max-w-40"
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
            <Button
              type="button"
              variant="danger" size="sm"
              disabled={selectedIds.size === 0 || deleting}
              onClick={() => setConfirmTarget('selected')}
            >
              {t('admin.llmLogs.deleteSelected')}
            </Button>
            <Button
              type="button"
              variant="danger" size="sm"
              disabled={(logs?.total ?? 0) === 0 || deleting}
              onClick={() => setConfirmTarget('all')}
            >
              {t('admin.llmLogs.deleteAll')}
            </Button>
          </div>
        </div>

        {!logs ? (
          <Skeleton rows={6} />
        ) : logs.items.length === 0 ? (
          <EmptyState>{t('admin.llmLogs.noLogs')}</EmptyState>
        ) : (
          <>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>
                      <input
                        type="checkbox"
                        aria-label={t('admin.llmLogs.selectAllOnPage')}
                        checked={allOnPageSelected}
                        onChange={toggleSelectAllOnPage}
                      />
                    </TableHead>
                    <TableHead>{t('admin.llmLogs.colTime')}</TableHead>
                    <TableHead>{t('admin.llmLogs.colAgent')}</TableHead>
                    <TableHead>{t('admin.llmLogs.colUser')}</TableHead>
                    <TableHead>{t('admin.llmLogs.colProvider')}</TableHead>
                    <TableHead>{t('admin.llmLogs.colModel')}</TableHead>
                    <TableHead>{t('admin.llmLogs.colCache')}</TableHead>
                    <TableHead>{t('admin.llmLogs.colTokens')}</TableHead>
                    <TableHead>{t('admin.llmLogs.colLatency')}</TableHead>
                    <TableHead>{t('admin.llmLogs.colStatus')}</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {logs.items.map((log) => (
                    <TableRow key={log.id}>
                      <TableCell>
                        <input
                          type="checkbox"
                          aria-label={t('admin.llmLogs.selectRow')}
                          checked={selectedIds.has(log.id)}
                          onChange={() => toggleSelect(log.id)}
                        />
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {dateFormatter.format(new Date(log.createdAt))}
                      </TableCell>
                      <TableCell className="font-medium text-foreground-secondary">{log.agentKey}</TableCell>
                      <TableCell className="text-foreground-tertiary">
                        {log.username ?? <span className="text-xs text-foreground-faint">{t('admin.llmLogs.noUser')}</span>}
                      </TableCell>
                      <TableCell className="text-xs text-foreground-tertiary">
                        {log.providerName ?? <span className="text-foreground-faint">—</span>}
                      </TableCell>
                      <TableCell className="text-xs text-foreground-tertiary">
                        {log.modelName ?? <span className="text-foreground-faint">—</span>}
                      </TableCell>
                      <TableCell>
                        {log.cacheHit ? (
                          <DotBadge tone="green">{t('admin.llmLogs.cacheHit')}</DotBadge>
                        ) : (
                          <span className="text-xs text-foreground-faint">{t('admin.llmLogs.realCall')}</span>
                        )}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {log.promptTokens} / {log.completionTokens}
                      </TableCell>
                      <TableCell className="text-foreground-tertiary">{log.latencyMs} ms</TableCell>
                      <TableCell>
                        <span className={`text-xs font-medium ${statusColorClass(log.status)}`}>{log.status}</span>
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          type="button"
                          variant="secondary" size="sm"
                          onClick={() => void openDetail(log.id)}
                        >
                          {t('admin.llmLogs.viewDetail')}
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <div className="mt-3 flex items-center justify-between text-[13px] text-muted-foreground">
              <span>{t('admin.llmLogs.totalCalls', { count: logs.total })}</span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary" size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  {t('admin.common.prevPage')}
                </Button>
                <span>{t('admin.common.pageIndicator', { page, total: totalPages })}</span>
                <Button
                  type="button"
                  variant="secondary" size="sm"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  {t('admin.common.nextPage')}
                </Button>
              </div>
            </div>
          </>
        )}
      </SectionCard>

      {/* 删除强确认 Dialog（POLA-84-4）：文案明确提示作用范围，不可恢复 */}
      <Dialog
        open={confirmTarget !== null}
        onOpenChange={(open) => {
          if (!open && !deleting) setConfirmTarget(null);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t('admin.llmLogs.deleteConfirmTitle')}</DialogTitle>
            <DialogDescription>
              {confirmTarget === 'selected'
                ? t('admin.llmLogs.confirmDeleteSelected', { count: selectedIds.size })
                : t('admin.llmLogs.confirmDeleteAll')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="secondary" disabled={deleting} onClick={() => setConfirmTarget(null)}>
              {t('common.cancel')}
            </Button>
            <Button type="button" variant="danger" disabled={deleting} onClick={() => void handleConfirmDelete()}>
              {t('common.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 详情 Dialog（shadcn Dialog）：元数据 + 输入/输出（JSON 自动格式化，等宽可滚动） */}
      <Dialog open={detail !== null} onOpenChange={(open) => !open && closeDetail()}>
        <DialogContent className="flex max-h-[85vh] w-full max-w-3xl flex-col gap-0 overflow-hidden p-0">
          <DialogHeader className="border-b border-border-soft px-5 py-3">
            <DialogTitle className="text-base font-bold">{t('admin.llmLogs.detailTitle')}</DialogTitle>
          </DialogHeader>
          {detail !== null && (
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
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
