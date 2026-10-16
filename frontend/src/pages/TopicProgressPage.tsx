import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../lib/api';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import {
  fetchTopicProgress,
  type TopicProgress,
  type TopicProgressItem,
  type TopicProgressLevel,
  type TopicStatus,
} from '../lib/student';

/**
 * 学习地图（POLA-72-5）：按 CEFR 级别分节展示全部 Topic 的学习进展。
 * 动画全部为纯 CSS/SVG transition + 少量 rAF count-up，零新依赖；
 * `prefers-reduced-motion` 命中时全局 CSS 关闭 transition，count-up 直接呈现终态。
 */

const STATUS_BADGE_CLASS: Record<TopicStatus, string> = {
  TODO: 'bg-secondary text-muted-foreground',
  IN_PROGRESS: 'bg-info-100 text-info',
  COMPLETED: 'bg-completed-100 text-completed',
};

const STATUS_RING_CLASS: Record<TopicStatus, string> = {
  TODO: 'stroke-foreground-disabled',
  IN_PROGRESS: 'stroke-info-500',
  COMPLETED: 'stroke-completed-500',
};

const STATUS_KEY: Record<TopicStatus, string> = {
  TODO: 'student.topics.statusTodo',
  IN_PROGRESS: 'student.topics.statusInProgress',
  COMPLETED: 'student.topics.statusCompleted',
};

/** 级别过滤 chip：与原 select 同高（h-8 / 13px），选中态沿用站内 brand 选中口径（参照 ChoiceQuestion）。 */
const LEVEL_CHIP_BASE =
  'h-8 rounded-lg border px-3 text-[13px] font-medium outline-none transition-colors ease-out-fast focus:border-primary-500';
const LEVEL_CHIP_ACTIVE_CLASS = 'border-primary-500 bg-accent text-accent-foreground';
const LEVEL_CHIP_IDLE_CLASS = 'border-border bg-card text-foreground-tertiary hover:bg-muted';

/** 用户偏好减少动效：rAF count-up 等 JS 动画据此直接呈现终态。 */
function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

/** 挂载后置 true：进度条 / 掌握度环从 0 → 终值的过渡由 CSS transition 完成。 */
function useMounted(): boolean {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    const raf = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(raf);
  }, []);
  return mounted;
}

/** 数字 count-up（rAF，ease-out cubic；reduced-motion 直接终值）。 */
function CountUp({ value }: { value: number }) {
  const reduced = useReducedMotion();
  const [display, setDisplay] = useState(reduced ? value : 0);

  useEffect(() => {
    if (reduced) {
      setDisplay(value);
      return;
    }
    let raf = 0;
    const duration = 700;
    const start = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(Math.round(value * eased));
      if (progress < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, reduced]);

  return <>{display}</>;
}

/** 掌握度环形进度：SVG stroke-dashoffset transition，挂载时从 0 动画到 masteryScore。 */
function MasteryRing({
  status,
  masteryScore,
  percentLabel,
  ariaLabel,
}: {
  status: TopicStatus;
  masteryScore: number;
  percentLabel: string;
  ariaLabel: string;
}) {
  const mounted = useMounted();
  const radius = 26;
  const circumference = 2 * Math.PI * radius;
  const progress = mounted ? Math.min(1, Math.max(0, masteryScore)) : 0;

  return (
    <div className="relative h-14 w-14 shrink-0" role="img" aria-label={ariaLabel}>
      <svg viewBox="0 0 64 64" className="h-full w-full">
        <circle cx="32" cy="32" r={radius} fill="none" strokeWidth="6" className="stroke-secondary" />
        <circle
          cx="32"
          cy="32"
          r={radius}
          fill="none"
          strokeWidth="6"
          strokeLinecap="round"
          transform="rotate(-90 32 32)"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - progress)}
          className={`${STATUS_RING_CLASS[status]} transition-[stroke-dashoffset] duration-700 ease-out-fast`}
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-xs font-semibold text-foreground-tertiary">
        {percentLabel}
      </span>
    </div>
  );
}

