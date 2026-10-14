import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * 学习计时器（POLA-103-6）：纯展示 + 受控启停。
 *
 * startedAt 为会话起点（毫秒时间戳，由调用方持有——提交时用同一起点计算
 * durationSec，保证展示与上报一致）；running=true 时每秒刷新显示，false 时
 * 冻结在当前值；卸载或停跑清理定时器。计时仅作参考展示，不阻塞任何操作。
 *
 * 时长非时刻，无本地化需求：不足 1 小时显示 mm:ss，否则 h:mm:ss（纯数字格式）。
 */

/** 秒数 → mm:ss（不足 1 小时）或 h:mm:ss。 */
export function formatDuration(totalSec: number): string {
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export default function StudyTimer({
  startedAt,
  running,
  labelKey,
  className,
}: {
  startedAt: number;
  running: boolean;
  /** aria-label 的 i18n 键（各页面命名空间自持）。 */
  labelKey: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const [elapsedSec, setElapsedSec] = useState(() =>
    Math.max(0, Math.floor((Date.now() - startedAt) / 1000)),
  );

  useEffect(() => {
    if (!running) return;
    setElapsedSec(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    const id = window.setInterval(() => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    }, 1000);
    return () => window.clearInterval(id);
  }, [running, startedAt]);

  return (
    <span
      role="timer"
      aria-label={t(labelKey)}
      className={`inline-flex items-center gap-1.5 rounded-full bg-secondary px-3 py-1 text-sm font-medium tabular-nums text-foreground-tertiary ${
        className ?? ''
      }`}
    >
      <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" className="h-4 w-4 text-primary">
        <path
          fillRule="evenodd"
          d="M10 18a8 8 0 100-16 8 8 0 000 16zm1-12a1 1 0 10-2 0v4c0 .25.094.469.249.635l.005.005 2 2a1 1 0 11-1.415 1.414l-1.83-1.829A1.994 1.994 0 019 10V6z"
          clipRule="evenodd"
        />
      </svg>
      {formatDuration(elapsedSec)}
    </span>
  );
}
