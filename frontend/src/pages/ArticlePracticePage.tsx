import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ApiError } from '../lib/api';
import { Skeleton } from '../components/ui';
import ArticlePracticeView from '../components/ArticlePracticeView';
import WordSelectionAssistant from '../components/WordSelectionAssistant';
import {
  fetchTodayArticlePracticePreview,
  getOrGenerateTodayArticlePractice,
  submitArticlePractice,
  type ArticlePractice,
  type ArticlePracticeQuestion,
  type ArticlePracticeQuestionType,
} from '../lib/student';

/**
 * 每日文章练习页（POLA-79-2 / POLA-84-2 / POLA-93，/article-practice）：
 * 挂载先调预览端点（不触发 LLM）——已有练习直接进入 GENERATED 作答 /
 * GRADED 结果态；无练习停留在今日 Topic 卡片，仅用户点击「生成文章」
 * 才调 POST 生成（POLA-93 去掉 3 秒自动生成）。作答态三题型 Tab 化 +
 * 部分提交（提交剥离未作答题目）；批改中显示「AI 批改中…」横幅并禁用
 * 输入。作答态与结果态均提供「复制上下文」：把文章、题目、本人作答与
 * 批改组装成文本，方便粘贴给外部 AI 求助。文章与题目区域接入划词助手
 * （POLA-84 需求点 4）；文案全部走 i18n 键。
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

const secondaryButtonClass =
  'inline-flex items-center justify-center gap-2 rounded-lg border border-neutral-200 bg-white px-4 py-2 text-sm font-medium text-neutral-700 shadow-soft transition-all duration-200 ease-out-fast hover:border-brand-400 hover:text-brand-700 disabled:cursor-not-allowed disabled:opacity-50';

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
  disabled,
}: {
  question: ArticlePracticeQuestion;
  value: string;
  onChange: (answer: string) => void;
  disabled: boolean;
}) {
  return (
    <div className="mt-2.5 space-y-1.5">
      {(question.options ?? []).map((option) => {
        const checked = value === option;
        return (
          <label
            key={option}
            className={`flex items-start gap-2.5 rounded-lg border px-3 py-2 text-sm transition-all duration-150 ease-out-fast ${
              disabled
                ? 'cursor-not-allowed border-neutral-200 text-neutral-400'
                : checked
                  ? 'cursor-pointer border-brand-500 bg-brand-50 text-brand-700'
                  : 'cursor-pointer border-neutral-200 text-neutral-700 hover:border-brand-400'
            }`}
          >
            <input
              type="radio"
              name={`question-${question.questionId}`}
              className="mt-0.5 accent-brand-600"
              checked={checked}
              disabled={disabled}
              onChange={() => onChange(option)}
            />
            <span className="min-w-0 flex-1">{option}</span>
          </label>
        );
      })}
    </div>
  );
}

/**
 * 作答态（POLA-93 三题型 Tab + 部分提交）：文章卡片常驻 tab 之上；当前
 * tab 只渲染该题型题目，tab 标题旁显示完成度徽标。当前题型最后一题填入
 * 非空作答时自动切换到下一个仍有未答题的 tab（只向前推进；用户手动点
 * tab 后本次作答会话内不再自动切换，避免抢操作）。提交按钮始终可点
 * （仅 submitting 禁用），未作答题目由页面层剥离出 payload。
 */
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

  const tabs = useMemo(
    () => QUESTION_SECTIONS.filter(({ type }) => practice.questions.some((q) => q.type === type)),
    [practice.questions],
  );
  const [activeType, setActiveType] = useState<ArticlePracticeQuestionType>(
    tabs[0]?.type ?? 'MULTIPLE_CHOICE',
  );
  // 用户手动点 tab 后置 false：本次作答会话内不再自动切换
  const autoAdvanceRef = useRef(true);

  const questionsOfType = (type: ArticlePracticeQuestionType) =>
    practice.questions.filter((q) => q.type === type);
  const isAnswered = (drafts: Record<number, string>, questionId: number) =>
    (drafts[questionId] ?? '').trim() !== '';

  function handleAnswer(questionId: number, answer: string) {
    onAnswer(questionId, answer);
    if (!autoAdvanceRef.current) return;
    // 完成自动切换：当前题型全部非空作答时，向前推进到下一个仍有未答题的 tab
    const next = { ...answers, [questionId]: answer };
    if (!questionsOfType(activeType).every((q) => isAnswered(next, q.questionId))) return;
    const activeIndex = tabs.findIndex((tab) => tab.type === activeType);
    const nextTab = tabs
      .slice(activeIndex + 1)
      .find((tab) => questionsOfType(tab.type).some((q) => !isAnswered(next, q.questionId)));
    if (nextTab) setActiveType(nextTab.type);
  }

  const activeQuestions = questionsOfType(activeType);

  return (
    <div className="space-y-5">
      {/* 文章卡片（常驻 tab 之上） */}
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

      {/* AI 批改中横幅（POLA-93）：置于题目区上方，同时禁用所有输入控件 */}
      {submitting && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-2.5 rounded-lg bg-brand-50 px-3.5 py-2.5 text-sm font-medium text-brand-700"
        >
          <Spinner />
          {t('student.articlePractice.grading')}
        </div>
      )}

      {/* 三题型 Tab（标题旁完成度徽标） */}
      <div className="flex flex-wrap gap-2" role="tablist">
        {tabs.map(({ type, key }) => {
          const questions = questionsOfType(type);
          const answered = questions.filter((q) => isAnswered(answers, q.questionId)).length;
          const active = type === activeType;
          return (
            <button
              key={type}
              type="button"
              role="tab"
              aria-selected={active}
              disabled={submitting}
              onClick={() => {
                autoAdvanceRef.current = false;
                setActiveType(type);
              }}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-all duration-150 ease-out-fast disabled:cursor-not-allowed disabled:opacity-60 ${
                active
                  ? 'bg-brand-600 text-white shadow-soft'
                  : 'border border-neutral-200 bg-white text-neutral-600 hover:border-brand-400 hover:text-brand-700'
              }`}
            >
              {t(key)}
              <span
                className={`rounded-full px-1.5 py-0.5 text-xs font-semibold ${
                  active ? 'bg-white/20 text-white' : 'bg-neutral-100 text-neutral-500'
                }`}
              >
                {t('student.articlePractice.tabProgress', { answered, total: questions.length })}
              </span>
            </button>
          );
        })}
      </div>

      {/* 当前 tab 只渲染该题型的题目 */}
      {activeQuestions.length > 0 && (
        <section className="space-y-2.5">
          <ul className="space-y-3">
            {activeQuestions.map((q) => {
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
                      disabled={submitting}
                      onChange={(answer) => handleAnswer(q.questionId, answer)}
                    />
                  ) : q.type === 'FILL_IN_BLANK' ? (
                    <input
                      className={`${inputClass} mt-2.5`}
                      value={value}
                      disabled={submitting}
                      onChange={(e) => handleAnswer(q.questionId, e.target.value)}
                    />
                  ) : (
                    <textarea
                      className={`${inputClass} mt-2.5 min-h-24`}
                      value={value}
                      disabled={submitting}
                      onChange={(e) => handleAnswer(q.questionId, e.target.value)}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* 提交批改：始终可点（部分提交，仅 submitting 禁用） */}
      <div>
        <button type="button" onClick={onSubmit} disabled={submitting} className={primaryButtonClass}>
          {submitting && <Spinner />}
          {submitting ? t('student.articlePractice.submitting') : t('student.articlePractice.submit')}
        </button>
      </div>
    </div>
  );
}

/** 组装「复制上下文」文本：说明头 + Topic/级别/标题 + 文章 + 题目与选项 + 本人作答（+ 批改）。 */
function buildContextText(
  practice: ArticlePractice,
  draftAnswers: Record<number, string>,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  const graded = practice.status === 'GRADED';
  const answerByQuestion = new Map(
    (graded ? (practice.answers ?? []) : []).map((a) => [a.questionId, a.answer]),
  );
  const gradingByQuestion = new Map((practice.grading?.results ?? []).map((r) => [r.questionId, r]));

  const lines: string[] = [
    t('student.articlePractice.copyContextHeader'),
    '',
    `${t('student.articlePractice.copyContextTopic')}: ${practice.topicTitle}`,
    `${t('student.articlePractice.copyContextLevel')}: ${practice.level}`,
    `${t('student.articlePractice.copyContextTitle')}: ${practice.title}`,
    '',
    practice.article,
    '',
  ];

  for (const { type, key } of QUESTION_SECTIONS) {
    const questions = practice.questions.filter((q) => q.type === type);
    if (questions.length === 0) continue;
    lines.push(`## ${t(key)}`);
    for (const q of questions) {
      lines.push(`${q.questionId}. ${q.prompt}`);
      for (const option of q.options ?? []) {
        lines.push(`- ${option}`);
      }
      const answer = graded ? (answerByQuestion.get(q.questionId) ?? '') : (draftAnswers[q.questionId] ?? '');
      lines.push(`${t('student.articlePractice.yourAnswer')}: ${answer}`);
      if (graded) {
        if (q.answerKey) {
          lines.push(`${t('student.articlePractice.correctAnswer')}: ${q.answerKey}`);
        }
        const grading = gradingByQuestion.get(q.questionId);
        if (grading?.feedback) {
          lines.push(`${t('student.articlePractice.feedback')}: ${grading.feedback}`);
        }
      }
      lines.push('');
    }
  }

  if (graded && practice.grading) {
    lines.push(`${t('student.articlePractice.scoreTitle')}: ${practice.grading.score}`);
    lines.push(`${t('student.articlePractice.overallCommentTitle')}: ${practice.grading.overallComment}`);
  }

  return lines.join('\n');
}

export default function ArticlePracticePage() {
  const { t } = useTranslation();
  const [practice, setPractice] = useState<ArticlePractice | null>(null);
  const [topicCard, setTopicCard] = useState<{
    topicTitle: string;
    level: string;
    topicDescription?: string;
  } | null>(null);
  const [previewLoaded, setPreviewLoaded] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);

  // 挂载先调预览端点（不触发 LLM）：有记录直接进入作答/结果态，无记录进 Topic 卡片
  useEffect(() => {
    fetchTodayArticlePracticePreview()
      .then((preview) => {
        if (preview.practice) {
          setPractice(preview.practice);
        } else if (preview.topic) {
          // topicDescription 由 POLA-92-2 引入，未合入时缺失——容忍式渲染
          setTopicCard({
            topicTitle: preview.topic.topicTitle,
            level: preview.level,
            topicDescription: preview.topic.topicDescription || undefined,
          });
        } else {
          setErrorKey('UNKNOWN');
        }
        setPreviewLoaded(true);
      })
      .catch((err) => {
        setErrorKey(err instanceof ApiError ? err.code : 'UNKNOWN');
        setPreviewLoaded(true);
      });
  }, []);

  async function startGeneration() {
    if (generating) return;
    setGenerating(true);
    setErrorKey(null);
    try {
      const res = await getOrGenerateTodayArticlePractice();
      setPractice(res);
    } catch (err) {
      setErrorKey(err instanceof ApiError ? err.code : 'UNKNOWN');
    } finally {
      setGenerating(false);
    }
  }

  // toast 自动收起
  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 3000);
    return () => window.clearTimeout(id);
  }, [toast]);

  const graded = useMemo(() => practice?.status === 'GRADED', [practice]);

  async function handleSubmit() {
    if (!practice) return;
    setSubmitting(true);
    setErrorKey(null);
    try {
      // 部分提交（POLA-93）：剥离未作答题目（trim 后为空的不进 payload）
      const res = await submitArticlePractice(
        practice.id,
        practice.questions
          .filter((q) => (answers[q.questionId] ?? '').trim() !== '')
          .map((q) => ({ questionId: q.questionId, answer: answers[q.questionId] })),
      );
      setPractice(res);
    } catch (err) {
      setErrorKey(err instanceof ApiError ? err.code : 'UNKNOWN');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCopyContext() {
    if (!practice) return;
    try {
      await navigator.clipboard.writeText(buildContextText(practice, answers, t));
      setToast({ kind: 'success', message: t('student.articlePractice.copyContextDone') });
    } catch {
      setToast({ kind: 'error', message: t('student.articlePractice.copyContextFailed') });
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

  if (!previewLoaded) {
    // 预览端点无 LLM 调用、响应极快：中性 Skeleton，不误报「生成中」
    return (
      <div className="mt-8 space-y-5">
        <div className="h-8 w-44 animate-pulse rounded-lg bg-neutral-200/70" />
        <Skeleton rows={6} />
      </div>
    );
  }

  if (topicCard && !generating && !practice) {
    // 今日 Topic 先行（POLA-84-2 需求点 2b / POLA-93）：停留在 Topic 卡片，
    // 仅用户点击「生成文章」才触发生成（无倒计时自动生成）
    return (
      <div className="mt-8 space-y-5">
        <div className="min-w-0">
          <h1 className="text-lg font-bold text-neutral-800">{t('student.articlePractice.title')}</h1>
          <p className="mt-0.5 text-sm text-neutral-500">{t('student.articlePractice.description')}</p>
        </div>

        <div className="animate-fade-in-up rounded-2xl bg-white p-6 shadow-soft md:p-8">
          <h2 className="text-sm font-semibold text-neutral-500">{t('student.articlePractice.topicCardTitle')}</h2>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">
              {topicCard.level}
            </span>
            <span className="text-xl font-bold text-neutral-800">{topicCard.topicTitle}</span>
          </div>
          {/* Topic 说明（POLA-92-2 引入，未合入时字段缺失不渲染） */}
          {topicCard.topicDescription && (
            <p className="mt-2 text-sm leading-relaxed text-neutral-600">{topicCard.topicDescription}</p>
          )}
          <p className="mt-3 text-sm leading-relaxed text-neutral-500">
            {t('student.articlePractice.topicCardNote')}
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button type="button" onClick={() => void startGeneration()} className={primaryButtonClass}>
              {t('student.articlePractice.generateNow')}
            </button>
          </div>
        </div>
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
        {/* 复制上下文（POLA-84-2 需求点 2b）：作答态与结果态均可用 */}
        <button type="button" onClick={() => void handleCopyContext()} className={secondaryButtonClass}>
          <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" className="h-4 w-4">
            <path d="M7 3.5A1.5 1.5 0 018.5 2h5A1.5 1.5 0 0115 3.5v9A1.5 1.5 0 0113.5 14h-5A1.5 1.5 0 017 12.5v-9zM8.5 3a.5.5 0 00-.5.5v9a.5.5 0 00.5.5h5a.5.5 0 00.5-.5v-9a.5.5 0 00-.5-.5h-5z" />
            <path d="M5 5.5A.5.5 0 004.5 5h-.75A1.75 1.75 0 002 6.75v9.5A1.75 1.75 0 003.75 18h6.5A1.75 1.75 0 0012 16.25v-.75a.5.5 0 00-1 0v.75a.75.75 0 01-.75.75h-6.5a.75.75 0 01-.75-.75v-9.5A.75.75 0 013.75 6h.75a.5.5 0 00.5-.5z" />
          </svg>
          {t('student.articlePractice.copyContext')}
        </button>
      </div>

      {/* 当日练习已批改：直接只读结果态（同日幂等，后端不重复生成） */}
      {graded && (
        <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-700">
          {t('student.articlePractice.alreadyGradedNote')}
        </p>
      )}

      {/* 划词助手（POLA-84 需求点 4）：覆盖文章与题目区域 */}
      <WordSelectionAssistant topicId={practice.topicId}>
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
      </WordSelectionAssistant>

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

      {/* 复制结果 toast（与站内轻量 toast 口径一致，无第三方库） */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-4 right-4 z-50 flex max-w-sm items-center gap-2 rounded-xl px-3.5 py-2.5 text-[13px] font-medium shadow-soft ${
            toast.kind === 'success'
              ? 'border border-green-100 bg-green-50 text-green-700'
              : 'border border-red-100 bg-red-50 text-red-600'
          }`}
        >
          <svg
            viewBox="0 0 20 20"
            fill="currentColor"
            aria-hidden="true"
            className={`h-4 w-4 shrink-0 ${toast.kind === 'success' ? 'text-green-500' : 'text-red-500'}`}
          >
            {toast.kind === 'success' ? (
              <path
                fillRule="evenodd"
                d="M16.7 5.3a.75.75 0 010 1.06l-7.5 7.5a.75.75 0 01-1.06 0l-3.5-3.5a.75.75 0 111.06-1.06l2.97 2.97 6.97-6.97a.75.75 0 011.06 0z"
                clipRule="evenodd"
              />
            ) : (
              <path
                fillRule="evenodd"
                d="M10 18a8 8 0 100-16 8 8 0 000 16zm-1-11a1 1 0 112 0v4a1 1 0 11-2 0V7zm1 8a1 1 0 100-2 1 1 0 000 2z"
                clipRule="evenodd"
              />
            )}
          </svg>
          {toast.message}
        </div>
      )}
    </div>
  );
}
