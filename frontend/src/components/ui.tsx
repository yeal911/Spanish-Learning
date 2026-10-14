import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

/** 全站共享 UI 原语（学生端 / 管理端通用）：加载态、骨架屏、数据卡、空态。 */

export function Loading() {
  const { t } = useTranslation();
  return (
    <div className="animate-fade-in-up rounded-2xl bg-card p-8 text-center text-sm text-foreground-faint shadow-soft">
      {t('common.loading')}
    </div>
  );
}

/** 行内加载骨架：替代整页大卡片，加载时布局不跳动。 */
export function Skeleton({ rows = 3, className }: { rows?: number; className?: string }) {
  const widths = ['w-full', 'w-11/12', 'w-4/5', 'w-2/3'];
  return (
    <div className={`space-y-2.5 ${className ?? ''}`} aria-busy="true">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={`h-9 animate-pulse rounded-lg bg-secondary ${widths[i % widths.length]}`} />
      ))}
    </div>
  );
}

/** 紧凑数据卡：label / value / hint。 */
export function StatCard({ label, value, hint }: { label: ReactNode; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="rounded-2xl bg-card p-4 shadow-soft">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-bold text-foreground">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-foreground-faint">{hint}</p>}
    </div>
  );
}

/** 空态：图标槽 + 文案（缺省走 i18n common.empty）。 */
export function EmptyState({ icon, children }: { icon?: ReactNode; children?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="animate-fade-in-up flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border bg-card/60 px-6 py-10 text-center">
      {icon && <div className="text-foreground-disabled">{icon}</div>}
      <p className="text-sm text-foreground-faint">{children ?? t('common.empty')}</p>
    </div>
  );
}