/** Topic 卡片：状态徽标 + 掌握度环 + 本地化标题（titleLocal 缺省回退 title）。 */
function TopicCard({ topic, locale }: { topic: TopicProgressItem; locale: string }) {
  const { t, i18n } = useTranslation();
  const percentFormatter = useMemo(
    () => new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 0 }),
    [i18n.language],
  );
  const title = topic.titleLocal?.[locale] ?? topic.title;
  const percentLabel = percentFormatter.format(topic.masteryScore);

  return (
    <div className="flex items-center gap-3 rounded-2xl bg-card p-4 shadow-soft">
      <MasteryRing
        status={topic.status}
        masteryScore={topic.masteryScore}
        percentLabel={percentLabel}
        ariaLabel={`${t('student.topics.mastery')} ${percentLabel}`}
      />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-foreground" title={title}>
          {title}
        </p>
        {topic.grammarFocus && (
          <p className="mt-0.5 truncate text-xs text-foreground-faint" title={topic.grammarFocus}>
            {topic.grammarFocus}
          </p>
        )}
        <span
          className={`mt-1.5 inline-block rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_BADGE_CLASS[topic.status]}`}
        >
          {t(STATUS_KEY[topic.status])}
        </span>
      </div>
    </div>
  );
}

/**
 * 级别分节：级别徽标（当前级别高亮）+ 完成度动画进度条 + Topic 卡片网格。
 *
 * 进度条口径（POLA-119）：掌握度加权 —— COMPLETED 记满格、IN_PROGRESS 按
 * masteryScore 记部分进度、TODO 记 0。仅按 completed 计数时，EMA 掌握度
 * （0.5*旧值 + 0.5*当次）需同一 Topic 连续多次高分提交才到 0.8 阈值，
 * 而每日任务一天只推进一个 Topic，进度条会长期恒为 0%。
 */
function LevelSection({ level, currentLevel }: { level: TopicProgressLevel; currentLevel: string }) {
  const { t, i18n } = useTranslation();
  const mounted = useMounted();
  const total = level.topics.length;
  const completed = level.topics.filter((tp) => tp.status === 'COMPLETED').length;
  const masterySum = level.topics.reduce(
    (sum, tp) => sum + (tp.status === 'COMPLETED' ? 1 : tp.status === 'IN_PROGRESS' ? tp.masteryScore : 0),
    0,
  );
  const percent = total > 0 ? Math.round((masterySum / total) * 100) : 0;
  const isCurrent = level.level === currentLevel;

  return (
    <section className="rounded-2xl bg-card/60 p-4 shadow-soft">
      <header className="flex items-center gap-3">
        <span
          className={`flex h-9 w-14 items-center justify-center rounded-xl text-sm font-bold ${
            isCurrent ? 'bg-primary text-primary-foreground shadow-glow' : 'bg-secondary text-muted-foreground'
          }`}
        >
          {level.level}
        </span>
        <div className="min-w-0 flex-1">
          <div className="h-2.5 overflow-hidden rounded-full bg-secondary">
            <div
              className="h-full rounded-full bg-gradient-to-r from-primary-400 to-primary-500 transition-all duration-700 ease-out-fast"
              style={{ width: mounted ? `${percent}%` : '0%' }}
            />
          </div>
        </div>
        <span className="shrink-0 text-xs font-medium text-muted-foreground">
          {completed} / {total}
        </span>
      </header>

      {total > 0 ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {level.topics.map((topic) => (
            <TopicCard key={topic.topicId} topic={topic} locale={i18n.language} />
          ))}
        </div>
      ) : (
        <div className="mt-4">
          <EmptyState>{t('student.topics.empty')}</EmptyState>
        </div>
      )}
    </section>
  );
}

