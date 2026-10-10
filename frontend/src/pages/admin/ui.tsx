import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../lib/api';

/** 管理端共享 UI 原语（样式与错误渲染口径统一）。 */

export const inputClass =
  'h-9 w-full rounded-lg border border-neutral-200 px-3 py-1.5 text-sm outline-none transition-colors ease-out-fast focus:border-brand-500 focus:ring-2 focus:ring-brand-100';

type ButtonVariant = 'primary' | 'secondary' | 'danger';
type ButtonSize = 'md' | 'sm';

const buttonVariants: Record<ButtonVariant, string> = {
  primary: 'bg-brand-600 font-semibold text-white shadow-glow hover:bg-brand-700',
  secondary: 'border border-neutral-200 text-neutral-600 hover:bg-neutral-50',
  danger: 'border border-red-200 text-red-600 hover:bg-red-50',
};

const buttonSizes: Record<ButtonSize, string> = {
  md: 'px-4 py-2 text-sm',
  sm: 'h-8 px-3 text-[13px]',
};

/** 按钮样式工厂：variant 决定配色，size 决定尺寸（sm 为紧凑尺寸）。 */
export function buttonClass(variant: ButtonVariant = 'primary', size: ButtonSize = 'md') {
  return `rounded-lg transition-colors ease-out-fast disabled:opacity-50 ${buttonVariants[variant]} ${buttonSizes[size]}`;
}

export const primaryButtonClass = buttonClass('primary');
export const secondaryButtonClass = buttonClass('secondary');
export const dangerButtonClass = buttonClass('danger');
/** 紧凑尺寸（32px）：列表行内与次级操作用。 */
export const primaryButtonSmClass = buttonClass('primary', 'sm');
export const secondaryButtonSmClass = buttonClass('secondary', 'sm');
export const dangerButtonSmClass = buttonClass('danger', 'sm');

/** 紧凑表格口径（POLA-60-4）：行高 py-1.5、正文 13px、表头小写间距大写。 */
export const thClass = 'py-1.5 pr-3 text-left text-xs font-medium uppercase tracking-wide text-neutral-400';
export const tdClass = 'py-1.5 pr-3 text-[13px]';
/** 表格行：hover 高亮（全站统一的行高亮方式）。 */
export const trClass = 'border-b border-neutral-50 hover:bg-neutral-50';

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

export function Loading() {
  const { t } = useTranslation();
  return (
    <div className="animate-fade-in-up rounded-2xl bg-white p-8 text-center text-sm text-neutral-400 shadow-soft">
      {t('common.loading')}
    </div>
  );
}

/** 行内加载骨架：替代整页大卡片，加载时布局不跳动。 */
export function Skeleton({ rows = 3, className }: { rows?: number; className?: string }) {
  const widths = ['w-full', 'w-11/12', 'w-4/5', 'w-2/3'];
  return (
    <div className={`space-y-2.5 ${className ?? ''}`} aria-busy="true">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={`h-9 animate-pulse rounded-lg bg-neutral-100 ${widths[i % widths.length]}`} />
      ))}
    </div>
  );
}

type BadgeTone = 'neutral' | 'brand' | 'green' | 'red' | 'amber';

const badgeTones: Record<BadgeTone, string> = {
  neutral: 'bg-neutral-100 text-neutral-500',
  brand: 'bg-brand-50 text-brand-700',
  green: 'bg-green-50 text-green-700',
  red: 'bg-red-50 text-red-600',
  amber: 'bg-amber-50 text-amber-700',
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
    <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">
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
    <div className={`rounded-2xl bg-white shadow-soft ${compact ? 'p-4' : 'p-4 md:p-5'}`}>
      {(title || actions) && (
        <div className="mb-4 flex items-center justify-between">
          {title && <h2 className="text-base font-bold text-neutral-800">{title}</h2>}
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
          ? 'sticky top-[57px] z-20 -mx-1 border-b border-neutral-100 bg-white/80 px-1 py-2.5 backdrop-blur md:top-0'
          : ''
      }`}
    >
      <div className="min-w-0">
        <h1 className="truncate text-lg font-bold text-neutral-800">{title}</h1>
        {description && <p className="mt-0.5 text-sm text-neutral-500">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}

/** 紧凑数据卡：label / value / hint。 */
export function StatCard({ label, value, hint }: { label: ReactNode; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="rounded-2xl bg-white p-4 shadow-soft">
      <p className="text-xs font-medium text-neutral-500">{label}</p>
      <p className="mt-1 text-xl font-bold text-neutral-800">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-neutral-400">{hint}</p>}
    </div>
  );
}

/** 空态：图标槽 + 文案（缺省走 i18n common.empty）。 */
export function EmptyState({ icon, children }: { icon?: ReactNode; children?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="animate-fade-in-up flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-neutral-200 bg-white/60 px-6 py-10 text-center">
      {icon && <div className="text-neutral-300">{icon}</div>}
      <p className="text-sm text-neutral-400">{children ?? t('common.empty')}</p>
    </div>
  );
}

export function SuccessNotice({ message }: { message: string }) {
  return <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-700">{message}</p>;
}
