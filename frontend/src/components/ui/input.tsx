import * as React from 'react';

import { cn } from '@/lib/utils';

/**
 * 共享输入框样式（POLA-113 前身为 admin/ui 的 inputClass 常量，视觉零变化）。
 * `<select>` / `<textarea>` 等非 input 元素继续以类名方式消费同一口径。
 */
export const inputClass =
  'h-9 w-full rounded-lg border border-input px-3 py-1.5 text-sm outline-none transition-colors ease-out-fast focus:border-primary-500 focus:ring-2 focus:ring-accent-100';

const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, type, ...props }, ref) => (
    <input type={type} ref={ref} className={cn(inputClass, className)} {...props} />
  )
);
Input.displayName = 'Input';

export { Input };
