import { useTranslation } from 'react-i18next';
import { changeLanguage, SUPPORTED_LOCALES, type AppLocale } from '../i18n';

/** 语言短码（专有名词缩写，无需 i18n）；无障碍标签走 common.language。 */
const LOCALE_SHORT_LABELS: Record<AppLocale, string> = {
  'zh-CN': 'CN',
  en: 'EN',
  es: 'ES',
};

/** compact：侧栏窄容器用，按钮平分整行并缩小字号。 */
export default function LanguageSwitcher({ compact = false }: { compact?: boolean }) {
  const { t, i18n } = useTranslation();
  const current = (i18n.language as AppLocale) ?? 'zh-CN';

  return (
    <div
      role="group"
      aria-label={t('common.language')}
      className="flex items-center gap-1 rounded-full border border-accent-100 bg-card p-1"
    >
      {SUPPORTED_LOCALES.map((locale) => (
        <button
          key={locale}
          type="button"
          aria-pressed={locale === current}
          onClick={() => changeLanguage(locale)}
          className={`rounded-full transition-colors ${compact ? 'flex-1 px-2 py-1 text-xs' : 'px-3 py-1 text-sm'} ${
            locale === current
              ? 'bg-primary-500 text-primary-foreground'
              : 'text-foreground-tertiary hover:bg-accent'
          }`}
        >
          {LOCALE_SHORT_LABELS[locale]}
        </button>
      ))}
    </div>
  );
}
