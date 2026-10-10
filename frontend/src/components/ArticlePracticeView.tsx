import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  ArticlePractice,
  ArticlePracticeAnswer,
  ArticlePracticeGradingResult,
  ArticlePracticeQuestion,
  ArticlePracticeQuestionType,
} from '../lib/student';

/**
 * 文章练习只读视图（POLA-79-2）：文章 + 15 题 + 学生作答 + 逐题批改 + 得分 + 总评。
 * 「每日文章」结果态与「练习记录」详情页（POLA-79-3）共用；GRADED 全量渲染，
 * GENERATED（未作答）渲染文章与题目、无批改徽标/得分/总评。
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
        correct ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-600'
      }`}
      aria-hidden="true"
    >
      {correct ? '✓' : '✗'}
    </span>
  );
}

/** 逐题批改结果：正误徽标 + 题干 + 学生答案 / 正确答案 / LLM 反馈。 */
function GradedQuestion({
  question,
  answer,
  grading,
}: {
  question: ArticlePracticeQuestion;
  answer: string;
  grading: ArticlePracticeGradingResult | undefined;
}) {
  const { t } = useTranslation();
  return (
    <li className="rounded-xl border border-neutral-200 bg-white p-4">
      <div className="flex items-start gap-2.5">
        {grading && <CorrectBadge correct={grading.correct} />}
        <div className="min-w-0 flex-1">
          <p className="font-medium leading-relaxed text-neutral-800">{question.prompt}</p>
          <dl className="mt-2.5 space-y-1.5 text-sm">
            <div className="flex gap-2">
              <dt className="shrink-0 text-neutral-400">{t('student.articlePractice.yourAnswer')}</dt>
              <dd
                className={`min-w-0 flex-1 ${
                  grading ? (grading.correct ? 'text-green-700' : 'text-red-600') : 'text-neutral-600'
                }`}
              >
                {answer || '—'}
              </dd>
            </div>
            {question.answerKey && (
              <div className="flex gap-2">
                <dt className="shrink-0 text-neutral-400">{t('student.articlePractice.correctAnswer')}</dt>
                <dd className="min-w-0 flex-1 font-medium text-green-700">{question.answerKey}</dd>
              </div>
            )}
            {grading?.feedback && (
              <div className="flex gap-2">
                <dt className="shrink-0 text-neutral-400">{t('student.articlePractice.feedback')}</dt>
                <dd className="min-w-0 flex-1 text-neutral-600">{grading.feedback}</dd>
              </div>
            )}
          </dl>
        </div>
      </div>
    </li>
  );
}

export default function ArticlePracticeView({ practice }: { practice: ArticlePractice }) {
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

  return (
    <div className="space-y-5">
      {/* 文章卡片 */}
      <div className="rounded-2xl bg-white p-4 shadow-soft md:p-6">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">
            {practice.level}
          </span>
          <span className="rounded-full bg-neutral-100 px-2.5 py-0.5 text-xs text-neutral-500">
            {practice.topicTitle}
          </span>
          <span className="text-xs text-neutral-400">
            {dateFormatter.format(new Date(practice.practiceDate))}
          </span>
        </div>
        <h2 className="mt-2 text-xl font-bold text-neutral-800">{practice.title}</h2>
        <div className="mt-3 space-y-3 text-[15px] leading-relaxed text-neutral-700">
          {practice.article.split(/\n+/).map((paragraph, i) => (
            <p key={i}>{paragraph}</p>
          ))}
        </div>
      </div>

      {/* 得分卡 */}
      {practice.grading && (
        <div className="animate-scale-in rounded-2xl bg-gradient-to-br from-brand-500 to-brand-600 p-6 text-center text-white shadow-soft">
          <p className="text-sm text-white/80">{t('student.articlePractice.scoreTitle')}</p>
          <p className="mt-1 text-5xl font-bold">{practice.grading.score}</p>
        </div>
      )}

      {/* 逐题结果（按题型分组） */}
      {QUESTION_SECTIONS.map(({ type, key }) => {
        const questions = practice.questions.filter((q) => q.type === type);
        if (questions.length === 0) return null;
        return (
          <section key={type} className="space-y-2.5">
            <h3 className="text-sm font-semibold text-neutral-600">{t(key)}</h3>
            <ul className="space-y-3">
              {questions.map((q) => (
                <GradedQuestion
                  key={q.questionId}
                  question={q}
                  answer={answerByQuestion.get(q.questionId) ?? ''}
                  grading={gradingByQuestion.get(q.questionId)}
                />
              ))}
            </ul>
          </section>
        );
      })}

      {/* 总评 */}
      {practice.grading && (
        <div className="rounded-xl bg-brand-50 p-4">
          <h3 className="text-sm font-semibold text-brand-700">
            {t('student.articlePractice.overallCommentTitle')}
          </h3>
          <p className="mt-1.5 text-sm leading-relaxed text-neutral-700">{practice.grading.overallComment}</p>
        </div>
      )}
    </div>
  );
}
