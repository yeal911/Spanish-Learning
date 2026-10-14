import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../lib/api';

/**
 * 管理端共享 UI 原语（样式与错误渲染口径统一）。
 * 通用原语（Loading / Skeleton / StatCard / EmptyState）已上移到 components/ui，
 * 这里 re-export 保持管理端页面 import 路径不变。
 */
export { Loading, Skeleton, StatCard, EmptyState } from '../../components/ui';

export const inputClass =
  'h-9 w-full rounded-lg border border-input px-3 py-1.5 text-sm outline-none transition-colors ease-out-fast focus:border-primary-500 focus:ring-2 focus:ring-accent-100';

type ButtonVariant = 'primary' | 'secondary' | 'danger';
type ButtonSize = 'md' | 'sm';

const buttonVariants: Record<ButtonVariant, string> = {
  primary: 'bg-primary font-semibold text-primary-foreground shadow-glow hover:bg-primary-700',
  secondary: 'border border-border text-foreground-tertiary hover:bg-muted',
  danger: 'border border-destructive-200 text-destructive hover:bg-destructive-50',
};

const buttonSizes: Record<ButtonSize, string> = {
  md: 'px-4 py-2 text-sm',
  sm: 'h-8 px-3 text-[13px]',
};

/** 按钮样式工厂：variant 决定配色，size 决定尺寸（sm 为紧凑尺寸）。文案一律不折行（POLA-79-4）。 */
export function buttonClass(variant: ButtonVariant = 'primary', size: ButtonSize = 'md') {
  return `whitespace-nowrap rounded-lg transition-colors ease-out-fast disabled:opacity-50 ${buttonVariants[variant]} ${buttonSizes[size]}`;
}

export const primaryButtonClass = buttonClass('primary');
export const secondaryButtonClass = buttonClass('secondary');
export const dangerButtonClass = buttonClass('danger');
/** 紧凑尺寸（32px）：列表行内与次级操作用。 */
export const primaryButtonSmClass = buttonClass('primary', 'sm');
export const secondaryButtonSmClass = buttonClass('secondary', 'sm');
export const dangerButtonSmClass = buttonClass('danger', 'sm');
/**
 * label 版紧凑次级按钮：包隐藏 file input 的 `<label>` 用（label 是 inline 元素，
 * 无 button 的原生居中，需 flex 才能与相邻按钮同高且文字垂直居中）。
 */
export const labelButtonSmClass = `${buttonClass('secondary', 'sm')} inline-flex cursor-pointer items-center justify-center`;

/** 紧凑表格口径（POLA-60-4）：行高 py-1.5、正文 13px、表头小写间距大写。 */
export const thClass = 'py-1.5 pr-3 text-left text-xs font-medium uppercase tracking-wide text-foreground-faint';
export const tdClass = 'py-1.5 pr-3 text-[13px]';
/** 表格行：hover 高亮（全站统一的行高亮方式）。 */
export const trClass = 'border-b border-border-faint hover:bg-muted';

/** 按钮原语：默认尺寸与既有 class 常量一致，供需要 sm 尺寸 / 受控属性的场景使用。 */
export function Button({
  variant = 'primary',
  size = 'md',
  className,
  type = 'button',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize }) {
  return <button type={type} className={`${buttonClass(variant, size)} ${className ?? ''}`} {...rest} />;
}

type BadgeTone = 'neutral' | 'brand' | 'green' | 'red' | 'amber';

const badgeTones: Record<BadgeTone, string> = {
  neutral: 'bg-secondary text-muted-foreground',
  brand: 'bg-accent text-accent-foreground',
  green: 'bg-success-50 text-success-700',
  red: 'bg-destructive-50 text-destructive',
  amber: 'bg-warning-50 text-warning-700',
};

/** 状态徽标：小圆点 + 文字（Tailwind 类实现，不引组件库）。 */
export function DotBadge({ tone = 'neutral', children }: { tone?: BadgeTone; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs leading-4 ${badgeTones[tone]}`}>
      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
      {children}
    </span>
  );
}

export function ErrorBanner({ error }: { error: unknown }) {
  const { t } = useTranslation();
  const key = error instanceof ApiError ? error.code : 'UNKNOWN';
  return (
    <p className="rounded-lg bg-destructive-50 px-3 py-2 text-sm text-destructive">
      {t(`error.${key}`, { defaultValue: t('error.UNKNOWN') })}
    </p>
  );
}

export function Card({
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
    <div className={`rounded-2xl bg-card shadow-soft ${compact ? 'p-4' : 'p-4 md:p-5'}`}>
      {(title || actions) && (
        <div className="mb-4 flex items-center justify-between">
          {title && <h2 className="text-base font-bold text-foreground">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </div>
  );
}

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
      className={`mb-4 flex flex-wrap items-end justify-between gap-3 ${
        // 窄屏让出 AppLayout 顶栏（hamburger 条，约 57px）的高度
        sticky
          ? 'sticky top-[57px] z-20 -mx-1 border-b border-border-soft bg-card/80 px-1 py-2.5 backdrop-blur md:top-0'
          : ''
      }`}
    >
      <div className="min-w-0">
        <h1 className="truncate text-lg font-bold text-foreground">{title}</h1>
        {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}

export function SuccessNotice({ message }: { message: string }) {
  return <p className="rounded-lg bg-success-50 px-3 py-2 text-sm text-success-700">{message}</p>;
}
