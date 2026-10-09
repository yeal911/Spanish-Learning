import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../lib/api';

/** 管理端共享 UI 原语（样式与错误渲染口径统一）。 */

export const inputClass =
  'w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm outline-none transition-colors focus:border-brand-500 focus:ring-2 focus:ring-brand-100';

export const primaryButtonClass =
  'rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-brand-700 disabled:opacity-50';

export const secondaryButtonClass =
  'rounded-lg border border-neutral-200 px-4 py-2 text-sm text-neutral-600 transition-colors hover:bg-neutral-50 disabled:opacity-50';

export const dangerButtonClass =
  'rounded-lg border border-red-200 px-4 py-2 text-sm text-red-600 transition-colors hover:bg-red-50 disabled:opacity-50';

export function Loading() {
  const { t } = useTranslation();
  return (
    <div className="rounded-2xl bg-white p-8 text-center text-sm text-neutral-400 shadow-sm">
      {t('common.loading')}
    </div>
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

export function Card({ title, children, actions }: { title?: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="rounded-2xl bg-white p-6 shadow-sm">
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

export function SuccessNotice({ message }: { message: string }) {
  return <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-700">{message}</p>;
}
