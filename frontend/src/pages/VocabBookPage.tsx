import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  deleteVocabBookEntry,
  fetchVocabBook,
  setVocabBookMastered,
  type VocabBookItem,
} from '../lib/student';
import { WR_CONJ_URL, WR_ES_EN_URL, openReference } from '../lib/wordreference';
import {
  Card,
  DotBadge,
  EmptyState,
  ErrorBanner,
  PageHeader,
  Skeleton,
  SuccessNotice,
  dangerButtonSmClass,
  inputClass,
  primaryButtonSmClass,
  secondaryButtonSmClass,
} from './admin/ui';

/**
 * 学生生词本（POLA-72-4，/vocab-book）：
 * 划词加入的词按来源 Topic 分组展示，含中英释义、熟练度与下次复习时间；
 * 支持按来源 Topic / 是否掌握筛选（平铺 chip，单选互斥、再点取消）、分页、
 * 删除与掌握标记切换（POLA-84-3）。时间展示走 Intl（ISO-8601 UTC 入参）。
 */

const PAGE_SIZE = 15;

interface TopicOption {
  id: number;
  title: string;
}

export default function VocabBookPage() {
  const { t, i18n } = useTranslation();
  const [book, setBook] = useState<{ items: VocabBookItem[]; total: number } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [topicFilter, setTopicFilter] = useState<number | ''>('');
  // 掌握筛选：null = 不过滤；true/false 单选互斥，再点取消选中（POLA-84-3）
  const [masteredFilter, setMasteredFilter] = useState<boolean | null>(null);
  const [page, setPage] = useState(1);
  const [removingId, setRemovingId] = useState<number | null>(null);
  const [togglingId, setTogglingId] = useState<number | null>(null);
  const [topicOptions, setTopicOptions] = useState<TopicOption[]>([]);

  const dateFormatter = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }),
    [i18n.language],
  );

  const reload = useCallback(async () => {
    try {
      const res = await fetchVocabBook({
        page,
        limit: PAGE_SIZE,
        topicId: topicFilter === '' ? undefined : topicFilter,
        mastered: masteredFilter ?? undefined,
      });
      setBook(res);
      setError(null);
      // 来源 Topic 选项随浏览累积（未过滤页覆盖面最广）
      setTopicOptions((prev) => {
        const byId = new Map(prev.map((topic) => [topic.id, topic]));
        for (const item of res.items) {
          if (item.topicId !== null && item.topicTitle !== null) {
            byId.set(item.topicId, { id: item.topicId, title: item.topicTitle });
          }
        }
        return [...byId.values()].sort((a, b) => a.id - b.id);
      });
    } catch (err) {
      setError(err);
    }
  }, [page, topicFilter, masteredFilter]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // 按来源 Topic 分组（无来源 Topic 的词归入“未关联”组）
  const groups = useMemo(() => {
    const byTopic = new Map<string, { topicId: number | null; topicTitle: string | null; items: VocabBookItem[] }>();
    for (const item of book?.items ?? []) {
      const key = item.topicId === null ? 'none' : String(item.topicId);
      const group = byTopic.get(key) ?? { topicId: item.topicId, topicTitle: item.topicTitle, items: [] };
      group.items.push(item);
      byTopic.set(key, group);
    }
    return [...byTopic.values()];
  }, [book]);

  // 掌握筛选 chip：单选互斥（选中另一项即切换），再点当前项取消选中
  function toggleMasteredFilter(value: boolean) {
    setPage(1);
    setMasteredFilter((prev) => (prev === value ? null : value));
  }

  // 掌握标记切换：成功后就地更新行数据（不整页刷新）
  async function handleToggleMastered(vocabId: number, isMastered: boolean) {
    setTogglingId(vocabId);
    setNotice(null);
    try {
      const updated = await setVocabBookMastered(vocabId, isMastered);
      setBook((prev) =>
        prev ? { ...prev, items: prev.items.map((i) => (i.vocabId === vocabId ? updated : i)) } : prev,
      );
      setError(null);
    } catch (err) {
      setError(err);
    } finally {
      setTogglingId(null);
    }
  }

  async function handleRemove(vocabId: number) {
    setRemovingId(vocabId);
    setNotice(null);
    try {
      await deleteVocabBookEntry(vocabId);
      setNotice(t('student.vocabBook.removed'));
      // 当前页删空且不是首页 → 回退一页，否则原地刷新
      if (book && book.items.length === 1 && page > 1) {
        setPage((p) => p - 1);
      } else {
        await reload();
      }
    } catch (err) {
      setError(err);
    } finally {
      setRemovingId(null);
    }
  }

  const totalPages = book ? Math.max(1, Math.ceil(book.total / PAGE_SIZE)) : 1;

  return (
    <>
      <PageHeader sticky title={t('student.vocabBook.title')} description={t('student.vocabBook.description')} />

      {error !== null && <ErrorBanner error={error} />}
      {notice && <SuccessNotice message={notice} />}

      <Card>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground">{t('student.vocabBook.groupByTopic')}</span>
          <select
            className={`${inputClass} max-w-56`}
            value={topicFilter}
            onChange={(e) => {
              setPage(1);
              const value = e.target.value;
              setTopicFilter(value === '' ? '' : Number(value));
            }}
            aria-label={t('student.vocabBook.groupByTopic')}
          >
            <option value="">{t('student.vocabBook.allTopics')}</option>
            {topicOptions.map((topic) => (
              <option key={topic.id} value={topic.id}>
                {topic.title}
              </option>
            ))}
          </select>

          {/* 掌握筛选：平铺 chip（单选互斥，再点取消选中） */}
          <span className="ml-2 text-xs font-medium text-muted-foreground">
            {t('student.vocabBook.filterMasteredLabel')}
          </span>
          {([true, false] as const).map((value) => (
            <button
              key={String(value)}
              type="button"
              className={masteredFilter === value ? primaryButtonSmClass : secondaryButtonSmClass}
              aria-pressed={masteredFilter === value}
              onClick={() => toggleMasteredFilter(value)}
            >
              {value
                ? t('student.vocabBook.filterMastered')
                : t('student.vocabBook.filterUnmastered')}
            </button>
          ))}
        </div>

        {!book ? (
          <Skeleton rows={6} />
        ) : book.items.length === 0 ? (
          <EmptyState>{t('student.vocabBook.empty')}</EmptyState>
        ) : (
          <div className="space-y-5">
            {groups.map((group) => (
              <section key={group.topicId === null ? 'none' : group.topicId}>
                <h3 className="mb-1.5 text-sm font-semibold text-foreground-tertiary">
                  {group.topicTitle ?? t('student.vocabBook.noTopic')}
                </h3>
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead>
                      <tr className="border-b border-border-soft">
                        <th className="py-1.5 pr-3 text-left text-xs font-medium uppercase tracking-wide text-foreground-faint">
                          {t('student.vocabBook.colWord')}
                        </th>
                        <th className="py-1.5 pr-3 text-left text-xs font-medium uppercase tracking-wide text-foreground-faint">
                          {t('student.vocabBook.translationZhLabel')}
                        </th>
                        <th className="py-1.5 pr-3 text-left text-xs font-medium uppercase tracking-wide text-foreground-faint">
                          {t('student.vocabBook.translationEnLabel')}
                        </th>
                        <th className="py-1.5 pr-3 text-left text-xs font-medium uppercase tracking-wide text-foreground-faint">
                          {t('student.vocabBook.masteryLevel')}
                        </th>
                        <th className="py-1.5 pr-3 text-left text-xs font-medium uppercase tracking-wide text-foreground-faint">
                          {t('student.vocabBook.nextReviewAt')}
                        </th>
                        <th className="py-1.5 pr-3 text-right text-xs font-medium uppercase tracking-wide text-foreground-faint">
                          {t('common.actions')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {group.items.map((item) => (
                        <tr key={item.vocabId} className="border-b border-border-faint hover:bg-muted">
                          <td className="py-1.5 pr-3 text-[13px] font-medium text-foreground">
                            {item.word}
                            <span className="ml-1.5 text-xs text-foreground-faint">
                              {t(`student.vocabBook.type${item.wordType}`, { defaultValue: item.wordType })}
                            </span>
                            {item.isMastered && (
                              <span className="ml-1.5">
                                <DotBadge tone="green">{t('student.vocabBook.masteredBadge')}</DotBadge>
                              </span>
                            )}
                          </td>
                          <td className="py-1.5 pr-3 text-[13px] text-foreground-tertiary">{item.translationZh}</td>
                          <td className="py-1.5 pr-3 text-[13px] text-foreground-tertiary">{item.translationEn}</td>
                          <td className="py-1.5 pr-3 text-[13px] text-foreground-tertiary">{item.masteryLevel} / 5</td>
                          <td className="py-1.5 pr-3 text-xs text-muted-foreground">
                            {dateFormatter.format(new Date(item.nextReviewAt))}
                          </td>
                          <td className="py-1.5 pr-3 text-right">
                            <div className="flex justify-end gap-1.5">
                              {/* 掌握标记切换：按当前状态显示对应操作（POLA-84-3） */}
                              <button
                                type="button"
                                className={secondaryButtonSmClass}
                                disabled={togglingId === item.vocabId}
                                onClick={() => void handleToggleMastered(item.vocabId, !item.isMastered)}
                              >
                                {item.isMastered
                                  ? t('student.vocabBook.markUnmastered')
                                  : t('student.vocabBook.markMastered')}
                              </button>
                              <button
                                type="button"
                                className={secondaryButtonSmClass}
                                onClick={() => openReference(WR_ES_EN_URL, item.word)}
                                aria-label={t('student.vocabBook.lookupMeaning')}
                                title={t('student.vocabBook.lookupMeaning')}
                              >
                                {t('student.vocabBook.queryMeaningShort')}
                              </button>
                              {item.wordType === 'VERB' && (
                                <button
                                  type="button"
                                  className={secondaryButtonSmClass}
                                  onClick={() => openReference(WR_CONJ_URL, item.word)}
                                  aria-label={t('student.vocabBook.lookupConjugation')}
                                  title={t('student.vocabBook.lookupConjugation')}
                                >
                                  {t('student.vocabBook.queryConjugationShort')}
                                </button>
                              )}
                              <button
                                type="button"
                                className={dangerButtonSmClass}
                                disabled={removingId === item.vocabId}
                                onClick={() => void handleRemove(item.vocabId)}
                              >
                                {t('student.vocabBook.remove')}
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ))}

            <div className="flex items-center justify-between text-[13px] text-muted-foreground">
              <span>{t('student.vocabBook.total', { count: book.total })}</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className={secondaryButtonSmClass}
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  {t('student.vocabBook.prevPage')}
                </button>
                <span>{t('student.vocabBook.pageIndicator', { page, total: totalPages })}</span>
                <button
                  type="button"
                  className={secondaryButtonSmClass}
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  {t('student.vocabBook.nextPage')}
                </button>
              </div>
            </div>
          </div>
        )}
      </Card>
    </>
  );
}
