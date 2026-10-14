import * as React from 'react';
import type { ReactNode } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from '@/lib/utils';

/**
 * 徽标 cva 变体（POLA-113，口径对齐原 DotBadge 的 tone 体系）：
 * neutral（中性）/ brand（品牌 tint）/ green（成功）/ red（危险）/ amber（警示）。
 */
export const badgeVariants = cva(
  'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs leading-4',
  {
    variants: {
      tone: {
        neutral: 'bg-secondary text-muted-foreground',
        brand: 'bg-accent text-accent-foreground',
        green: 'bg-success-50 text-success-700',
        red: 'bg-destructive-50 text-destructive',
        amber: 'bg-warning-50 text-warning-700',
      },
    },
    defaultVariants: {
      tone: 'neutral',
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

const Badge = React.forwardRef<HTMLSpanElement, BadgeProps>(
  ({ className, tone, ...props }, ref) => (
    <span ref={ref} className={cn(badgeVariants({ tone }), className)} {...props} />
  )
);
Badge.displayName = 'Badge';

export { Badge };

/** 状态徽标：小圆点 + 文字，基于 badgeVariants 的组合组件。 */
export function DotBadge({ tone, children }: { tone?: VariantProps<typeof badgeVariants>['tone']; children: ReactNode }) {
  return (
    <Badge tone={tone}>
      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
      {children}
    </Badge>
  );
}
