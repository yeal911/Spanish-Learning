import type { ComponentProps } from 'react';
import { Toaster as Sonner } from 'sonner';

/**
 * shadcn Toast：选 Sonner 而非 Radix Toast —— Sonner 是 shadcn 官方默认的 toast 方案，
 * 命令式 API（toast.success(...)）不需要在每个调用点维护状态与 Portal，
 * 且自带动效 / 堆叠 / 无障碍语义；Radix Toast 需要自建状态管理样板。
 * 主题当前为浅色（多主题系统落地前固定 light），样式全部走语义 token。
 */
const Toaster = ({ ...props }: ComponentProps<typeof Sonner>) => (
  <Sonner
    theme="light"
    className="toaster group"
    toastOptions={{
      classNames: {
        toast:
          'group toast group-[.toaster]:rounded-2xl group-[.toaster]:border-border group-[.toaster]:bg-popover group-[.toaster]:text-popover-foreground group-[.toaster]:shadow-lift',
        title: 'group-[.toast]:text-sm group-[.toast]:font-medium',
        description: 'group-[.toast]:text-muted-foreground',
        actionButton: 'group-[.toast]:bg-primary group-[.toast]:text-primary-foreground',
        cancelButton: 'group-[.toast]:bg-muted group-[.toast]:text-muted-foreground',
      },
    }}
    {...props}
  />
);

export { Toaster };
