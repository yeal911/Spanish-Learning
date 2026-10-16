import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { UserSearch } from 'lucide-react';
import {
  fetchStudents,
  fetchStudentAnalytics,
  type AdminStudent,
  type StudentAnalytics,
} from '../../lib/admin';
import { SectionCard } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorBanner } from '@/components/ui/error-banner';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { StatCard } from '@/components/ui/stat-card';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

/**
 * 单学生学习情况分析页（POLA-116-4，GET /admin/students/:id/analytics）：
 * 先选学生，再看该生的分析面板 —— 概览统计 → 每日趋势 → 主题进度 →
 * 薄弱项 → 最近练习。
 *
 * 5 态矩阵：loading（骨架屏）/ 未选学生（空态引导，面板禁用）/
 * 学生无数据（空态）/ 请求失败（error + 重试）/ 成功。
 * 文案全部走 i18n 键；日期 / 分数 / 百分比用 Intl API 格式化。
 */

/** Topic 状态 → i18n 键（与学生端学习地图同口径）。 */
const TOPIC_STATUS_KEY: Record<string, string> = {
  TODO: 'student.topics.statusTodo',
  IN_PROGRESS: 'student.topics.statusInProgress',
  COMPLETED: 'student.topics.statusCompleted',
};

export default function AdminStudentAnalyticsPage() {
  const { t, i18n } = useTranslation();

  // 学生选择器数据
  const [students, setStudents] = useState<AdminStudent[] | null>(null);
  const [studentsError, setStudentsError] = useState<unknown>(null);

  // 当前选中学生与分析结果
  const [selectedId, setSelectedId] = useState<string>('');
  const [analytics, setAnalytics] = useState<StudentAnalytics | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsError, setAnalyticsError] = useState<unknown>(null);

  const dateFormatter = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' }),
    [i18n.language],
  );
  const dateTimeFormatter = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { dateStyle: 'short', timeStyle: 'medium' }),
    [i18n.language],
  );
  const numberFormatter = useMemo(() => new Intl.NumberFormat(i18n.language), [i18n.language]);
  const percentFormatter = useMemo(
    () => new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 0 }),
    [i18n.language],
  );

  const loadStudents = useCallback(async () => {
    try {
      const res = await fetchStudents();
      setStudents(res.items);
      setStudentsError(null);
    } catch (err) {
      setStudentsError(err);
    }
  }, []);

  useEffect(() => {
    void loadStudents();
  }, [loadStudents]);

  const loadAnalytics = useCallback(async (id: number) => {
    setAnalyticsLoading(true);
    setAnalyticsError(null);
    try {
      const res = await fetchStudentAnalytics(id);
      setAnalytics(res);
    } catch (err) {
      setAnalyticsError(err);
      setAnalytics(null);
    } finally {
      setAnalyticsLoading(false);
    }
  }, []);

  function handleSelect(value: string) {
    setSelectedId(value);
    setAnalytics(null);
    setAnalyticsError(null);
    void loadAnalytics(Number(value));
  }

  const selectedStudent = students?.find((s) => String(s.id) === selectedId) ?? null;
  const hasNoData =
    analytics !== null &&
    analytics.overview.totalPractices === 0 &&
    analytics.topicProgress.length === 0 &&
    analytics.weakAreas.length === 0 &&
    analytics.recentPractices.length === 0;

  const maxTrendPractices = Math.max(1, ...(analytics?.dailyTrend.map((d) => d.practices) ?? [0]));

  return (
    <>
      <PageHeader sticky title={t('admin.studentAnalytics.title')} description={t('admin.studentAnalytics.description')} />

      {/* 学生选择器：复用现有学生列表接口 */}
      <SectionCard>
        {studentsError !== null ? (
          <div className="flex flex-wrap items-center gap-3">
            <ErrorBanner error={studentsError} />
            <Button type="button" variant="secondary" size="sm" onClick={() => void loadStudents()}>
              {t('admin.studentAnalytics.retry')}
            </Button>
          </div>
        ) : students === null ? (
          <Skeleton rows={1} />
        ) : (
          <div className="max-w-sm">
            <Label htmlFor="student-analytics-select">{t('admin.studentAnalytics.selectLabel')}</Label>
            <Select value={selectedId || undefined} onValueChange={handleSelect}>
              <SelectTrigger id="student-analytics-select" aria-label={t('admin.studentAnalytics.selectLabel')}>
                <SelectValue placeholder={t('admin.studentAnalytics.selectPlaceholder')} />
              </SelectTrigger>
              <SelectContent>
                {students.length === 0 ? (
                  <div className="px-3 py-2 text-sm text-muted-foreground">
                    {t('admin.studentAnalytics.selectEmpty')}
                  </div>
                ) : (
                  students.map((s) => (
                    <SelectItem key={s.id} value={String(s.id)}>
                      {s.username} · {s.currentLevel}
                    </SelectItem>
                  ))
                )}
              </SelectContent>
            </Select>
          </div>
        )}
      </SectionCard>

      {/* 分析面板：未选学生 → 空态引导（面板禁用）；选中后按 5 态矩阵渲染 */}
      {selectedId === '' ? (
        <SectionCard>
          <EmptyState icon={<UserSearch className="h-8 w-8" />}>
            {t('admin.studentAnalytics.emptyNoSelection')}
          </EmptyState>
        </SectionCard>
      ) : analyticsLoading ? (
        <SectionCard>
          <Skeleton rows={8} />
        </SectionCard>
      ) : analyticsError !== null ? (
        <SectionCard>
          <div className="flex flex-wrap items-center gap-3">
            <ErrorBanner error={analyticsError} />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={analyticsLoading}
              onClick={() => void loadAnalytics(Number(selectedId))}
            >
              {t('admin.studentAnalytics.retry')}
            </Button>
          </div>
        </SectionCard>
      ) : hasNoData ? (
        <SectionCard>
          <EmptyState>{t('admin.studentAnalytics.emptyNoData')}</EmptyState>
        </SectionCard>
      ) : analytics !== null ? (
        <>
          {/* 概览统计卡 */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label={t('admin.studentAnalytics.statTotalPractices')} value={numberFormatter.format(analytics.overview.totalPractices)} />
            <StatCard label={t('admin.studentAnalytics.statCompletedPractices')} value={numberFormatter.format(analytics.overview.completedPractices)} />
            <StatCard label={t('admin.studentAnalytics.statAvgScore')} value={numberFormatter.format(analytics.overview.avgScore)} />
            <StatCard
              label={t('admin.studentAnalytics.statStreakDays')}
              value={numberFormatter.format(analytics.overview.streakDays)}
              hint={
                analytics.overview.lastActiveAt
                  ? t('admin.studentAnalytics.lastActiveAt', {
                      date: dateTimeFormatter.format(new Date(analytics.overview.lastActiveAt)),
                    })
                  : t('admin.studentAnalytics.neverActive')
              }
            />
          </div>
          <p className="text-xs text-foreground-faint">
            {selectedStudent
              ? `${selectedStudent.username} · ${selectedStudent.currentLevel} · `
              : `${analytics.student.username} · ${analytics.student.currentLevel} · `}
            {t('admin.studentAnalytics.memberSince', {
              date: dateFormatter.format(new Date(analytics.overview.memberSince)),
            })}
          </p>

          {/* 每日趋势（近 30 天） */}
          <SectionCard title={t('admin.studentAnalytics.dailyTrendTitle')}>
            <div className="flex h-28 items-end gap-1">
              {analytics.dailyTrend.map((d) => (
                <div key={d.date} className="group relative flex-1">
                  <div
                    className={`w-full rounded-t ${d.practices > 0 ? 'bg-primary-400 group-hover:bg-primary' : 'bg-secondary'}`}
                    style={{ height: `${Math.max(4, (d.practices / maxTrendPractices) * 100)}%` }}
                    title={`${d.date} · ${t('admin.studentAnalytics.trendPracticesUnit', { count: d.practices })} · ${t('admin.analytics.colAvgScore')}: ${numberFormatter.format(d.avgScore)}`}
                  />
                </div>
              ))}
            </div>
            <div className="flex justify-between text-xs text-foreground-faint">
              <span>{analytics.dailyTrend[0].date}</span>
              <span>{analytics.dailyTrend[analytics.dailyTrend.length - 1].date}</span>
            </div>
          </SectionCard>

          <div className="grid gap-4 lg:grid-cols-2">
            {/* 主题进度 */}
            <SectionCard title={t('admin.studentAnalytics.topicProgressTitle')}>
              {analytics.topicProgress.length === 0 ? (
                <EmptyState>{t('admin.studentAnalytics.noProgress')}</EmptyState>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t('admin.studentAnalytics.colTopic')}</TableHead>
                        <TableHead>{t('admin.studentAnalytics.colStatus')}</TableHead>
                        <TableHead>{t('admin.studentAnalytics.colMastery')}</TableHead>
                        <TableHead>{t('admin.studentAnalytics.colLastStudied')}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {analytics.topicProgress.map((tp) => (
                        <TableRow key={tp.topicId}>
                          <TableCell className="font-medium text-foreground-secondary">{tp.title}</TableCell>
                          <TableCell className="text-foreground-tertiary">
                            {t(TOPIC_STATUS_KEY[tp.status] ?? 'student.topics.statusTodo')}
                          </TableCell>
                          <TableCell className="text-foreground-tertiary">
                            {percentFormatter.format(tp.masteryScore)}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {tp.lastStudied
                              ? dateFormatter.format(new Date(tp.lastStudied))
                              : t('admin.students.neverStudied')}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </SectionCard>

            {/* 薄弱项 */}
            <SectionCard title={t('admin.studentAnalytics.weakAreasTitle')}>
              {analytics.weakAreas.length === 0 ? (
                <EmptyState>{t('admin.studentAnalytics.noWeakAreas')}</EmptyState>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t('admin.studentAnalytics.colTopic')}</TableHead>
                        <TableHead>{t('admin.studentAnalytics.colMastery')}</TableHead>
                        <TableHead>{t('admin.studentAnalytics.colErrorCount')}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {analytics.weakAreas.map((w) => (
                        <TableRow key={w.topicId}>
                          <TableCell className="font-medium text-foreground-secondary">{w.title}</TableCell>
                          <TableCell className="text-foreground-tertiary">
                            {percentFormatter.format(w.masteryScore)}
                          </TableCell>
                          <TableCell className="text-foreground-tertiary">
                            {numberFormatter.format(w.errorCount)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </SectionCard>
          </div>

          {/* 最近练习 */}
          <SectionCard title={t('admin.studentAnalytics.recentPracticesTitle')}>
            {analytics.recentPractices.length === 0 ? (
              <EmptyState>{t('admin.studentAnalytics.noPractices')}</EmptyState>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('admin.studentAnalytics.colArticle')}</TableHead>
                      <TableHead>{t('admin.studentAnalytics.colScore')}</TableHead>
                      <TableHead>{t('admin.studentAnalytics.colSubmittedAt')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {analytics.recentPractices.map((p) => (
                      <TableRow key={p.id}>
                        <TableCell className="font-medium text-foreground-secondary">{p.articleTitle}</TableCell>
                        <TableCell className="text-foreground-tertiary">
                          {p.score === null ? '—' : numberFormatter.format(p.score)}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {dateTimeFormatter.format(new Date(p.submittedAt))}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </SectionCard>
        </>
      ) : null}
    </>
  );
}
