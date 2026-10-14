import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { ApiError } from '../lib/api';
import { Skeleton } from '@/components/ui/skeleton';
import ArticlePracticeView from '../components/ArticlePracticeView';
import WordSelectionAssistant from '../components/WordSelectionAssistant';
import { fetchArticlePracticeDetail, type ArticlePractice } from '../lib/student';

/**
 * 练习记录详情（POLA-79-3，/practice-history/:id）：
 * 经共享组件 ArticlePracticeView 只读渲染文章 + 15 题 + 作答 + 批改 + 得分 + 总评；
 * GENERATED（未完成）记录提供「继续作答」入口跳 /article-practice（当日练习
 * 即该记录，后端 get-or-generate 幂等返回）。他人/不存在记录按
 * error.ARTICLE_PRACTICE_NOT_FOUND 渲染错误态。
 * 正文区域接入划词助手（POLA-84 需求点 4，topicId 取记录的 topicId）。
 */

const primaryButtonClass =
  'inline-flex items-center justify-center gap-2 rounded-lg bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground shadow-soft transition-all duration-200 ease-out-fast hover:bg-primary-700 hover:shadow-glow';

/** 「返回列表」链接（右向箭头旋转 180° 作左箭头）。 */
function BackToListLink() {
  const { t } = useTranslation();
  return (
    <Link
      to="/practice-history"
      className="inline-flex items-center gap-1.5 text-sm font-medium text-primary transition-colors ease-out-fast hover:text-primary-700"
    >
      <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" className="h-4 w-4 rotate-180">
        <path
          fillRule="evenodd"
          d="M3 10a.75.75 0 01.75-.75h10.638L10.23 5.29a.75.75 0 111.04-1.08l5.5 5.25a.75.75 0 010 1.08l-5.5 5.25a.75.75 0 11-1.04-1.08l4.158-3.96H3.75A.75.75 0 013 10z"
          clipRule="evenodd"
        />
      </svg>
      {t('student.practiceHistory.backToList')}
    </Link>
  );
}

export default function PracticeHistoryDetailPage() {
  const { t } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const [practice, setPractice] = useState<ArticlePractice | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  useEffect(() => {
    const practiceId = Number(id);
    if (!Number.isInteger(practiceId) || practiceId <= 0) {
      setErrorKey('ARTICLE_PRACTICE_NOT_FOUND');
      return;
    }
    fetchArticlePracticeDetail(practiceId)
      .then(setPractice)
      .catch((err) => setErrorKey(err instanceof ApiError ? err.code : 'UNKNOWN'));
  }, [id]);

  if (errorKey) {
    return (
      <div className="mt-8 space-y-4">
        <BackToListLink />
        <p className="animate-scale-in rounded-lg bg-destructive-50 px-3 py-2 text-sm text-destructive">
          {t(`error.${errorKey}`, { defaultValue: t('error.UNKNOWN') })}
        </p>
      </div>
    );
  }

  if (!practice) {
    return (
      <div className="mt-8 space-y-5">
        <div className="h-8 w-44 animate-pulse rounded-lg bg-border/70" />
        <Skeleton rows={8} />
      </div>
    );
  }

  return (
    <div className="mt-8 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-lg font-bold text-foreground">{t('student.practiceHistory.detailTitle')}</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">{practice.title}</p>
        </div>
        <BackToListLink />
      </div>

      {/* 未完成记录：当日练习即该记录，跳「每日文章」继续作答（后端幂等返回） */}
      {practice.status === 'GENERATED' && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-accent px-4 py-3">
          <p className="text-sm text-accent-foreground">{t('student.practiceHistory.unfinishedNote')}</p>
          <Link to="/article-practice" className={primaryButtonClass}>
            {t('student.practiceHistory.continuePractice')}
          </Link>
        </div>
      )}

      {/* 划词助手：覆盖详情正文（文章 + 题目 + 批改） */}
      <WordSelectionAssistant topicId={practice.topicId}>
        <div className="animate-fade-in-up">
          <ArticlePracticeView practice={practice} />
        </div>
      </WordSelectionAssistant>
    </div>
  );
}
