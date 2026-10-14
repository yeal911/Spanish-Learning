import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ApiError } from '../lib/api';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import ArticlePracticeView from '../components/ArticlePracticeView';
import ArticleVocabularyPanel from '../components/ArticleVocabularyPanel';
import StudyTimer from '../components/StudyTimer';
import WordSelectionAssistant from '../components/WordSelectionAssistant';
import {
  fetchTodayArticlePracticePreview,
  getOrGenerateTodayArticlePractice,
  regenerateArticlePractice,
  gradeArticlePractice,
  saveArticleKnowledge,
  submitArticlePractice,
  summarizeArticlePractice,
  type ArticlePractice,
  type ArticlePracticeQuestion,
  type ArticlePracticeQuestionType,
} from '../lib/student';

/**
 * 每日文章练习页（POLA-79-2 / POLA-84-2 / POLA-93 / POLA-99 / POLA-103-7，
 * /article-practice）：挂载先调预览端点（不触发 LLM）——已有练习直接进入
 * GENERATED 作答 / GRADED 结果态；无练习停留在今日 Topic 卡片，仅用户点击
 * 「生成文章」才调 POST 生成（POLA-93 去掉 3 秒自动生成）。作答态单题滚动
 * 式作答（POLA-99：一次只显示一题，上一题/下一题导航，选择题选中自动前进）
 * + 部分提交（提交剥离未作答题目）；批改中显示「AI 批改中…」横幅并禁用输入。
 * 两阶段提交（POLA-103-4）：submit 的 LLM 失败不丢作答——自动重拉预览命中
 * SUBMITTED 态时渲染「作答已保存，批改未完成」提示 + 「重新批改」按钮
 * （grade 端点重试；刷新后命中 SUBMITTED 同样渲染，作答只读回显）。
 * 批改总结流（POLA-103-7）：GRADED 后「总结」按钮触发 REFLECTOR 结构化
 * 总结（知识点 + 生词）；每个生词后红色 X 纯前端移除，「入库」把知识点与
 * 保留生词落库（本次会话内置灰标记）。作答态与结果态均提供「复制上下文」。
 * 文章与题目区域接入划词助手（POLA-84 需求点 4）；文案全部走 i18n 键。
 */

/** submit/grade 阶段 LLM 失败码（POLA-103-4）：作答已落库，可重试批改。 */
const LLM_RETRYABLE_CODES = new Set([
  'LLM_TIMEOUT',
  'LLM_PROVIDER_UNAVAILABLE',
  'CONTENT_GENERATION_FAILED',
]);

const QUESTION_SECTIONS: { type: ArticlePracticeQuestionType; key: string }[] = [
  { type: 'MULTIPLE_CHOICE', key: 'student.articlePractice.sectionChoice' },
  { type: 'FILL_IN_BLANK', key: 'student.articlePractice.sectionFill' },
  { type: 'SENTENCE', key: 'student.articlePractice.sectionSentence' },
];

