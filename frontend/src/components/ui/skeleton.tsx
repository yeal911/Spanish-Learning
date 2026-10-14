import { cn } from '@/lib/utils';

/** 行内加载骨架（shadcn Skeleton 口径）：替代整页大卡片，加载时布局不跳动。 */
export function Skeleton({ rows = 3, className }: { rows?: number; className?: string }) {
  const widths = ['w-full', 'w-11/12', 'w-4/5', 'w-2/3'];
  return (
    <div className={cn('flex flex-col gap-2.5', className)} aria-busy="true">
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className={cn('h-9 animate-pulse rounded-lg bg-secondary', widths[i % widths.length])}
        />
      ))}
    </div>
  );
}
