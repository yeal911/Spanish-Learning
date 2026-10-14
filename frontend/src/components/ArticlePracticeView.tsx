import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import ArticleSummarySection from './ArticleSummarySection';
import ArticleVocabularyPanel from './ArticleVocabularyPanel';
import type {
  ArticlePractice,
  ArticlePracticeAnswer,
  ArticlePracticeGradingResult,
  ArticlePracticeQuestion,
  ArticlePracticeQuestionType,
} from '../lib/student';

/**
 * 文章练习只读视图（POLA-79-2 / POLA-93）：文章 + 三题型 Tab 分组的
 * 逐题结果 + 得分 + 总评。「每日文章」结果态与「练习记录」详情页
 * （POLA-79-3）共用。GRADED 渲染批改徽标/得分/总评；每组头部显示小结
 * 「正确 {{correct}}/{{total}}」（分母为已作答数，与后端 score 口径一致）；
 * 未作答的题目显示「未作答」徽标，不显示 ✓/✗、不计入小结。
 * GENERATED（未作答）渲染文章与题目、无批改徽标/得分/总评。
 * GRADED 且已生成总结（POLA-103-7）时底部渲染知识点与生词区——
 * 「每日文章」结果态传入 onRemoveVocab 提供红 X 移除，详情页只读。
 * 时间展示走 Intl（ISO-8601 UTC 入参）。
 */

const QUESTION_SECTIONS: { type: ArticlePracticeQuestionType; key: string }[] = [
  { type: 'MULTIPLE_CHOICE', key: 'student.articlePractice.sectionChoice' },
  { type: 'FILL_IN_BLANK', key: 'student.articlePractice.sectionFill' },
  { type: 'SENTENCE', key: 'student.articlePractice.sectionSentence' },
];