export default function TopicProgressPage() {
  const { t, i18n } = useTranslation();
  const [progress, setProgress] = useState<TopicProgress | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  // 级别过滤（多选）：空集 = 显示全部级别（等价于原「全部」chip）；选项由响应中实际出现的级别派生（不硬编码 A1–C2）
  const [selectedLevels, setSelectedLevels] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    fetchTopicProgress()
      .then(setProgress)
      .catch((err) => setErrorKey(err instanceof ApiError ? err.code : 'UNKNOWN'));
  }, []);

  if (errorKey) {
    return (
      <div className="mt-8">
        <p className="animate-scale-in rounded-lg bg-destructive-50 px-3 py-2 text-sm text-destructive">
          {t(`error.${errorKey}`, { defaultValue: t('error.UNKNOWN') })}
        </p>
      </div>
    );
  }

  if (!progress) {
    return (
      <div className="mt-8 space-y-5">
        <div className="h-7 w-40 animate-pulse rounded-lg bg-border/70" />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="h-[76px] animate-pulse rounded-2xl bg-secondary" />
          ))}
        </div>
        <div className="rounded-2xl bg-card p-4 shadow-soft">
          <Skeleton rows={6} />
        </div>
      </div>
    );
  }

  // 过滤：空集 = 全部级别；否则只渲染选中的级别（汇总数字保持全局口径，不受过滤影响）
  const visibleLevels =
    selectedLevels.size === 0
      ? progress.levels
      : progress.levels.filter((level) => selectedLevels.has(level.level));

  return (
    <div className="mt-8 space-y-5">
      <div>
        <h1 className="text-lg font-bold text-foreground">{t('student.topics.title')}</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">{t('student.topics.description')}</p>
      </div>

      {/* 级别过滤：级别平铺 chip，多选切换；全不选 = 显示全部级别。仅控制下方 section 渲染 */}
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t('student.topics.filterLevel')}>
        <span className="text-xs font-medium text-muted-foreground">{t('student.topics.filterLevel')}</span>
        {progress.levels.map((level) => {
          const selected = selectedLevels.has(level.level);
          return (
            <button
              key={level.level}
              type="button"
              className={`${LEVEL_CHIP_BASE} ${selected ? LEVEL_CHIP_ACTIVE_CLASS : LEVEL_CHIP_IDLE_CLASS}`}
              aria-pressed={selected}
              aria-label={`${t('student.topics.filterLevel')} ${level.level}`}
              onClick={() =>
                setSelectedLevels((prev) => {
                  const next = new Set(prev);
                  if (next.has(level.level)) {
                    next.delete(level.level);
                  } else {
                    next.add(level.level);
                  }
                  return next;
                })
              }
            >
              {level.level}
            </button>
          );
        })}
      </div>

      {/* 汇总区：currentLevel + 三个 count-up 数字 */}
      <div className="grid animate-fade-in-up grid-cols-2 gap-3 md:grid-cols-4">
        <SummaryTile label={t('student.topics.currentLevel')} value={progress.currentLevel} />
        <SummaryTile label={t('student.topics.summaryCompleted')} value={<CountUp value={progress.summary.completed} />} />
        <SummaryTile label={t('student.topics.summaryInProgress')} value={<CountUp value={progress.summary.inProgress} />} />
        <SummaryTile label={t('student.topics.summaryTotal')} value={<CountUp value={progress.summary.total} />} />
      </div>

      {/* A1 → C2 路径：逐级分节（受级别过滤控制） */}
      <div className="space-y-4">
        {visibleLevels.map((level, i) => (
          <div key={level.level} className="animate-fade-in-up" style={{ animationDelay: `${i * 75}ms` }}>
            <LevelSection level={level} currentLevel={progress.currentLevel} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** 汇总数字卡（与 StatCard 同视觉，value 支持动画节点）。 */
function SummaryTile({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="rounded-2xl bg-card p-4 shadow-soft">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-bold text-foreground">{value}</p>
    </div>
  );
}
