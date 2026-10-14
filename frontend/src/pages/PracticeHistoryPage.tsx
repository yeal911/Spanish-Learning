import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import {
  fetchArticlePracticeHistory,
  type ArticlePracticeHistoryItem,
} from '../lib/student';
import {
  Card,
  EmptyState,
  ErrorBanner,
  PageHeader,
  Skeleton,
  secondaryButtonSmClass,
  tdClass,
  thClass,
  trClass,
} from './admin/ui';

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

      <Card>
        {!history ? (
          <Skeleton rows={6} />
        ) : history.items.length === 0 ? (
          <EmptyState>{t('student.practiceHistory.empty')}</EmptyState>
        ) : (
          <div className="space-y-4">
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-border-soft">
                    <th className={thClass}>{t('student.practiceHistory.colDate')}</th>
                    <th className={thClass}>{t('student.practiceHistory.colTopic')}</th>
                    <th className={thClass}>{t('student.practiceHistory.colLevel')}</th>
                    <th className={thClass}>{t('student.practiceHistory.colTitle')}</th>
                    <th className={thClass}>{t('student.practiceHistory.colStatus')}</th>
                    <th className={thClass}>{t('student.practiceHistory.colScore')}</th>
                  </tr>
                </thead>
                <tbody>
                  {history.items.map((item) => (
                    <tr
                      key={item.id}
                      className={`${trClass} cursor-pointer`}
                      onClick={() => navigate(`/practice-history/${item.id}`)}
                    >
                      <td className={`${tdClass} whitespace-nowrap text-muted-foreground`}>
                        {dateFormatter.format(new Date(item.practiceDate))}
                      </td>
                      <td className={`${tdClass} max-w-40 truncate text-foreground-tertiary`} title={item.topicTitle}>
                        {item.topicTitle}
                      </td>
                      <td className={tdClass}>
                        <span className="rounded-full bg-accent px-2 py-0.5 text-xs font-medium text-accent-foreground">
                          {item.level}
                        </span>
                      </td>
                      <td className={`${tdClass} max-w-56 truncate font-medium text-foreground`} title={item.title}>
                        {item.title}
                      </td>
                      <td className={tdClass}>
                        <StatusBadge status={item.status} />
                      </td>
                      <td className={`${tdClass} font-medium ${item.score === null ? 'text-foreground-disabled' : 'text-success-700'}`}>
                        {item.score === null ? '—' : item.score}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between text-[13px] text-muted-foreground">
              <span>{t('student.practiceHistory.total', { count: history.total })}</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className={secondaryButtonSmClass}
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  {t('student.practiceHistory.prevPage')}
                </button>
                <span>{t('student.practiceHistory.pageIndicator', { page, total: totalPages })}</span>
                <button
                  type="button"
                  className={secondaryButtonSmClass}
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  {t('student.practiceHistory.nextPage')}
                </button>
              </div>
            </div>
          </div>
        )}
      </Card>
    </>
  );
}
