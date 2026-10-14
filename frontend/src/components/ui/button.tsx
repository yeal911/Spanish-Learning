import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from '@/lib/utils';

/**
 * 全站按钮 cva 变体（POLA-113 建立；POLA-115 口径统一——以学生端原局部按钮样式
 * 为基准并入变体：常态 shadow-soft / hover 光晕与描边着色、transition-all 200ms）：
 * - variant：primary（主操作）/ secondary（次级描边）/ danger（危险操作）
 * - size：lg（学生端主 CTA）/ md（默认）/ sm（紧凑 32px，列表行内与次级操作用）
 * 文案一律不折行（POLA-79-4）。
 */
export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg transition-all duration-200 ease-out-fast disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none',
  {
    variants: {
      variant: {
        primary: 'bg-primary font-semibold text-primary-foreground shadow-soft hover:bg-primary-700 hover:shadow-glow',
        secondary:
          'border border-border bg-card text-foreground-secondary shadow-soft hover:border-primary-400 hover:text-primary-700',
        danger: 'border border-destructive-200 text-destructive hover:bg-destructive-50',
      },
      size: {
        lg: 'px-5 py-2.5 text-sm',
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