/** ✓/✗ 徽标（正确绿 / 错误红）。 */
function CorrectBadge({ correct }: { correct: boolean }) {
  return (
    <span
      className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
        correct ? 'bg-success-100 text-success-700' : 'bg-destructive-100 text-destructive'
      }`}
      aria-hidden="true"
    >
      {correct ? '✓' : '✗'}
    </span>
  );
}

/** 「未作答」徽标（中性灰，替代 ✓/✗）。 */
function UnansweredBadge({ label }: { label: string }) {
  return (
    <span className="inline-flex shrink-0 items-center rounded-full bg-secondary px-2 py-0.5 text-xs font-medium text-muted-foreground">
      {label}
    </span>
  );
}

/** 逐题批改结果：正误/未作答徽标 + 题干 + 学生答案 / 正确答案 / LLM 反馈。 */
function GradedQuestion({
  question,
  answer,
  grading,
  unanswered,
}: {
  question: ArticlePracticeQuestion;
  answer: string;
  grading: ArticlePracticeGradingResult | undefined;
  unanswered: boolean;
}) {
  const { t } = useTranslation();
  return (
    <li className="rounded-xl border border-border bg-card p-4">
      <div className="flex items-start gap-2.5">
        {grading ? (
          <CorrectBadge correct={grading.correct} />
        ) : (
          unanswered && <UnansweredBadge label={t('student.articlePractice.unanswered')} />
        )}
        <div className="min-w-0 flex-1">
          <p className="font-medium leading-relaxed text-foreground">{question.prompt}</p>
          <dl className="mt-2.5 space-y-1.5 text-sm">
            <div className="flex gap-2">
              <dt className="shrink-0 text-foreground-faint">{t('student.articlePractice.yourAnswer')}</dt>
              <dd
                className={`min-w-0 flex-1 ${
                  grading ? (grading.correct ? 'text-success-700' : 'text-destructive') : 'text-foreground-tertiary'
                }`}
              >
                {answer || '—'}
              </dd>
            </div>
            {question.answerKey && (
              <div className="flex gap-2">
                <dt className="shrink-0 text-foreground-faint">{t('student.articlePractice.correctAnswer')}</dt>
                <dd className="min-w-0 flex-1 font-medium text-success-700">{question.answerKey}</dd>
              </div>
            )}
            {grading?.feedback && (
              <div className="flex gap-2">
                <dt className="shrink-0 text-foreground-faint">{t('student.articlePractice.feedback')}</dt>
                <dd className="min-w-0 flex-1 text-foreground-tertiary">{grading.feedback}</dd>
              </div>
            )}
          </dl>
        </div>
      </div>
    </li>
  );
}

export default function ArticlePracticeView({
  practice,
  removedVocab,
  onRemoveVocab,
}: {
  practice: ArticlePractice;
  /** 已被红 X 移除的词（仅「每日文章」结果态传入）。 */
  removedVocab?: ReadonlySet<string>;
  onRemoveVocab?: (word: string) => void;
}) {
  const { t, i18n } = useTranslation();

  const dateFormatter = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' }),
    [i18n.language],
  );

  const answerByQuestion = useMemo(
    () => new Map((practice.answers ?? []).map((a: ArticlePracticeAnswer) => [a.questionId, a.answer])),
    [practice.answers],
  );
  const gradingByQuestion = useMemo(
    () => new Map((practice.grading?.results ?? []).map((r) => [r.questionId, r])),
    [practice.grading],
  );

  // 三题型 Tab（POLA-93）：结果态同样按题型分组；GRADED 才有批改徽标与小结
  const graded = practice.grading != null;
  const tabs = useMemo(
    () => QUESTION_SECTIONS.filter(({ type }) => practice.questions.some((q) => q.type === type)),
    [practice.questions],
  );
  const [activeType, setActiveType] = useState<ArticlePracticeQuestionType>(
    tabs[0]?.type ?? 'MULTIPLE_CHOICE',
  );
  const activeTab = tabs.find((tab) => tab.type === activeType);
  const activeQuestions = practice.questions.filter((q) => q.type === activeType);

  // 小结口径：分母为该题型已作答数（与后端 score = 正确数/已作答数一致），
  // 未作答题目不计入
  const summaryOf = (type: ArticlePracticeQuestionType) => {
    const questions = practice.questions.filter((q) => q.type === type);
    const answered = questions.filter((q) => gradingByQuestion.has(q.questionId));
    const correct = answered.filter((q) => gradingByQuestion.get(q.questionId)?.correct === true).length;
    return { correct, total: answered.length };
  };

  return (
    <div className="space-y-5">
      {/* 文章卡片 + 生词面板（POLA-103-6）：结果态同样双栏展示；
          vocabulary 为空/缺失时整框不渲染（兼容旧数据）。 */}
      <div className="lg:grid lg:grid-cols-[1fr_320px] lg:items-start lg:gap-4">
        <div className="rounded-2xl bg-card p-4 shadow-soft md:p-6">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-accent px-2.5 py-0.5 text-xs font-medium text-accent-foreground">
              {practice.level}
            </span>
            <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs text-muted-foreground">
              {practice.topicTitle}
            </span>
            <span className="text-xs text-foreground-faint">
              {dateFormatter.format(new Date(practice.practiceDate))}
            </span>
          </div>
          <h2 className="mt-2 text-xl font-bold text-foreground">{practice.title}</h2>
          <div className="mt-3 space-y-3 text-[15px] leading-relaxed text-foreground-secondary">
            {practice.article.split(/\n+/).map((paragraph, i) => (
              <p key={i}>{paragraph}</p>
            ))}
          </div>
        </div>
        {practice.vocabulary && practice.vocabulary.length > 0 && (
          <ArticleVocabularyPanel vocabulary={practice.vocabulary} />
        )}
      </div>

      {/* 得分卡 */}
      {practice.grading && (
        <div className="animate-scale-in rounded-2xl bg-gradient-to-br from-primary-500 to-primary p-6 text-center text-primary-foreground shadow-soft">
          <p className="text-sm text-primary-foreground/80">{t('student.articlePractice.scoreTitle')}</p>
          <p className="mt-1 text-5xl font-bold">{practice.grading.score}</p>
        </div>
      )}

      {/* 三题型 Tab */}
      <div className="flex flex-wrap gap-2" role="tablist">
        {tabs.map(({ type, key }) => {
          const active = type === activeType;
          return (
            <button
              key={type}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveType(type)}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-all duration-150 ease-out-fast ${
                active
                  ? 'bg-primary text-primary-foreground shadow-soft'
                  : 'border border-border bg-card text-foreground-tertiary hover:border-primary-400 hover:text-primary-700'
              }`}
            >
              {t(key)}
            </button>
          );
        })}
      </div>

      {/* 当前 tab：组头小结 + 逐题结果 */}
      {activeTab && activeQuestions.length > 0 && (
        <section className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-foreground-tertiary">{t(activeTab.key)}</h3>
            {graded && (
              <span className="text-xs font-medium text-foreground-faint">
                {t('student.articlePractice.typeSummary', summaryOf(activeType))}
              </span>
            )}
          </div>
          <ul className="space-y-3">
            {activeQuestions.map((q) => (
              <GradedQuestion
                key={q.questionId}
                question={q}
                answer={answerByQuestion.get(q.questionId) ?? ''}
                grading={gradingByQuestion.get(q.questionId)}
                unanswered={graded}
              />
            ))}
          </ul>
        </section>
      )}

      {/* 总评 */}
      {practice.grading && (
        <div className="rounded-xl bg-accent p-4">
          <h3 className="text-sm font-semibold text-accent-foreground">
            {t('student.articlePractice.overallCommentTitle')}
          </h3>
          <p className="mt-1.5 text-sm leading-relaxed text-foreground-secondary">{practice.grading.overallComment}</p>
        </div>
      )}

      {/* 知识点总结（POLA-103-7）：GRADED 且已生成时渲染，「练习记录」详情页共用（只读） */}
      {practice.summary && (
        <ArticleSummarySection
          summary={practice.summary}
          removedVocab={removedVocab}
          onRemoveVocab={onRemoveVocab}
        />
      )}
    </div>
  );
}
