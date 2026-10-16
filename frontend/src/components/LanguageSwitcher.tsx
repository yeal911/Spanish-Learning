import { useTranslation } from 'react-i18next';
import { changeLanguage, SUPPORTED_LOCALES, type AppLocale } from '../i18n';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** 各语言以其原生名称展示（业界惯例）。 */
const NATIVE_NAMES: Record<AppLocale, string> = {
  'zh-CN': '中文',
  en: 'English',
  es: 'Español',
};

/** compact：侧栏窄容器用，按钮平分整行并缩小字号。 */
export default function LanguageSwitcher({ compact = false }: { compact?: boolean }) {
  const { i18n } = useTranslation();
  const current = (i18n.language as AppLocale) ?? 'zh-CN';

  return (
    <div className="flex items-center gap-1 rounded-full border border-accent-100 bg-card p-1">
      {SUPPORTED_LOCALES.map((locale) => (
        <Button
          key={locale}
          variant="ghost"
          onClick={() => changeLanguage(locale)}
          className={cn(
            'rounded-full',
            compact ? 'flex-1 px-2 py-1 text-xs' : 'px-3 py-1 text-sm',
            locale === current
              ? 'bg-primary-500 text-primary-foreground hover:bg-primary-500 hover:text-primary-foreground'
              : 'hover:bg-accent'
          )}
        >
          {NATIVE_NAMES[locale]}
        </Button>
      ))}
    </div>
  );
}
