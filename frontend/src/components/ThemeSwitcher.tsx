import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Palette } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { applyTheme, initialTheme, THEMES, type AppTheme } from '@/lib/theme';

/**
 * 主题切换器（POLA-114）：shadcn DropdownMenu 实现，放侧栏底部 LanguageSwitcher 旁。
 * 学生端与管理端共用（同一 AppLayout）。选择即时生效并持久化到 localStorage。
 */
export default function ThemeSwitcher() {
  const { t } = useTranslation();
  const [theme, setTheme] = useState<AppTheme>(initialTheme);

  const select = (next: AppTheme) => {
    setTheme(next);
    applyTheme(next);
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t('theme.label')}
        title={t('theme.label')}
        className="inline-flex shrink-0 items-center justify-center rounded-full border border-accent-100 bg-card p-2 text-foreground-tertiary transition-colors hover:bg-accent hover:text-primary-700"
      >
        <Palette className="h-4 w-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label={t('theme.label')}>
        {THEMES.map((name) => (
          <DropdownMenuItem key={name} onClick={() => select(name)} className="gap-2">
            <Check className={`h-4 w-4 ${name === theme ? 'text-primary' : 'opacity-0'}`} />
            {t(`theme.${name}`)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