const inputClass =
  'w-full rounded-lg border border-input px-3 py-2 text-sm outline-none transition-colors ease-out-fast focus:border-primary-500';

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
                ? 'cursor-not-allowed border-border text-foreground-faint'
                : checked
                  ? 'cursor-pointer border-primary-500 bg-accent text-accent-foreground'
                  : 'cursor-pointer border-border text-foreground-secondary hover:border-primary-400'
            }`}
          >
            <input
              type="radio"
              name={`question-${question.questionId}`}
              className="mt-0.5 accent-primary"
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
 * 作答态（POLA-99 单题滚动式 + POLA-93 部分提交）：题目按 QUESTION_SECTIONS
 * 顺序扁平化，一次只渲染当前一题。题目卡头部显示题型徽标、当前位置与已答
 * 进度；卡下方常驻「上一题 / 提交答案 / 下一题」三按钮（首题/末题对应导航
 * 置灰，submitting 期间全部禁用）。选择题选中后延迟约 400ms 自动前进到下
 * 一题（让用户看到选中高亮；手动翻题或卸载时清掉定时器），最后一题与前
 * 回改选同样适用；填空/造句不自动前进。提交按钮始终可点（仅 submitting
 * 禁用），未作答题目由页面层剥离出 payload。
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

  // 题目扁平化：按 QUESTION_SECTIONS 顺序（选择题 → 填空题 → 造句题），
  // 同题型内保持原数组顺序
  const flatQuestions = useMemo(
    () =>
      QUESTION_SECTIONS.flatMap(({ type }) => practice.questions.filter((q) => q.type === type)),
    [practice.questions],
  );
  const [currentIndex, setCurrentIndex] = useState(0);
  // 选择题自动前进定时器（手动翻题 / 卸载时清理，避免抢操作）
  const advanceTimerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (advanceTimerRef.current !== null) window.clearTimeout(advanceTimerRef.current);
    },
    [],
  );

  const total = flatQuestions.length;
  const current = flatQuestions[currentIndex];
  const answeredCount = flatQuestions.filter(
    (q) => (answers[q.questionId] ?? '').trim() !== '',
  ).length;

  function clearAdvanceTimer() {
    if (advanceTimerRef.current !== null) {
      window.clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
  }

  function goToIndex(index: number) {
    clearAdvanceTimer();
    setCurrentIndex(index);
  }

  function handleChoiceAnswer(questionId: number, answer: string) {
    onAnswer(questionId, answer);
    // 选中高亮停留约 400ms 后自动前进；最后一题不前进
    if (currentIndex >= total - 1) return;
    clearAdvanceTimer();
    advanceTimerRef.current = window.setTimeout(() => {
      advanceTimerRef.current = null;
      setCurrentIndex((prev) => Math.min(prev + 1, total - 1));
    }, 400);
  }

  const sectionKey =
    QUESTION_SECTIONS.find(({ type }) => type === current?.type)?.key ??
    'student.articlePractice.sectionChoice';

  return (
    <div className="space-y-5">
      {/* 文章卡片 + 生词面板（POLA-103-6）：md 及以上文章在左、生词框在右；
          移动端生词框折叠显示在文章下方。vocabulary 为空/缺失时整框不渲染。 */}
      <div className="lg:grid lg:grid-cols-[1fr_320px] lg:items-start lg:gap-4">
        <div className="rounded-2xl bg-card p-4 shadow-soft md:p-6">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-accent px-2.5 py-0.5 text-xs font-medium text-accent-foreground">
              {practice.level}
            </span>
            <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs text-muted-foreground">
              {practice.topicTitle}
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

      {/* AI 批改中横幅（POLA-93）：置于题目区上方，同时禁用所有输入控件 */}
      {submitting && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-2.5 rounded-lg bg-accent px-3.5 py-2.5 text-sm font-medium text-accent-foreground"
        >
          <Spinner />
          {t('student.articlePractice.grading')}
        </div>
      )}

      {/* 单题渲染（POLA-99）：题目卡头部 = 题型徽标 + 当前位置 + 已答进度 */}
      {current && (
        <section className="rounded-xl border border-border bg-card p-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-accent px-2.5 py-0.5 text-xs font-medium text-accent-foreground">
              {t(sectionKey)}
            </span>
            <span className="text-xs font-medium text-muted-foreground">
              {t('student.articlePractice.questionProgress', { index: currentIndex + 1, total })}
            </span>
            <span className="text-xs text-foreground-faint">
              {t('student.articlePractice.answeredCount', { answered: answeredCount, total })}
            </span>
          </div>
          <p className="mt-2.5 font-medium leading-relaxed text-foreground">
            <span className="mr-1.5 text-foreground-faint">{current.questionId}.</span>
            {current.prompt}
          </p>
          {current.type === 'MULTIPLE_CHOICE' ? (
            <ChoiceQuestion
              question={current}
              value={answers[current.questionId] ?? ''}
              disabled={submitting}
              onChange={(answer) => handleChoiceAnswer(current.questionId, answer)}
            />
          ) : current.type === 'FILL_IN_BLANK' ? (
            <input
              className={`${inputClass} mt-2.5`}
              value={answers[current.questionId] ?? ''}
              disabled={submitting}
              onChange={(e) => onAnswer(current.questionId, e.target.value)}
            />
          ) : (
            <textarea
              className={`${inputClass} mt-2.5 min-h-24`}
              value={answers[current.questionId] ?? ''}
              disabled={submitting}
              onChange={(e) => onAnswer(current.questionId, e.target.value)}
            />
          )}
        </section>
      )}

      {/* 底部三按钮（POLA-99）：上一题（左）｜提交答案（中）｜下一题（右）。
          首题/末题对应导航置灰；submitting 期间全部禁用；提交始终可点
          （部分提交，未作答题目由页面层剥离） */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button
          variant="secondary"
          size="lg"
          disabled={currentIndex === 0 || submitting}
          onClick={() => goToIndex(currentIndex - 1)}
        >
          {t('student.articlePractice.prevQuestion')}
        </Button>
        <Button size="lg" onClick={onSubmit} disabled={submitting}>
          {submitting && <Spinner />}
          {submitting ? t('student.articlePractice.submitting') : t('student.articlePractice.submit')}
        </Button>
        <Button
          variant="secondary"
          size="lg"
          disabled={currentIndex >= total - 1 || submitting}
          onClick={() => goToIndex(currentIndex + 1)}
        >
          {t('student.articlePractice.nextQuestion')}
        </Button>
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
  // SUBMITTED 态作答已落库：同样回显保存的作答（而非空白草稿）
  const useSavedAnswers = practice.status !== 'GENERATED';
  const answerByQuestion = new Map(
    (useSavedAnswers ? (practice.answers ?? []) : []).map((a) => [a.questionId, a.answer]),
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
      const answer = useSavedAnswers
        ? (answerByQuestion.get(q.questionId) ?? '')
        : (draftAnswers[q.questionId] ?? '');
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
  const [regenerating, setRegenerating] = useState(false);
  // 重新生成确认弹窗（POLA-115：window.confirm → shadcn Dialog）
  const [regenConfirmOpen, setRegenConfirmOpen] = useState(false);
  const [toast, setToast] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);
  // 学习计时（POLA-103-6）：作答态起点，提交时用同一起点计算 durationSec
  const studyStartedAtRef = useRef<number | null>(null);
  const [studyStartedAt, setStudyStartedAt] = useState(0);
  const [timerRunning, setTimerRunning] = useState(false);
  // 重新批改（SUBMITTED 态，POLA-103-4）
  const [regrading, setRegrading] = useState(false);
  // 总结流（POLA-103-7）
  const [summarizing, setSummarizing] = useState(false);
  const [savingKnowledge, setSavingKnowledge] = useState(false);
  const [knowledgeSaved, setKnowledgeSaved] = useState(false);
  /** 红X 移除的生词（纯前端 state；重新进入页面按已落库 summary 全量恢复）。 */
  const [removedVocab, setRemovedVocab] = useState<ReadonlySet<string>>(() => new Set());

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
  const submitted = useMemo(() => practice?.status === 'SUBMITTED', [practice]);

  /** 错误码 → toast 文案（复用 error.* 键，未知码回退 error.UNKNOWN）。 */
  function errorMessage(err: unknown): string {
    const code = err instanceof ApiError ? err.code : 'UNKNOWN';
    return t(`error.${code}`, { defaultValue: t('error.UNKNOWN') });
  }

  // 学习计时（POLA-103-6）：进入作答态（GENERATED practice 渲染 AnswerForm）
  // 时启动；practice 离开 GENERATED（提交完成 / 重新生成中替换）时停止。
  // 重新生成成功会拿到新的 GENERATED practice → 计时从头起算。
  useEffect(() => {
    if (practice && practice.status === 'GENERATED') {
      studyStartedAtRef.current = Date.now();
      setStudyStartedAt(studyStartedAtRef.current);
      setTimerRunning(true);
    } else {
      setTimerRunning(false);
    }
  }, [practice]);

  async function handleSubmit() {
    if (!practice) return;
    setSubmitting(true);
    setTimerRunning(false);
    setErrorKey(null);
    try {
      // 部分提交（POLA-93）：剥离未作答题目（trim 后为空的不进 payload）；
      // durationSec（POLA-103-6/103-4）：作答态起点起算的耗时秒数随 payload 落库
      const durationSec =
        studyStartedAtRef.current != null
          ? Math.max(1, Math.round((Date.now() - studyStartedAtRef.current) / 1000))
          : undefined;
      const res = await submitArticlePractice(
        practice.id,
        practice.questions
          .filter((q) => (answers[q.questionId] ?? '').trim() !== '')
          .map((q) => ({ questionId: q.questionId, answer: answers[q.questionId] })),
        durationSec,
      );
      setPractice(res);
    } catch (err) {
      // 两阶段提交（POLA-103-4）：LLM 失败作答已落库（SUBMITTED）——自动重拉
      // 预览进入「作答已保存」态，提供重新批改入口（计时由 practice effect 停止）；
      // 预览异常则按原错误渲染
      const code = err instanceof ApiError ? err.code : 'UNKNOWN';
      if (err instanceof ApiError && LLM_RETRYABLE_CODES.has(code)) {
        try {
          const preview = await fetchTodayArticlePracticePreview();
          if (preview.practice?.status === 'SUBMITTED') {
            setPractice(preview.practice);
            return;
          }
        } catch {
          // 预览失败 → 按原错误码渲染错误态
        }
      }
      setErrorKey(code);
      // 提交失败仍停留在作答态：计时从原起点继续
      setTimerRunning(true);
    } finally {
      setSubmitting(false);
    }
  }

  // 重新生成（POLA-103-6 / 后端 POLA-103-3）：仅 GENERATED 态显示与可调；
  // 确认弹窗（POLA-115 由 window.confirm 迁移 shadcn Dialog）确认后调 regenerate
  // 端点，成功用新 practice 替换并清空本地作答草稿
  async function handleRegenerate() {
    if (!practice || regenerating) return;
    setRegenConfirmOpen(false);
    setRegenerating(true);
    setErrorKey(null);
    try {
      const res = await regenerateArticlePractice(practice.id);
      setPractice(res);
      setAnswers({});
    } catch (err) {
      setErrorKey(err instanceof ApiError ? err.code : 'UNKNOWN');
    } finally {
      setRegenerating(false);
    }
  }

  /** 重新批改（SUBMITTED 态）：读已落库作答重试；失败保留提示态可再试。 */
  async function handleRegrade() {
    if (!practice || regrading) return;
    setRegrading(true);
    try {
      const res = await gradeArticlePractice(practice.id);
      setPractice(res);
    } catch (err) {
      setToast({ kind: 'error', message: errorMessage(err) });
    } finally {
      setRegrading(false);
    }
  }

  /** 生成总结（GRADED 态）：REFLECTOR 结构化总结并全量沉淀（刷新不丢）。 */
  async function handleSummarize() {
    if (!practice || summarizing) return;
    setSummarizing(true);
    try {
      const res = await summarizeArticlePractice(practice.id);
      setPractice(res);
      // 新总结全量恢复生词列表（清空本地移除标记）
      setRemovedVocab(new Set());
    } catch (err) {
      setToast({ kind: 'error', message: errorMessage(err) });
    } finally {
      setSummarizing(false);
    }
  }

  /** 生词红X 移除：纯前端 state，不调接口（重新进入页面按落库 summary 恢复）。 */
  function handleRemoveVocab(word: string) {
    setRemovedVocab((prev) => {
      const next = new Set(prev);
      next.add(word);
      return next;
    });
  }

  /** 入库：知识点全量 + 红X 移除后保留的生词（一个不剩传空数组，知识点仍入库）。 */
  async function handleSaveKnowledge() {
    if (!practice?.summary || savingKnowledge || knowledgeSaved) return;
    setSavingKnowledge(true);
    try {
      const keptWords = practice.summary.vocabulary
        .filter((v) => !removedVocab.has(v.word))
        .map((v) => v.word);
      await saveArticleKnowledge(practice.id, keptWords);
      setKnowledgeSaved(true);
      setToast({ kind: 'success', message: t('student.articlePractice.saveKnowledgeSuccess') });
    } catch (err) {
      setToast({ kind: 'error', message: errorMessage(err) });
    } finally {
      setSavingKnowledge(false);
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
        <p className="animate-scale-in rounded-lg bg-destructive-50 px-3 py-2 text-sm text-destructive">
          {t(`error.${errorKey}`, { defaultValue: t('error.UNKNOWN') })}
        </p>
      </div>
    );
  }

  if (!previewLoaded) {
    // 预览端点无 LLM 调用、响应极快：中性 Skeleton，不误报「生成中」
    return (
      <div className="mt-8 space-y-5">
        <div className="h-8 w-44 animate-pulse rounded-lg bg-border/70" />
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
          <h1 className="text-lg font-bold text-foreground">{t('student.articlePractice.title')}</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">{t('student.articlePractice.description')}</p>
        </div>

        <div className="animate-fade-in-up rounded-2xl bg-card p-6 shadow-soft md:p-8">
          <h2 className="text-sm font-semibold text-muted-foreground">{t('student.articlePractice.topicCardTitle')}</h2>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-accent px-2.5 py-0.5 text-xs font-medium text-accent-foreground">
              {topicCard.level}
            </span>
            <span className="text-xl font-bold text-foreground">{topicCard.topicTitle}</span>
          </div>
          {/* Topic 说明（POLA-92-2 引入，未合入时字段缺失不渲染） */}
          {topicCard.topicDescription && (
            <p className="mt-2 text-sm leading-relaxed text-foreground-tertiary">{topicCard.topicDescription}</p>
          )}
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
            {t('student.articlePractice.topicCardNote')}
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Button size="lg" onClick={() => void startGeneration()}>
              {t('student.articlePractice.generateNow')}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (!practice) {
    // 文章生成 LLM 延时明显：Skeleton + 明确的「生成中」提示，避免白屏感
    return (
      <div className="mt-8 space-y-5">
        <div className="h-8 w-44 animate-pulse rounded-lg bg-border/70" />
        <div className="rounded-2xl bg-card p-4 shadow-soft md:p-6">
          <div className="flex items-center gap-2.5 text-sm text-primary">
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
          <h1 className="text-lg font-bold text-foreground">{t('student.articlePractice.title')}</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">{t('student.articlePractice.description')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* 学习计时（POLA-103-6）：仅作答态展示，参考用不阻塞操作。
              studyStartedAt 由 effect 在进入作答态时写入，>0 守卫避免首帧
              用未初始化起点渲染出错误时长 */}
          {practice.status === 'GENERATED' && studyStartedAt > 0 && (
            <StudyTimer
              startedAt={studyStartedAt}
              running={timerRunning}
              labelKey="student.articlePractice.timerLabel"
            />
          )}
          {/* 重新生成（POLA-103-6）：仅 GENERATED 态显示（SUBMITTED / GRADED
              隐藏，与后端 409 守卫一致） */}
          {practice.status === 'GENERATED' && (
            <Button
              variant="secondary"
              size="lg"
              onClick={() => setRegenConfirmOpen(true)}
              disabled={regenerating}
            >
              {regenerating && <Spinner />}
              {regenerating
                ? t('student.articlePractice.regenerating')
                : t('student.articlePractice.regenerate')}
            </Button>
          )}
          {/* 复制上下文（POLA-84-2 需求点 2b）：作答态与结果态均可用 */}
          <Button variant="secondary" size="lg" onClick={() => void handleCopyContext()}>
            <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" className="h-4 w-4">
              <path d="M7 3.5A1.5 1.5 0 018.5 2h5A1.5 1.5 0 0115 3.5v9A1.5 1.5 0 0113.5 14h-5A1.5 1.5 0 017 12.5v-9zM8.5 3a.5.5 0 00-.5.5v9a.5.5 0 00.5.5h5a.5.5 0 00.5-.5v-9a.5.5 0 00-.5-.5h-5z" />
              <path d="M5 5.5A.5.5 0 004.5 5h-.75A1.75 1.75 0 002 6.75v9.5A1.75 1.75 0 003.75 18h6.5A1.75 1.75 0 0012 16.25v-.75a.5.5 0 00-1 0v.75a.75.75 0 01-.75.75h-6.5a.75.75 0 01-.75-.75v-9.5A.75.75 0 013.75 6h.75a.5.5 0 00.5-.5z" />
            </svg>
            {t('student.articlePractice.copyContext')}
          </Button>
        </div>
      </div>

      {/* 当日练习已批改：直接只读结果态（同日幂等，后端不重复生成） */}
      {graded && (
        <p className="rounded-lg bg-success-50 px-3 py-2 text-sm text-success-700">
          {t('student.articlePractice.alreadyGradedNote')}
        </p>
      )}

      {/* 作答已保存、批改未完成（SUBMITTED 态，POLA-103-4）：提示 + 重新批改入口 */}
      {submitted && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-warning-50 px-4 py-3">
          <p className="text-sm text-warning-700">{t('student.articlePractice.submittedNote')}</p>
          <Button size="lg" onClick={() => void handleRegrade()} disabled={regrading}>
            {regrading && <Spinner />}
            {t('student.articlePractice.regrade')}
          </Button>
        </div>
      )}

      {/* 划词助手（POLA-84 需求点 4）：覆盖文章与题目区域 */}
      <WordSelectionAssistant topicId={practice.topicId}>
        <div key={practice.status} className="animate-fade-in-up">
          {graded ? (
            <ArticlePracticeView
              practice={practice}
              removedVocab={removedVocab}
              onRemoveVocab={handleRemoveVocab}
            />
          ) : submitted ? (
            /* 作答从后端 answers 只读回显（无批改徽标/得分/总评） */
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

      {/* 总结流动作区（POLA-103-7）：未总结 → 「总结」；已总结 → 「入库」 */}
      {graded && practice.summary == null && (
        <Button size="lg" onClick={() => void handleSummarize()} disabled={summarizing}>
          {summarizing && <Spinner />}
          {summarizing
            ? t('student.articlePractice.summarizing')
            : t('student.articlePractice.summarize')}
        </Button>
      )}
      {graded && practice.summary != null && (
        <Button
          size="lg"
          onClick={() => void handleSaveKnowledge()}
          disabled={savingKnowledge || knowledgeSaved}
        >
          {savingKnowledge && <Spinner />}
          {knowledgeSaved
            ? t('student.articlePractice.saveKnowledgeDone')
            : t('student.articlePractice.saveKnowledge')}
        </Button>
      )}

      {/* 重新生成确认弹窗（POLA-115）：替代 window.confirm，主题/i18n/焦点管理随全站口径 */}
      <Dialog open={regenConfirmOpen} onOpenChange={setRegenConfirmOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t('student.articlePractice.regenerateConfirmTitle')}</DialogTitle>
            <DialogDescription>{t('student.articlePractice.regenerateConfirm')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setRegenConfirmOpen(false)} disabled={regenerating} autoFocus>
              {t('common.cancel')}
            </Button>
            <Button onClick={() => void handleRegenerate()} disabled={regenerating}>
              {t('student.articlePractice.regenerate')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 练习记录入口（POLA-79-3 页面） */}
      <Link
        to="/practice-history"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-primary transition-colors ease-out-fast hover:text-primary-700"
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
              ? 'border border-success-100 bg-success-50 text-success-700'
              : 'border border-destructive-100 bg-destructive-50 text-destructive'
          }`}
        >
          <svg
            viewBox="0 0 20 20"
            fill="currentColor"
            aria-hidden="true"
            className={`h-4 w-4 shrink-0 ${toast.kind === 'success' ? 'text-success-500' : 'text-destructive-500'}`}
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
