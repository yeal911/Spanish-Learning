import type { ReactNode } from 'react';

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
