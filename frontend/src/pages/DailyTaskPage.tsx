import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ApiError } from '../lib/api';
import { Skeleton } from '@/components/ui/skeleton';
import StudyTimer from '../components/StudyTimer';
import WordSelectionAssistant from '../components/WordSelectionAssistant';
import {
  fetchDailyTask,
  submitPractice,
  type DailyTask,
  type SrsGrade,
  type SubmitPracticeResult,
  type SrsReviewExercise,
} from '../lib/student';
import { Table, TableBody, TableCell, TableRow } from '@/components/ui/table';

/**
 * 每日任务四阶段流程页（§4，POLA-60-5 视觉升级）：
 * 定向输入 → 温故微练 → 情景输出 → 批改反馈。
 * 顶部步骤指示条（当前步高亮、完成步打勾）；文案全部走 i18n 键；日期/数字格式化用 Intl API。
 */

type Stage = 1 | 2 | 3 | 4;

const SRS_GRADES: SrsGrade[] = ['AGAIN', 'HARD', 'GOOD', 'EASY'];

/** 自评四档的选中态配色（分段按钮选中时文字色）。 */
const GRADE_COLORS: Record<SrsGrade, string> = {
  AGAIN: 'text-destructive',
  HARD: 'text-warning',
  GOOD: 'text-primary',
  EASY: 'text-success',
};

const inputClass =
  'w-full rounded-lg border border-input px-3 py-2 text-sm outline-none transition-colors ease-out-fast focus:border-primary-500 focus:ring-2 focus:ring-accent-100';

const primaryButtonClass =
  'inline-flex items-center justify-center gap-2 rounded-lg bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground shadow-soft transition-all duration-200 ease-out-fast hover:bg-primary-700 hover:shadow-glow disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none';

/** 提交/批改中的行内 spinner。 */
function Spinner() {
  return (
    <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
    </svg>
  );
}

