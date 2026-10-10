import { useTranslation } from 'react-i18next';
import { EmptyState } from '../components/ui';

/**
 * 练习记录占位页（POLA-79-2 先行注册路由，完整列表 + 详情由 POLA-79-3 交付）。
 */
export default function PracticeHistoryPage() {
  const { t } = useTranslation();
  return (
    <div className="mt-8">
      <EmptyState>{t('student.articlePractice.empty')}</EmptyState>
    </div>
  );
}
