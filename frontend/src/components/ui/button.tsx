import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from '@/lib/utils';

/**
 * 全站按钮 cva 变体（POLA-113，口径对齐原 buttonClass 工厂，视觉零变化）：
 * - variant：primary（主操作）/ secondary（次级描边）/ danger（危险操作）
 * - size：md（默认）/ sm（紧凑 32px，列表行内与次级操作用）
 * 文案一律不折行（POLA-79-4）。
 */
export const buttonVariants = cva(
  'whitespace-nowrap rounded-lg transition-colors ease-out-fast disabled:opacity-50',
  {
    variants: {
      variant: {
        primary: 'bg-primary font-semibold text-primary-foreground shadow-glow hover:bg-primary-700',
        secondary: 'border border-border text-foreground-tertiary hover:bg-muted',
        danger: 'border border-destructive-200 text-destructive hover:bg-destructive-50',
      },
      size: {
        md: 'px-4 py-2 text-sm',
        sm: 'h-8 px-3 text-[13px]',
      },
    },
    defaultVariants: {
      variant: 'primary',
      size: 'md',
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  /** 渲染为子元素（如 react-router 的 Link），样式落到子元素上。 */
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, type, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp
        ref={ref}
        // 原按钮原语默认 type="button"；asChild 时子元素不是 button，不透传 type
        type={asChild ? undefined : (type ?? 'button')}
        className={cn(buttonVariants({ variant, size }), className)}
        {...props}
      />
    );
  }
);
Button.displayName = 'Button';

export { Button };

/**
 * label 版紧凑次级按钮：包隐藏 file input 的 `<label>` 用（label 是 inline 元素，
 * 无 button 的原生居中，需 flex 才能与相邻按钮同高且文字垂直居中）。
 */
export const labelButtonSmClass = cn(
  buttonVariants({ variant: 'secondary', size: 'sm' }),
  'inline-flex cursor-pointer items-center justify-center'
);
