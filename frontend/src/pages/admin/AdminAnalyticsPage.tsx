import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  fetchAnalyticsOverview,
  fetchJobs,
  runJob,
  type AnalyticsOverview,
  type JobStatus,
  type RiskFlag,
} from '../../lib/admin';
import { SectionCard } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorBanner } from '@/components/ui/error-banner';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { StatCard } from '@/components/ui/stat-card';
import { SuccessNotice } from '@/components/ui/success-notice';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

/**
 * 学习分析页（§6.4 / §8 /admin/analytics）：
 * 群体指标（级别分布 / 日活跃 / 平均得分趋势）+ at-risk 三规则预警列表，
 * 附 §12.2 定时任务状态与手动触发（验收口径"可手动触发验证"）。
 * 文案全部走 i18n 键；日期/数字格式化用 Intl API。
 */

const RISK_FLAGS: RiskFlag[] = ['DISENGAGED', 'SLIDING_SCORE', 'REVIEW_BACKLOG'];

/** 迷你条形图（纯 div 实现，无图表依赖）。 */
function BarList({ items }: { items: { label: string; value: number; hint?: string }[] }) {
  const { t } = useTranslation();
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <ul className="space-y-2">
      {items.map((item) => (
        <li key={item.label} className="flex items-center gap-3 text-sm">
          <span className="w-12 shrink-0 font-medium text-foreground-tertiary">{item.label}</span>
          <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-secondary">
            <div
              className="h-full rounded-full bg-primary-500"
              style={{ width: `${(item.value / max) * 100}%` }}
            />
          </div>
          <span className="w-16 shrink-0 text-right text-muted-foreground">
            {item.hint ?? t('admin.analytics.countUnit', { count: item.value })}
          </span>
        </li>
      ))}
    </ul>
  );
}

