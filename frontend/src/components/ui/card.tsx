import * as React from 'react';
import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

/**
 * shadcn Card 原语（POLA-113）：视觉语言保持全站卡片口径 rounded-2xl + shadow-soft。
 */

const Card = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('rounded-2xl bg-card text-card-foreground shadow-soft', className)} {...props} />
  )
);
Card.displayName = 'Card';

const CardHeader = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('flex flex-col gap-1.5', className)} {...props} />
  )
);
CardHeader.displayName = 'CardHeader';

const CardTitle = React.forwardRef<HTMLHeadingElement, React.HTMLAttributes<HTMLHeadingElement>>(
  ({ className, ...props }, ref) => (
    <h2 ref={ref} className={cn('text-base font-bold text-foreground', className)} {...props} />
  )
);
CardTitle.displayName = 'CardTitle';

const CardDescription = React.forwardRef<HTMLParagraphElement, React.HTMLAttributes<HTMLParagraphElement>>(
  ({ className, ...props }, ref) => (
    <p ref={ref} className={cn('text-sm text-muted-foreground', className)} {...props} />
  )
);
CardDescription.displayName = 'CardDescription';

const CardContent = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => <div ref={ref} className={cn('', className)} {...props} />
);
CardContent.displayName = 'CardContent';

const CardFooter = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('flex items-center gap-2', className)} {...props} />
  )
);
CardFooter.displayName = 'CardFooter';

export { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter };

/**
 * 应用级组合卡（原 admin/ui 的 Card API）：标题 + actions 槽 + 内容，
 * 基于 shadcn Card 原语组合；compact 为固定 p-4 的紧凑模式。
 */
export function SectionCard({
  title,
  children,
  actions,
  compact,
}: {
  title?: string;
  children: ReactNode;
  actions?: ReactNode;
  /** 紧凑模式：固定 p-4，不随断点放大。 */
  compact?: boolean;
}) {
  return (
    <Card className={compact ? 'p-4' : 'p-4 md:p-5'}>
      {(title || actions) && (
        <div className="mb-4 flex items-center justify-between">
          {title && <CardTitle>{title}</CardTitle>}
          {actions}
        </div>
      )}
      {children}
    </Card>
  );
}
