import { useTranslation } from 'react-i18next';
import { changeLanguage, SUPPORTED_LOCALES, type AppLocale } from '../i18n';

/** 各语言以其原生名称展示（业界惯例）。 */
const NATIVE_NAMES: Record<AppLocale, string> = {
  'zh-CN': '中文',
  en: 'English',
  es: 'Español',
};

export default function LanguageSwitcher() {
  const { i18n } = useTranslation();
  const current = (i18n.language as AppLocale) ?? 'zh-CN';

  return (
    <div className="flex items-center gap-1 rounded-full border border-brand-100 bg-white p-1">
      {SUPPORTED_LOCALES.map((locale) => (
        <button
          key={locale}
          type="button"
          onClick={() => changeLanguage(locale)}
          className={`rounded-full px-3 py-1 text-sm transition-colors ${
            locale === current
              ? 'bg-brand-500 text-white'
              : 'text-neutral-600 hover:bg-brand-50'
          }`}
        >
          {NATIVE_NAMES[locale]}
        </button>
      ))}
    </div>
  );
}