export default function AdminAnalyticsPage() {
  const { t, i18n } = useTranslation();
  const [overview, setOverview] = useState<AnalyticsOverview | null>(null);
  const [jobs, setJobs] = useState<JobStatus[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyJob, setBusyJob] = useState<string | null>(null);

  const dateFormatter = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { dateStyle: 'short' }),
    [i18n.language],
  );
  const dateTimeFormatter = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { dateStyle: 'short', timeStyle: 'medium' }),
    [i18n.language],
  );

  const reload = useCallback(async () => {
    try {
      const [o, j] = await Promise.all([fetchAnalyticsOverview(), fetchJobs()]);
      setOverview(o);
      setJobs(j.jobs);
      setError(null);
    } catch (err) {
      setError(err);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  async function handleRunJob(jobKey: string) {
    setBusyJob(jobKey);
    setNotice(null);
    try {
      const result = await runJob(jobKey);
      setNotice(t('admin.analytics.jobRunDone', { jobKey, count: result?.summary?.scanned ?? result?.summary?.users ?? 0 }));
      await reload();
    } catch (err) {
      setError(err);
    } finally {
      setBusyJob(null);
    }
  }

  if (!overview || !jobs) {
    return (
      <>
        <PageHeader sticky title={t('admin.nav.analytics')} description={t('admin.analytics.description')} />
        {error !== null && <ErrorBanner error={error} />}
        <SectionCard>
          <Skeleton rows={6} />
        </SectionCard>
      </>
    );
  }

  const maxActive = Math.max(1, ...overview.dailyActivity.map((d) => d.activeCount));

  return (
    <>
      <PageHeader sticky title={t('admin.nav.analytics')} description={t('admin.analytics.description')} />

      {error !== null && <ErrorBanner error={error} />}
      {notice && (
        <div className="mb-3">
          <SuccessNotice message={notice} />
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <StatCard label={t('admin.analytics.statActiveStudents')} value={overview.activeStudents} />
        <StatCard label={t('admin.analytics.statTotalStudents')} value={overview.totalStudents} />
      </div>

      <SectionCard title={t('admin.analytics.groupTitle')}>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1">
            <p className="text-xs uppercase tracking-wide text-foreground-faint">
              {t('admin.analytics.levelDistribution')}
            </p>
            <BarList
              items={overview.levelDistribution.map((l) => ({ label: l.level, value: l.count }))}
            />
          </div>
          <div className="space-y-1">
            <p className="text-xs uppercase tracking-wide text-foreground-faint">
              {t('admin.analytics.dailyActivity')}
            </p>
            <div className="flex h-28 items-end gap-1">
              {overview.dailyActivity.map((d) => (
                <div key={d.date} className="group relative flex-1">
                  <div
                    className="w-full rounded-t bg-primary-400 group-hover:bg-primary"
                    style={{ height: `${Math.max(4, (d.activeCount / maxActive) * 100)}%` }}
                    title={`${dateFormatter.format(new Date(d.date))} · ${d.activeCount}`}
                  />
                </div>
              ))}
            </div>
            <div className="flex justify-between text-xs text-foreground-faint">
              <span>{dateFormatter.format(new Date(overview.dailyActivity[0].date))}</span>
              <span>{dateFormatter.format(new Date(overview.dailyActivity[overview.dailyActivity.length - 1].date))}</span>
            </div>
          </div>
        </div>

        <div className="mt-4 space-y-1">
          <p className="text-xs uppercase tracking-wide text-foreground-faint">
            {t('admin.analytics.scoreTrend')}
          </p>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('admin.analytics.colDate')}</TableHead>
                  <TableHead>{t('admin.analytics.colAvgScore')}</TableHead>
                  <TableHead>{t('admin.analytics.colActiveCount')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {overview.scoreTrend
                  .slice()
                  .reverse()
                  .map((point) => {
                    const activity = overview.dailyActivity.find(
                      (d) => d.date === point.date,
                    );
                    return (
                      <TableRow key={point.date}>
                        <TableCell className="text-muted-foreground">
                          {dateFormatter.format(new Date(point.date))}
                        </TableCell>
                        <TableCell className="font-medium text-foreground-secondary">
                          {point.avgScore === null ? '—' : point.avgScore}
                        </TableCell>
                        <TableCell className="text-muted-foreground">{activity?.activeCount ?? 0}</TableCell>
                      </TableRow>
                    );
                  })}
              </TableBody>
            </Table>
          </div>
        </div>
      </SectionCard>

      <SectionCard title={t('admin.analytics.atRiskTitle')}>
        <div className="mb-3 flex flex-wrap items-center gap-3 text-[13px] text-muted-foreground">
          <span>
            {overview.atRisk.lastScanAt
              ? t('admin.analytics.lastScanAt', {
                  date: dateTimeFormatter.format(new Date(overview.atRisk.lastScanAt)),
                })
              : t('admin.analytics.neverScanned')}
          </span>
        </div>

        <div className="mb-3 flex flex-wrap gap-2">
          {RISK_FLAGS.map((flag) => (
            <Link
              key={flag}
              to={`/admin/students?risk=${flag}`}
              className="rounded-full bg-warning-50 px-3 py-1 text-xs text-warning-700 transition-colors hover:bg-warning-100"
            >
              {t(`admin.students.risk.${flag}`)} · {overview.atRisk.counts[flag]}
            </Link>
          ))}
        </div>

        {overview.atRisk.students.length === 0 ? (
          <EmptyState>{t('admin.analytics.noRiskStudents')}</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('admin.analytics.colStudent')}</TableHead>
                  <TableHead>{t('admin.analytics.colLevel')}</TableHead>
                  <TableHead>{t('admin.analytics.colLastStudy')}</TableHead>
                  <TableHead>{t('admin.analytics.colRiskFlags')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {overview.atRisk.students.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell>
                      <span className="font-medium text-foreground-secondary">{s.username}</span>
                      <span className="ml-2 text-xs text-foreground-faint">{s.email}</span>
                    </TableCell>
                    <TableCell className="text-foreground-tertiary">{s.currentLevel}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {s.lastStudyAt
                        ? dateTimeFormatter.format(new Date(s.lastStudyAt))
                        : t('admin.students.neverStudied')}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1.5">
                        {s.riskFlags.map((flag) => (
                          <span
                            key={flag}
                            className="rounded-full bg-warning-100 px-2 py-0.5 text-xs text-warning-700"
                          >
                            {t(`admin.students.risk.${flag}`)}
                          </span>
                        ))}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </SectionCard>

      <SectionCard title={t('admin.analytics.jobsTitle')}>
        <ul className="divide-y divide-border-soft">
          {jobs.map((job) => (
            <li key={job.jobKey} className="flex items-center gap-3 py-2 hover:bg-muted">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-foreground">
                  {t(`admin.analytics.job.${job.jobKey}`)}
                  <span className="ml-2 rounded bg-secondary px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
                    {job.schedule} UTC
                  </span>
                </p>
                <p className="text-xs text-foreground-faint">
                  {job.lastRun
                    ? t('admin.analytics.jobLastRun', {
                        date: dateTimeFormatter.format(new Date(job.lastRun.finishedAt)),
                      })
                    : t('admin.analytics.jobNeverRun')}
                </p>
              </div>
              <Button
                type="button"
                variant="secondary" size="sm"
                onClick={() => handleRunJob(job.jobKey)}
                disabled={busyJob !== null}
              >
                {busyJob === job.jobKey ? t('common.loading') : t('admin.analytics.jobRunNow')}
              </Button>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-foreground-faint">{t('admin.analytics.jobsNotice')}</p>
      </SectionCard>
    </>
  );
}
