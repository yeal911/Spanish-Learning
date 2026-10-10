import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ApiError } from '../lib/api';
import { Skeleton } from '../components/ui';
import ArticlePracticeView from '../components/ArticlePracticeView';
import {
  getOrGenerateTodayArticlePractice,
  submitArticlePractice,
  type ArticlePractice,
  type ArticlePracticeQuestion,
  type ArticlePracticeQuestionType,
} from '../lib/student';

/**
 * 每日文章练习页（POLA-79-2，/article-practice）：
 * 挂载即 get-or-generate 今日练习（幂等）→ GENERATED 态作答 15 题 →
 * 提交 LLM 批改 → GRADED 态经共享组件 ArticlePracticeView 只读展示。
 * 当日已批改时进入页面直接渲染结果态；文案全部走 i18n 键。
 */

const QUESTION_SECTIONS: { type: ArticlePracticeQuestionType; key: string }[] = [
  { type: 'MULTIPLE_CHOICE', key: 'student.articlePractice.sectionChoice' },
  { type: 'FILL_IN_BLANK', key: 'student.articlePractice.sectionFill' },
  { type: 'SENTENCE', key: 'student.articlePractice.sectionSentence' },
];

const inputClass =
  'w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm outline-none transition-colors ease-out-fast focus:border-brand-500 focus:ring-2 focus:ring-brand-100';

const primaryButtonClass =
  'inline-flex items-center justify-center gap-2 rounded-lg bg-brand-600 px-5 py-2.5 text-sm font-semibold text-white shadow-soft transition-all duration-200 ease-out-fast hover:bg-brand-700 hover:shadow-glow disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none';

/** 提交/批改中的行内 spinner。 */
function Spinner() {
  return (
    <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
    </svg>
  );
}

/** 选择题：单选 radio 列表。 */
function ChoiceQuestion({
  question,
  value,
  onChange,
}: {
  question: ArticlePracticeQuestion;
  value: string;
  onChange: (answer: string) => void;
}) {
  return (
    <div className="mt-2.5 space-y-1.5">
      {(question.options ?? []).map((option) => {
        const checked = value === option;
        return (
          <label
            key={option}
            className={`flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 text-sm transition-all duration-150 ease-out-fast ${
              checked
                ? 'border-brand-500 bg-brand-50 text-brand-700'
                : 'border-neutral-200 text-neutral-700 hover:border-brand-400'
            }`}
          >
            <input
              type="radio"
              name={`question-${question.questionId}`}
              className="mt-0.5 accent-brand-600"
              checked={checked}
              onChange={() => onChange(option)}
            />
            <span className="min-w-0 flex-1">{option}</span>
          </label>
        );
      })}
    </div>
  );
}

