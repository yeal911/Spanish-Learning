import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

/** 空态：图标槽 + 文案（缺省走 i18n common.empty）。 */
export function EmptyState({ icon, children }: { icon?: ReactNode; children?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="animate-fade-in-up flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border bg-card/60 px-6 py-10 text-center">
      {icon && <div className="text-foreground-disabled">{icon}</div>}
      <p className="text-sm text-foreground-faint">{children ?? t('common.empty')}</p>
    </div>
  );
}
