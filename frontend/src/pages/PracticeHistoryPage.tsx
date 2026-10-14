import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import {
  fetchArticlePracticeHistory,
  type ArticlePracticeHistoryItem,
} from '../lib/student';
import { SectionCard } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorBanner } from '@/components/ui/error-banner';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

/**
 * 练习记录列表（POLA-79-3，/practice-history）：
 * 本人全部每日文章练习，createdAt 倒序分页；行点击进入详情
 * /practice-history/:id。状态徽标 GENERATED 未完成（灰）/ GRADED 已完成（绿），
 * 未批改得分显示 —。日期展示走 Intl（ISO-8601 UTC 入参）。
 */

const PAGE_SIZE = 20;

/** 状态徽标：GRADED 绿 / GENERATED 灰。 */
function StatusBadge({ status }: { status: ArticlePracticeHistoryItem['status'] }) {
  const { t } = useTranslation();
  const graded = status === 'GRADED';
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
        graded ? 'bg-success-100 text-success-700' : 'bg-secondary text-muted-foreground'
      }`}
    >
      {t(graded ? 'student.practiceHistory.statusGraded' : 'student.practiceHistory.statusGenerated')}
    </span>
  );
}

export default function PracticeHistoryPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [history, setHistory] = useState<{ items: ArticlePracticeHistoryItem[]; total: number } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [page, setPage] = useState(1);

  const dateFormatter = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' }),
    [i18n.language],
  );

  const reload = useCallback(async () => {
    try {
      const res = await fetchArticlePracticeHistory({ page, limit: PAGE_SIZE });
      setHistory(res);
      setError(null);
    } catch (err) {
      setError(err);
    }
  }, [page]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const totalPages = history ? Math.max(1, Math.ceil(history.total / PAGE_SIZE)) : 1;

  return (
    <>
      <PageHeader
        sticky
        title={t('student.practiceHistory.title')}
        description={t('student.practiceHistory.description')}
      />

      {error !== null && <ErrorBanner error={error} />}

      <SectionCard>
        {!history ? (
          <Skeleton rows={6} />
        ) : history.items.length === 0 ? (
          <EmptyState>{t('student.practiceHistory.empty')}</EmptyState>
        ) : (
          <div className="space-y-4">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('student.practiceHistory.colDate')}</TableHead>
                    <TableHead>{t('student.practiceHistory.colTopic')}</TableHead>
                    <TableHead>{t('student.practiceHistory.colLevel')}</TableHead>
                    <TableHead>{t('student.practiceHistory.colTitle')}</TableHead>
                    <TableHead>{t('student.practiceHistory.colStatus')}</TableHead>
                    <TableHead>{t('student.practiceHistory.colScore')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {history.items.map((item) => (
                    <TableRow
                      key={item.id}
                      className="cursor-pointer"
                      onClick={() => navigate(`/practice-history/${item.id}`)}
                    >
                      <TableCell className="whitespace-nowrap text-muted-foreground">
                        {dateFormatter.format(new Date(item.practiceDate))}
                      </TableCell>
                      <TableCell className="max-w-40 truncate text-foreground-tertiary" title={item.topicTitle}>
                        {item.topicTitle}
                      </TableCell>
                      <TableCell>
                        <span className="rounded-full bg-accent px-2 py-0.5 text-xs font-medium text-accent-foreground">
                          {item.level}
                        </span>
                      </TableCell>
                      <TableCell className="max-w-56 truncate font-medium text-foreground" title={item.title}>
                        {item.title}
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={item.status} />
                      </TableCell>
                      <TableCell className="font-medium ${item.score === null ? 'text-foreground-disabled' : 'text-success-700'}">
                        {item.score === null ? '—' : item.score}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            <div className="flex items-center justify-between text-[13px] text-muted-foreground">
              <span>{t('student.practiceHistory.total', { count: history.total })}</span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary" size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  {t('student.practiceHistory.prevPage')}
                </Button>
                <span>{t('student.practiceHistory.pageIndicator', { page, total: totalPages })}</span>
                <Button
                  type="button"
                  variant="secondary" size="sm"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  {t('student.practiceHistory.nextPage')}
                </Button>
              </div>
            </div>
          </div>
        )}
      </SectionCard>
    </>
  );
}
