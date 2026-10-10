import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ApiError } from '../lib/api';
import { EmptyState, Skeleton, StatCard } from '../components/ui';
import {
  fetchDashboard,
  fetchReviewForecast,
  fetchTrend,
  fetchWeakPoints,
  type Dashboard,
  type ReviewForecastDay,
  type TrendPoint,
  type WeakPointTag,
} from '../lib/student';

/**
 * 学生端 Dashboard v2（§6.3 / §9.3，POLA-60-5 视觉升级）：
 * streak、近 14 天趋势、Top 弱点标签、复习预报、级别里程碑进度条。
 * 指标用 StatCard 横排；空态 / 加载态用 EmptyState / 行内 skeleton；文案全部走 i18n 键。
 */

const primaryButtonClass =
  'inline-flex items-center justify-center gap-2 rounded-lg bg-brand-600 px-5 py-2.5 text-sm font-semibold text-white shadow-soft transition-all duration-200 ease-out-fast hover:bg-brand-700 hover:shadow-glow';

/** 近 14 天趋势：每日得分柱状图（未学习日灰色矮柱）。 */
function TrendChart({ series }: { series: TrendPoint[] }) {
  const { t, i18n } = useTranslation();
  const dateFormatter = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { month: 'numeric', day: 'numeric' }),
    [i18n.language],
  );

  return (
    <div className="rounded-2xl bg-white p-4 shadow-soft">
      <h3 className="text-sm font-semibold text-neutral-600">{t('student.dashboard.trendTitle')}</h3>
      <div className="mt-3 flex h-32 items-end gap-1">
        {series.map((point) => {
          const height = point.score !== null ? Math.max(4, point.score) : 4;
          return (
            <div key={point.date} className="flex flex-1 flex-col items-center gap-1" title={dateFormatter.format(new Date(point.date))}>
              <div
                className={`w-full rounded-t transition-colors duration-200 ${point.studied ? 'bg-brand-500' : 'bg-neutral-100'}`}
                style={{ height: `${height}%` }}
              />
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex justify-between text-[10px] text-neutral-400">
        <span>{dateFormatter.format(new Date(series[0]?.date ?? Date.now()))}</span>
        <span>{dateFormatter.format(new Date(series[series.length - 1]?.date ?? Date.now()))}</span>
      </div>
    </div>
  );
}

/** 级别里程碑进度条：当前级别已完成 Topic / 总 Topic。 */
function MilestoneBar({ dashboard }: { dashboard: Dashboard }) {
  const { t } = useTranslation();
  const total = Math.max(dashboard.totalTopics, 1);
  const percent = Math.round((dashboard.completedTopics / total) * 100);
  return (
    <div className="rounded-2xl bg-white p-4 shadow-soft">
      <div className="flex items-baseline justify-between">
        <h3 className="text-sm font-semibold text-neutral-600">{t('student.dashboard.milestoneTitle')}</h3>
        <p className="text-xs text-neutral-400">
          {dashboard.nextMilestone.nextLevel
            ? t('student.dashboard.milestoneNext', { level: dashboard.nextMilestone.nextLevel })
            : t('student.dashboard.milestoneDone')}
        </p>
      </div>
      <div className="mt-3 h-3 overflow-hidden rounded-full bg-neutral-100">
        <div
          className="h-full rounded-full bg-gradient-to-r from-brand-400 to-brand-500 transition-all duration-300 ease-out-fast"
          style={{ width: `${percent}%` }}
        />
      </div>
      <p className="mt-2 text-xs text-neutral-500">
        {t('student.dashboard.milestoneProgress', {
          completed: dashboard.completedTopics,
          total: dashboard.totalTopics,
        })}
      </p>
    </div>
  );
}

/** Top 弱点标签（含建议 Topic）。 */
function WeakTagsCard({ weakTags }: { weakTags: WeakPointTag[] }) {
  const { t, i18n } = useTranslation();
  const percentFormatter = useMemo(
    () => new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 0 }),
    [i18n.language],
  );

  return (
    <div className="rounded-2xl bg-white p-4 shadow-soft">
      <h3 className="text-sm font-semibold text-neutral-600">{t('student.dashboard.weakTagsTitle')}</h3>
      {weakTags.length === 0 ? (
        <div className="mt-3">
          <EmptyState>{t('student.dashboard.noWeakTags')}</EmptyState>
        </div>
      ) : (
        <ul className="mt-3 space-y-3">
          {weakTags.map((tag) => (
            <li key={tag.key}>
              <div className="flex items-center justify-between text-sm">
                <span className="font-medium text-neutral-700">
                  {t(`errorTag.${tag.key}`, { defaultValue: tag.key })}
                </span>
                <span className="text-xs text-amber-600">{percentFormatter.format(tag.weaknessScore)}</span>
              </div>
              {tag.suggestedTopics.length > 0 && (
                <p className="mt-0.5 text-xs text-neutral-400">
                  {t('student.dashboard.suggestedTopics', {
                    topics: tag.suggestedTopics.map((s) => s.title).join(' · '),
                  })}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** 复习预报：未来 7 天按日到期词量。 */
function ForecastCard({ forecast }: { forecast: ReviewForecastDay[] }) {
  const { t, i18n } = useTranslation();
  const dateFormatter = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { weekday: 'short', day: 'numeric' }),
    [i18n.language],
  );
  const max = Math.max(...forecast.map((d) => d.dueCount), 1);

  return (
    <div className="rounded-2xl bg-white p-4 shadow-soft">
      <h3 className="text-sm font-semibold text-neutral-600">{t('student.dashboard.forecastTitle')}</h3>
      <ul className="mt-3 space-y-1.5">
        {forecast.map((day, i) => (
          <li key={day.date} className="flex items-center gap-2 text-sm">
            <span className={`w-14 shrink-0 ${i === 0 ? 'font-semibold text-brand-600' : 'text-neutral-400'}`}>
              {i === 0 ? t('student.dashboard.forecastToday') : dateFormatter.format(new Date(day.date))}
            </span>
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-neutral-100">
              <div
                className={`h-full rounded-full transition-all duration-300 ease-out-fast ${i === 0 ? 'bg-amber-500' : 'bg-brand-400'}`}
                style={{ width: `${Math.round((day.dueCount / max) * 100)}%` }}
              />
            </div>
            <span className="w-8 text-right text-neutral-600">{day.dueCount}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function StudentDashboardPage() {
  const { t, i18n } = useTranslation();
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [trend, setTrend] = useState<TrendPoint[]>([]);
  const [weakTags, setWeakTags] = useState<WeakPointTag[]>([]);
  const [forecast, setForecast] = useState<ReviewForecastDay[]>([]);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const percentFormatter = useMemo(
    () => new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 0 }),
    [i18n.language],
  );

  useEffect(() => {
    Promise.all([fetchDashboard(), fetchTrend(), fetchWeakPoints(), fetchReviewForecast(7)])
      .then(([d, tr, wp, fc]) => {
        setDashboard(d);
        setTrend(tr.series);
        setWeakTags(wp.weakTags);
        setForecast(fc.forecast);
      })
      .catch((err) => setErrorKey(err instanceof ApiError ? err.code : 'UNKNOWN'));
  }, []);

  if (errorKey) {
    return (
      <div className="mt-8">
        <p className="animate-scale-in rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">
          {t(`error.${errorKey}`, { defaultValue: t('error.UNKNOWN') })}
        </p>
      </div>
    );
  }

  if (!dashboard) {
    return (
      <div className="mt-8 space-y-5">
        <div className="flex items-center justify-between">
          <div className="h-7 w-40 animate-pulse rounded-lg bg-neutral-200/70" />
          <div className="h-10 w-32 animate-pulse rounded-lg bg-neutral-200/70" />
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="h-[76px] animate-pulse rounded-2xl bg-neutral-100" />
          ))}
        </div>
        <div className="rounded-2xl bg-white p-4 shadow-soft">
          <Skeleton rows={4} />
        </div>
      </div>
    );
  }

  return (
    <div className="mt-8 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-bold text-neutral-800">{t('student.dashboard.title')}</h1>
        <Link to="/daily" className={primaryButtonClass}>
          {t('student.home.startDaily')}
        </Link>
      </div>

      <div className="grid animate-fade-in-up grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label={t('student.dashboard.streak')} value={t('student.dashboard.streakDays', { days: dashboard.streakDays })} />
        <StatCard label={t('student.dashboard.dueReview')} value={dashboard.dueReviewCount} />
        <StatCard label={t('student.dashboard.vocabCount')} value={dashboard.vocabCount} />
        <StatCard label={t('student.dashboard.currentLevel')} value={dashboard.currentLevel} />
      </div>

      <div className="animate-fade-in-up [animation-delay:75ms]">
        <MilestoneBar dashboard={dashboard} />
      </div>

      <div className="animate-fade-in-up [animation-delay:150ms]">
        {trend.length > 0 ? <TrendChart series={trend} /> : <EmptyState />}
      </div>

      <div className="animate-fade-in-up grid gap-4 sm:grid-cols-2 [animation-delay:225ms]">
        <WeakTagsCard weakTags={weakTags} />
        {forecast.length > 0 && <ForecastCard forecast={forecast} />}
      </div>

      <div className="animate-fade-in-up rounded-2xl bg-white p-4 shadow-soft [animation-delay:300ms]">
        <h3 className="text-sm font-semibold text-neutral-600">{t('student.dailyTask.skillTitle')}</h3>
        <ul className="mt-3 space-y-1.5">
          {dashboard.skillMastery.map((s) => (
            <li key={s.skill} className="flex items-center gap-2 text-sm">
              <span className="w-16 text-neutral-500">{t(`student.dailyTask.skill${s.skill}`)}</span>
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-neutral-100">
                <div className="h-full rounded-full bg-brand-500" style={{ width: `${s.score * 100}%` }} />
              </div>
              <span className="w-10 text-right text-neutral-600">{percentFormatter.format(s.score)}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