/** 作答态：文章卡片 + 三组题目（选择 radio / 填空单行 / 造句多行）+ 提交批改。 */
function AnswerForm({
  practice,
  answers,
  onAnswer,
  onSubmit,
  submitting,
}: {
  practice: ArticlePractice;
  answers: Record<number, string>;
  onAnswer: (questionId: number, answer: string) => void;
  onSubmit: () => void;
  submitting: boolean;
}) {
  const { t } = useTranslation();
  const allAnswered = practice.questions.every((q) => (answers[q.questionId] ?? '').trim() !== '');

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
        </div>
        <h2 className="mt-2 text-xl font-bold text-neutral-800">{practice.title}</h2>
        <div className="mt-3 space-y-3 text-[15px] leading-relaxed text-neutral-700">
          {practice.article.split(/\n+/).map((paragraph, i) => (
            <p key={i}>{paragraph}</p>
          ))}
        </div>
      </div>

      {/* 三组题目 */}
      {QUESTION_SECTIONS.map(({ type, key }) => {
        const questions = practice.questions.filter((q) => q.type === type);
        if (questions.length === 0) return null;
        return (
          <section key={type} className="space-y-2.5">
            <h3 className="text-sm font-semibold text-neutral-600">{t(key)}</h3>
            <ul className="space-y-3">
              {questions.map((q) => {
                const value = answers[q.questionId] ?? '';
                return (
                  <li key={q.questionId} className="rounded-xl border border-neutral-200 bg-white p-4">
                    <p className="font-medium leading-relaxed text-neutral-800">
                      <span className="mr-1.5 text-neutral-400">{q.questionId}.</span>
                      {q.prompt}
                    </p>
                    {q.type === 'MULTIPLE_CHOICE' ? (
                      <ChoiceQuestion
                        question={q}
                        value={value}
                        onChange={(answer) => onAnswer(q.questionId, answer)}
                      />
                    ) : q.type === 'FILL_IN_BLANK' ? (
                      <input
                        className={`${inputClass} mt-2.5`}
                        value={value}
                        onChange={(e) => onAnswer(q.questionId, e.target.value)}
                      />
                    ) : (
                      <textarea
                        className={`${inputClass} mt-2.5 min-h-24`}
                        value={value}
                        onChange={(e) => onAnswer(q.questionId, e.target.value)}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}

      {/* 提交批改 */}
      <div className="space-y-2">
        <button type="button" onClick={onSubmit} disabled={submitting || !allAnswered} className={primaryButtonClass}>
          {submitting && <Spinner />}
          {submitting ? t('student.articlePractice.submitting') : t('student.articlePractice.submit')}
        </button>
        {!allAnswered && !submitting && (
          <p className="text-xs text-neutral-400">{t('student.articlePractice.answerAllRequired')}</p>
        )}
      </div>
    </div>
  );
}

export default function ArticlePracticePage() {
  const { t } = useTranslation();
  const [practice, setPractice] = useState<ArticlePractice | null>(null);
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    getOrGenerateTodayArticlePractice()
      .then(setPractice)
      .catch((err) => setErrorKey(err instanceof ApiError ? err.code : 'UNKNOWN'));
  }, []);

  const graded = useMemo(() => practice?.status === 'GRADED', [practice]);

  async function handleSubmit() {
    if (!practice) return;
    setSubmitting(true);
    setErrorKey(null);
    try {
      const res = await submitArticlePractice(
        practice.id,
        practice.questions.map((q) => ({ questionId: q.questionId, answer: answers[q.questionId] ?? '' })),
      );
      setPractice(res);
    } catch (err) {
      setErrorKey(err instanceof ApiError ? err.code : 'UNKNOWN');
    } finally {
      setSubmitting(false);
    }
  }

  if (errorKey) {
    return (
      <div className="mt-8">
        <p className="animate-scale-in rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">
          {t(`error.${errorKey}`, { defaultValue: t('error.UNKNOWN') })}
        </p>
      </div>
    );
  }

  if (!practice) {
    // 文章生成 LLM 延时明显：Skeleton + 明确的「生成中」提示，避免白屏感
    return (
      <div className="mt-8 space-y-5">
        <div className="h-8 w-44 animate-pulse rounded-lg bg-neutral-200/70" />
        <div className="rounded-2xl bg-white p-4 shadow-soft md:p-6">
          <div className="flex items-center gap-2.5 text-sm text-brand-600">
            <Spinner />
            {t('student.articlePractice.generating')}
          </div>
          <div className="mt-4">
            <Skeleton rows={6} />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mt-8 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-lg font-bold text-neutral-800">{t('student.articlePractice.title')}</h1>
          <p className="mt-0.5 text-sm text-neutral-500">{t('student.articlePractice.description')}</p>
        </div>
      </div>

      {/* 当日练习已批改：直接只读结果态（同日幂等，后端不重复生成） */}
      {graded && (
        <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-700">
          {t('student.articlePractice.alreadyGradedNote')}
        </p>
      )}

      <div key={graded ? 'graded' : 'answering'} className="animate-fade-in-up">
        {graded ? (
          <ArticlePracticeView practice={practice} />
        ) : (
          <AnswerForm
            practice={practice}
            answers={answers}
            onAnswer={(questionId, answer) => setAnswers((prev) => ({ ...prev, [questionId]: answer }))}
            onSubmit={handleSubmit}
            submitting={submitting}
          />
        )}
      </div>

      {/* 练习记录入口（POLA-79-3 页面） */}
      <Link
        to="/practice-history"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-600 transition-colors ease-out-fast hover:text-brand-700"
      >
        {t('student.articlePractice.viewHistory')}
        <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" className="h-4 w-4">
          <path
            fillRule="evenodd"
            d="M3 10a.75.75 0 01.75-.75h10.638L10.23 5.29a.75.75 0 111.04-1.08l5.5 5.25a.75.75 0 010 1.08l-5.5 5.25a.75.75 0 11-1.04-1.08l4.158-3.96H3.75A.75.75 0 013 10z"
            clipRule="evenodd"
          />
        </svg>
      </Link>
    </div>
  );
}
