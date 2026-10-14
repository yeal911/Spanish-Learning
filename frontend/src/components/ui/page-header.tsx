import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

/** 页面级标题栏：标题 + 描述 + actions 槽，sticky 时吸附顶部并带毛玻璃底。 */
export function PageHeader({
  title,
  description,
  actions,
  sticky,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  sticky?: boolean;
}) {
  return (
    <div
      className={cn(
        'mb-4 flex flex-wrap items-end justify-between gap-3',
        // 窄屏让出 AppLayout 顶栏（hamburger 条，约 57px）的高度
        sticky && 'sticky top-[57px] z-20 -mx-1 border-b border-border-soft bg-card/80 px-1 py-2.5 backdrop-blur md:top-0'
      )}
    >
      <div className="min-w-0">
        <h1 className="truncate text-lg font-bold text-foreground">{title}</h1>
        {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}
