import { useTranslation } from 'react-i18next';

/** 加载态提示卡（学生端 / 管理端通用）。 */
export function Loading() {
  const { t } = useTranslation();
  return (
    <div className="animate-fade-in-up rounded-2xl bg-card p-8 text-center text-sm text-foreground-faint shadow-soft">
      {t('common.loading')}
    </div>
  );
}