/** 顶部步骤指示条：当前步高亮（brand 底白字），完成步打勾，未达步弱化；窄屏只显示序号。 */
function StageIndicator({ stage }: { stage: Stage }) {
  const { t } = useTranslation();
  return (
    <ol className="flex items-center gap-1 sm:gap-1.5">
      {[1, 2, 3, 4].map((s, i) => {
        const value = s as Stage;
        const active = value === stage;
        const done = value < stage;
        return (
          <li key={s} className="flex items-center gap-1 sm:gap-1.5">
            {i > 0 && (
              <span
                aria-hidden="true"
                className={`h-0.5 w-3 rounded-full transition-colors duration-200 sm:w-5 ${
                  value <= stage ? 'bg-primary-400' : 'bg-border'
                }`}
              />
            )}
            <span
              className={`flex items-center gap-1.5 rounded-full px-2 py-1 text-xs transition-colors duration-200 ease-out-fast sm:px-2.5 ${
                active
                  ? 'bg-primary font-semibold text-primary-foreground shadow-glow'
                  : done
                    ? 'bg-accent text-accent-foreground'
                    : 'bg-secondary text-foreground-faint'
              }`}
            >
              <span
                className={`flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold ${
                  active
                    ? 'bg-primary-foreground/20 text-primary-foreground'
                    : done
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-border text-muted-foreground'
                }`}
              >
                {done ? (
                  <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" className="h-3 w-3">
                    <path
                      fillRule="evenodd"
                      d="M16.7 5.3a.75.75 0 010 1.06l-7.5 7.5a.75.75 0 01-1.06 0l-3.5-3.5a.75.75 0 111.06-1.06l2.97 2.97 6.97-6.97a.75.75 0 011.06 0z"
                      clipRule="evenodd"
                    />
                  </svg>
                ) : (
                  value
                )}
              </span>
              <span className="hidden sm:inline">{t(`student.dailyTask.stage${s}`)}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** 今日 Topic 常驻卡（POLA-94）：置于步骤指示条之上，四个阶段切换时始终可见。 */
function TodayTopicCard({ task }: { task: DailyTask }) {
  const { t } = useTranslation();
  return (
    <div className="rounded-2xl border border-accent-100 bg-accent/60 p-4 shadow-soft">
      <p className="text-xs font-semibold uppercase tracking-wide text-primary">
        {t('student.dailyTask.todayTopicLabel')}
      </p>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <h2 className="text-base font-bold text-foreground">{task.topicTitle}</h2>
        {task.grammarFocus && (
          <span className="rounded-full bg-card px-2.5 py-0.5 text-xs text-accent-foreground shadow-soft">
            {task.grammarFocus}
          </span>
        )}
      </div>
      {task.topicDescription && (
        <p className="mt-1.5 text-sm leading-relaxed text-foreground-tertiary">{task.topicDescription}</p>
      )}
    </div>
  );
}

/** 阶段 1：输入卡片（词条释义/变位取自字典，§3.1）。catch-up 日不学新内容，仅展示补课说明。 */
function InputStage({ task, onContinue }: { task: DailyTask; onContinue: () => void }) {
  const { t, i18n } = useTranslation();
  const useZh = i18n.language === 'zh-CN';

  if (task.catchUpMode) {
    return (
      <section className="space-y-5">
        <div className="rounded-xl bg-warning-50 p-4">
          <h2 className="text-base font-bold text-warning-800">{t('student.dailyTask.catchUpTitle')}</h2>
          <p className="mt-1 text-sm text-warning-700">{t('student.dailyTask.catchUpNotice')}</p>
        </div>
        <button type="button" onClick={onContinue} className={primaryButtonClass}>
          {t('student.dailyTask.continue')}
        </button>
      </section>
    );
  }

  return (
    <section className="space-y-5">
      <div>
        <h2 className="text-xl font-bold text-foreground">{task.topicTitle}</h2>
        {task.grammarFocus && (
          <p className="mt-1 text-sm text-muted-foreground">
            {t('student.dailyTask.grammarFocus', { focus: task.grammarFocus })}
          </p>
        )}
      </div>

      <div>
        <h3 className="text-sm font-semibold text-foreground-tertiary">{t('student.dailyTask.vocabTitle')}</h3>
        <ul className="mt-2 divide-y divide-border-faint overflow-hidden rounded-xl border border-border bg-card">
          {task.inputCard.vocab.map((v) => (
            <li
              key={v.vocabEntryId}
              className="flex items-baseline gap-3 px-3.5 py-2 transition-colors duration-150 hover:bg-accent/60 sm:px-4"
            >
              <span className="shrink-0 font-medium text-foreground">{v.word}</span>
              <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
                {useZh ? v.translationZh : v.translationEn}
              </span>
              <span className="shrink-0 text-xs text-foreground-faint">
                {v.type}
                {v.gender ? ` · ${t(v.gender === 'M' ? 'student.dailyTask.genderM' : 'student.dailyTask.genderF')}` : ''}
              </span>
            </li>
          ))}
        </ul>
      </div>

      {task.inputCard.conjugation && (
        <div>
          <h3 className="text-sm font-semibold text-foreground-tertiary">
            {t('student.dailyTask.conjugationTitle', { tense: task.inputCard.conjugation.tense })}
          </h3>
          <div className="mt-2 overflow-x-auto rounded-xl border border-border bg-card">
            <Table className="text-[13px]">
              <TableBody>
                {Object.entries(task.inputCard.conjugation.forms).map(([person, form]) => (
                  <TableRow key={person} className="transition-colors duration-150 last:border-b-0 hover:bg-accent/60">
                    <TableCell className="px-4 text-muted-foreground">{person}</TableCell>
                    <TableCell className="px-4 font-medium text-foreground">{form}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      )}

      <div className="rounded-xl bg-accent p-3.5">
        <h3 className="text-sm font-semibold text-accent-foreground">{t('student.dailyTask.goldenPhraseTitle')}</h3>
        <p className="mt-1 text-lg font-medium text-foreground">{task.inputCard.goldenPhrase}</p>
      </div>

      <button type="button" onClick={onContinue} className={primaryButtonClass}>
        {t('student.dailyTask.continue')}
      </button>
    </section>
  );
}

/** LISTENING 听力播报（Web Speech API，es-ES 本地 TTS 合成，无服务端音频）。 */
function speakSpanish(text: string): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return false;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'es-ES';
    utterance.rate = 0.9;
    const spanishVoice = window.speechSynthesis
      .getVoices()
      .find((v) => v.lang.toLowerCase().startsWith('es'));
    if (spanishVoice) utterance.voice = spanishVoice;
    window.speechSynthesis.speak(utterance);
    return true;
  } catch {
    return false;
  }
}

/** 阶段 2：SRS 微练（四题型，§4 阶段 2；作答 + 自评四档，§4.2）。 */
function ReviewStage({
  exercises,
  onDone,
}: {
  exercises: SrsReviewExercise[];
  onDone: (answers: { vocabId: number; exerciseType: string; userAnswer: string; selfGrade: SrsGrade }[]) => void;
}) {
  const { t } = useTranslation();
  const [index, setIndex] = useState(0);
  const [answer, setAnswer] = useState('');
  const [answers, setAnswers] = useState<
    { vocabId: number; exerciseType: string; userAnswer: string; selfGrade: SrsGrade }[]
  >([]);
  const [ttsAvailable, setTtsAvailable] = useState(true);
  /** 分段按钮的瞬时选中态：点亮后短暂停留再进入下一题（纯展示，评分数据不变）。 */
  const [pendingGrade, setPendingGrade] = useState<SrsGrade | null>(null);

  if (exercises.length === 0) {
    return (
      <section className="space-y-5">
        <p className="rounded-xl bg-muted p-4 text-sm text-muted-foreground">
          {t('student.dailyTask.noDueReviews')}
        </p>
        <button type="button" onClick={() => onDone([])} className={primaryButtonClass}>
          {t('student.dailyTask.continue')}
        </button>
      </section>
    );
  }

  const exercise = exercises[index];
  const isListening = exercise.exerciseType === 'LISTENING';
  const isSentence = exercise.exerciseType === 'SENTENCE';

  function playAudio() {
    setTtsAvailable(speakSpanish(exercise.word));
  }

  function grade(selfGrade: SrsGrade) {
    if (pendingGrade) return;
    setPendingGrade(selfGrade);
    // 选中态高亮 ~160ms 后推进，让用户看到自己的选择
    window.setTimeout(() => {
      const next = [
        ...answers,
        { vocabId: exercise.vocabId, exerciseType: exercise.exerciseType, userAnswer: answer, selfGrade },
      ];
      setAnswers(next);
      setAnswer('');
      setPendingGrade(null);
      if (index + 1 >= exercises.length) {
        onDone(next);
      } else {
        setIndex(index + 1);
      }
    }, 160);
  }

  return (
    <section className="space-y-5">
      <div className="flex items-center justify-between text-xs text-foreground-faint">
        <span>{t('student.dailyTask.reviewProgress', { current: index + 1, total: exercises.length })}</span>
        <span className="h-1 w-24 overflow-hidden rounded-full bg-secondary">
          <span
            className="block h-full rounded-full bg-primary-400 transition-all duration-200 ease-out-fast"
            style={{ width: `${((index + 1) / exercises.length) * 100}%` }}
          />
        </span>
      </div>
      <div key={exercise.vocabId + exercise.exerciseType} className="animate-fade-in-up rounded-xl border border-border bg-card p-4">
        <p className="text-xs uppercase tracking-wide text-primary">{exercise.exerciseType}</p>
        <p className="mt-2 text-lg font-medium text-foreground">{exercise.prompt}</p>

        {isListening ? (
          <div className="mt-4 space-y-3">
            <button
              type="button"
              onClick={playAudio}
              className="rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-accent-foreground transition-colors ease-out-fast hover:bg-accent-100"
            >
              🔊 {t('student.dailyTask.playAudio')}
            </button>
            {!ttsAvailable && (
              <p className="text-xs text-destructive-500">{t('student.dailyTask.ttsUnavailable')}</p>
            )}
            <div className="grid gap-2 sm:grid-cols-2">
              {(exercise.options ?? []).map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setAnswer(option)}
                  className={`rounded-lg border px-3 py-2 text-left text-sm transition-all duration-150 ease-out-fast ${
                    answer === option
                      ? 'border-primary-500 bg-accent text-accent-foreground shadow-soft'
                      : 'border-border text-foreground-secondary hover:border-primary-400'
                  }`}
                >
                  {option}
                </button>
              ))}
            </div>
          </div>
        ) : isSentence ? (
          <textarea
            className={`${inputClass} mt-4 min-h-24`}
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
            placeholder={t('student.dailyTask.sentencePlaceholder')}
            autoFocus
          />
        ) : (
          <input
            className={`${inputClass} mt-4`}
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
            placeholder={t('student.dailyTask.exerciseAnswerPlaceholder')}
            autoFocus
          />
        )}
      </div>

      <div>
        <p className="text-sm text-muted-foreground">{t('student.dailyTask.selfGradeTitle')}</p>
        <div
          role="group"
          aria-label={t('student.dailyTask.selfGradeTitle')}
          className={`mt-2 flex rounded-xl bg-secondary/80 p-1 transition-opacity ${answer.trim() ? '' : 'opacity-40'}`}
        >
          {SRS_GRADES.map((g) => {
            const selected = pendingGrade === g;
            return (
              <button
                key={g}
                type="button"
                onClick={() => grade(g)}
                disabled={!answer.trim()}
                className={`flex-1 rounded-lg px-2 py-2 text-sm font-medium transition-all duration-150 ease-out-fast ${
                  selected
                    ? `animate-scale-in bg-card font-semibold shadow-soft ${GRADE_COLORS[g]}`
                    : 'text-muted-foreground hover:bg-card/60 hover:text-foreground-secondary'
                }`}
              >
                {t(`student.dailyTask.grade${g}`)}
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}

/** 阶段 3：情景输出（catch-up 日无情景问题 → 作答可留空直接提交）。 */
function ScenarioStage({
  question,
  onSubmit,
  busy,
}: {
  question: string;
  onSubmit: (answer: string) => void;
  busy: boolean;
}) {
  const { t } = useTranslation();
  const [answer, setAnswer] = useState('');
  const optional = !question.trim();

  if (optional) {
    return (
      <section className="space-y-5">
        <div className="rounded-xl bg-muted p-4">
          <h3 className="text-sm font-semibold text-foreground-tertiary">{t('student.dailyTask.reviewOnlyTitle')}</h3>
          <p className="mt-1 text-sm text-muted-foreground">{t('student.dailyTask.reviewOnlyNotice')}</p>
        </div>
        <button type="button" onClick={() => onSubmit('')} disabled={busy} className={primaryButtonClass}>
          {busy && <Spinner />}
          {busy ? t('student.dailyTask.submitting') : t('student.dailyTask.submit')}
        </button>
      </section>
    );
  }

  return (
    <section className="space-y-5">
      <div className="rounded-xl bg-accent p-4">
        <h3 className="text-sm font-semibold text-accent-foreground">{t('student.dailyTask.scenarioTitle')}</h3>
        <p className="mt-2 text-lg font-medium leading-relaxed text-foreground">{question}</p>
      </div>
      <textarea
        className={`${inputClass} min-h-32`}
        value={answer}
        onChange={(e) => setAnswer(e.target.value)}
        placeholder={t('student.dailyTask.scenarioPlaceholder')}
      />
      <button
        type="button"
        onClick={() => onSubmit(answer)}
        disabled={busy || !answer.trim()}
        className={primaryButtonClass}
      >
        {busy && <Spinner />}
        {busy ? t('student.dailyTask.submitting') : t('student.dailyTask.submit')}
      </button>
    </section>
  );
}

/** 阶段 4：批改反馈（corrections + errorTags + SRS 更新 + 掌握度）。 */
function FeedbackStage({ result }: { result: SubmitPracticeResult }) {
  const { t, i18n } = useTranslation();

  const dateFormatter = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }),
    [i18n.language],
  );
  const percentFormatter = useMemo(
    () => new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 0 }),
    [i18n.language],
  );

  const skills: ('VOCAB' | 'GRAMMAR' | 'LISTENING' | 'OUTPUT')[] = ['VOCAB', 'GRAMMAR', 'LISTENING', 'OUTPUT'];

  return (
    <section className="space-y-5">
      <div className="animate-scale-in rounded-2xl bg-gradient-to-br from-primary-500 to-primary p-6 text-center text-primary-foreground shadow-soft">
        <p className="text-sm text-primary-foreground/80">{t('student.dailyTask.scoreTitle')}</p>
        <p className="mt-1 text-5xl font-bold">{result.score}</p>
      </div>

      <div>
        <h3 className="text-sm font-semibold text-foreground-tertiary">{t('student.dailyTask.correctionsTitle')}</h3>
        {result.corrections.length === 0 ? (
          <p className="mt-2 animate-scale-in rounded-xl bg-success-50 p-4 text-sm text-success-700">
            {t('student.dailyTask.noCorrections')}
          </p>
        ) : (
          <ul className="mt-2 space-y-3">
            {result.corrections.map((c, i) => (
              <li key={i} className="rounded-xl border border-border bg-card p-4">
                <p className="text-sm text-foreground-faint line-through">{c.original}</p>
                <p className="mt-1 font-medium text-success-700">{c.nativeAlternative}</p>
                <p className="mt-1 text-sm text-foreground-tertiary">{c.explanation}</p>
                {c.errorTags.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {c.errorTags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-full bg-warning-50 px-2.5 py-0.5 text-xs text-warning-700"
                      >
                        {t(`errorTag.${tag}`, { defaultValue: tag })}
                      </span>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {result.srsUpdates.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold text-foreground-tertiary">{t('student.dailyTask.srsUpdatesTitle')}</h3>
          <ul className="mt-2 divide-y divide-border-faint overflow-hidden rounded-xl border border-border bg-card">
            {result.srsUpdates.map((u) => (
              <li key={u.vocabId} className="px-3.5 py-2 text-sm text-foreground-tertiary">
                <span className="font-medium text-foreground">#{u.vocabId}</span> ·{' '}
                {t(`student.dailyTask.grade${u.grade}`)} ·{' '}
                {t('student.dailyTask.srsNextReview', {
                  date: dateFormatter.format(new Date(u.nextReviewAt)),
                  days: u.nextIntervalDays,
                })}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-xl border border-border bg-card p-4">
          <h3 className="text-sm font-semibold text-foreground-tertiary">{t('student.dailyTask.masteryTitle')}</h3>
          <p className="mt-2 text-2xl font-bold text-primary">
            {percentFormatter.format(result.newMasteryScore)}
          </p>
        </div>
        <div className="rounded-xl border border-border bg-card p-4">
          <h3 className="text-sm font-semibold text-foreground-tertiary">{t('student.dailyTask.skillTitle')}</h3>
          <ul className="mt-2 space-y-1.5">
            {skills.map((skill) => (
              <li key={skill} className="flex items-center gap-2 text-sm">
                <span className="w-16 text-muted-foreground">{t(`student.dailyTask.skill${skill}`)}</span>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-secondary">
                  <div className="h-full rounded-full bg-primary-500" style={{ width: `${result.skillMastery[skill] * 100}%` }} />
                </div>
                <span className="w-10 text-right text-foreground-tertiary">{percentFormatter.format(result.skillMastery[skill])}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <Link to="/" className={primaryButtonClass}>
        {t('student.dailyTask.backHome')}
      </Link>
    </section>
  );
}

export default function DailyTaskPage() {
  const { t } = useTranslation();
  const [task, setTask] = useState<DailyTask | null>(null);
  const [stage, setStage] = useState<Stage>(1);
  const [srsAnswers, setSrsAnswers] = useState<
    { vocabId: number; exerciseType: string; userAnswer: string; selfGrade: SrsGrade }[]
  >([]);
  const [result, setResult] = useState<SubmitPracticeResult | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const startedAtRef = useRef<number>(Date.now());

  useEffect(() => {
    fetchDailyTask()
      .then(setTask)
      .catch((err) => setErrorKey(err instanceof ApiError ? err.code : 'UNKNOWN'));
  }, []);

  async function handleSubmitScenario(scenarioAnswer: string) {
    if (!task) return;
    setBusy(true);
    setErrorKey(null);
    try {
      const res = await submitPractice({
        topicId: task.topicId,
        durationSec: Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000)),
        srsAnswers,
        scenarioAnswer,
        scenarioQuestion: task.scenarioQuestion,
      });
      setResult(res);
      setStage(4);
    } catch (err) {
      setErrorKey(err instanceof ApiError ? err.code : 'UNKNOWN');
    } finally {
      setBusy(false);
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

  if (!task) {
    return (
      <div className="mt-8 space-y-5">
        <div className="h-8 w-44 animate-pulse rounded-lg bg-border/70" />
        <div className="rounded-2xl bg-card p-4 shadow-soft md:p-6">
          <Skeleton rows={5} />
        </div>
      </div>
    );
  }

  return (
    <div className="mt-8 space-y-5">
      {/* 今日 Topic 常驻卡：步骤指示条之上，四阶段始终可见（POLA-94） */}
      <TodayTopicCard task={task} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h1 className="text-lg font-bold text-foreground">{t('student.dailyTask.title')}</h1>
          {task.catchUpMode && (
            <span className="rounded-full bg-warning-100 px-2.5 py-0.5 text-xs font-medium text-warning-700">
              {t('student.dailyTask.catchUpBadge')}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {/* 学习计时（POLA-103-6）：会话起点与 durationSec 上报同源
              （startedAtRef，页面挂载即会话开始），仅参考展示不阻塞操作；
              进入批改反馈阶段停止 */}
          <StudyTimer
            startedAt={startedAtRef.current}
            running={stage !== 4}
            labelKey="student.dailyTask.timerLabel"
          />
          <StageIndicator stage={stage} />
        </div>
      </div>

      {/* 划词添加生词：包裹四阶段学习内容（POLA-72-4） */}
      <WordSelectionAssistant topicId={task.topicId}>
        {/* key=stage：切换阶段时整卡重新入场（fade-in-up 只播一次） */}
        <div key={stage} className="animate-fade-in-up rounded-2xl bg-card p-4 shadow-soft md:p-6">
          {stage === 1 && <InputStage task={task} onContinue={() => setStage(2)} />}
          {stage === 2 && (
            <ReviewStage
              exercises={task.srsReview}
              onDone={(answers) => {
                setSrsAnswers(answers);
                setStage(3);
              }}
            />
          )}
          {stage === 3 && (
            <ScenarioStage question={task.scenarioQuestion} onSubmit={handleSubmitScenario} busy={busy} />
          )}
          {stage === 4 && result && <FeedbackStage result={result} />}
        </div>
      </WordSelectionAssistant>
    </div>
  );
}
