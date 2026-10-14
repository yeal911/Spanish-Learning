import { useTranslation } from 'react-i18next';

import { ApiError } from '@/lib/api';

/** 错误横幅：按 ApiError.code 映射 i18n 文案，未知错误回退 error.UNKNOWN。 */
export function ErrorBanner({ error }: { error: unknown }) {
  const { t } = useTranslation();
  const key = error instanceof ApiError ? error.code : 'UNKNOWN';
  return (
    <p className="rounded-lg bg-destructive-50 px-3 py-2 text-sm text-destructive">
      {t(`error.${key}`, { defaultValue: t('error.UNKNOWN') })}
    </p>
  );
}
