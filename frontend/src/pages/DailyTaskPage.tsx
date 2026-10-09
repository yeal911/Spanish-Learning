import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ApiError } from '../lib/api';
import {
  fetchDailyTask,
  submitPractice,
  type DailyTask,
  type SrsGrade,
  type SubmitPracticeResult,
  type SrsReviewExercise,
} from '../lib/student';

/**
 * 每日任务四阶段流程页（§4）：
 * 定向输入 → 温故微练 → 情景输出 → 批改反馈。
 * 文案全部走 i18n 键；日期/数字格式化用 Intl API。
 */

type Stage = 1 | 2 | 3 | 4;

const SRS_GRADES: SrsGrade[] = ['AGAIN', 'HARD', 'GOOD', 'EASY'];

const inputClass =
  'w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm outline-none transition-colors focus:border-brand-500 focus:ring-2 focus:ring-brand-100';

const primaryButtonClass =
  'rounded-lg bg-brand-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-brand-700 disabled:opacity-50';

function StageIndicator({ stage }: { stage: Stage }) {
  const { t } = useTranslation();
  const labels = [1, 2, 3, 4].map((s) => t(`student.dailyTask.stage${s}`));
  return (
    <ol className="flex items-center gap-2 text-xs">
      {labels.map((label, i) => {
        const value = (i + 1) as Stage;
        const active = value === stage;
        const done = value < stage;
        return (
          <li
            key={label}
            className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 ${
              active ? 'bg-brand-600 text-white' : done ? 'bg-brand-50 text-brand-700' : 'bg-neutral-100 text-neutral-400'
            }`}
          >
            <span className="font-semibold">{value}</span>
            <span>{label}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** 阶段 1：输入卡片（词条释义/变位取自字典，§3.1）。catch-up 日不学新内容，仅展示补课说明。 */
function InputStage({ task, onContinue }: { task: DailyTask; onContinue: () => void }) {
  const { t, i18n } = useTranslation();
  const useZh = i18n.language === 'zh-CN';

  if (task.catchUpMode) {
    return (
      <section className="space-y-6">
        <div className="rounded-xl bg-amber-50 p-4">
          <h2 className="text-base font-bold text-amber-800">{t('student.dailyTask.catchUpTitle')}</h2>
          <p className="mt-1 text-sm text-amber-700">{t('student.dailyTask.catchUpNotice')}</p>
        </div>
        <button type="button" onClick={onContinue} className={primaryButtonClass}>
          {t('student.dailyTask.continue')}
        </button>
      </section>
    );
  }

  return (
    <section className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-neutral-800">{task.topicTitle}</h2>
        {task.grammarFocus && (
          <p className="mt-1 text-sm text-neutral-500">
            {t('student.dailyTask.grammarFocus', { focus: task.grammarFocus })}
          </p>
        )}
      </div>

      <div>
        <h3 className="text-sm font-semibold text-neutral-600">{t('student.dailyTask.vocabTitle')}</h3>
        <ul className="mt-2 grid gap-2 sm:grid-cols-2">
          {task.inputCard.vocab.map((v) => (
            <li key={v.vocabEntryId} className="rounded-xl border border-neutral-200 bg-white p-3">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-semibold text-neutral-800">{v.word}</span>
                <span className="text-xs text-neutral-400">
                  {v.type}
                  {v.gender ? ` · ${t(v.gender === 'M' ? 'student.dailyTask.genderM' : 'student.dailyTask.genderF')}` : ''}
                </span>
              </div>
              <p className="mt-1 text-sm text-neutral-500">{useZh ? v.translationZh : v.translationEn}</p>
            </li>
          ))}
        </ul>
      </div>

      {task.inputCard.conjugation && (
        <div>
          <h3 className="text-sm font-semibold text-neutral-600">
            {t('student.dailyTask.conjugationTitle', { tense: task.inputCard.conjugation.tense })}
          </h3>
          <div className="mt-2 overflow-x-auto rounded-xl border border-neutral-200 bg-white">
            <table className="w-full text-sm">
              <tbody>
                {Object.entries(task.inputCard.conjugation.forms).map(([person, form]) => (
                  <tr key={person} className="border-b border-neutral-100 last:border-b-0">
                    <td className="px-4 py-2 text-neutral-500">{person}</td>
                    <td className="px-4 py-2 font-medium text-neutral-800">{form}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="rounded-xl bg-brand-50 p-4">
        <h3 className="text-sm font-semibold text-brand-700">{t('student.dailyTask.goldenPhraseTitle')}</h3>
        <p className="mt-1 text-lg font-medium text-neutral-800">{task.inputCard.goldenPhrase}</p>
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

  if (exercises.length === 0) {
    return (
      <section className="space-y-6">
        <p className="rounded-xl bg-neutral-50 p-4 text-sm text-neutral-500">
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
    const next = [...answers, { vocabId: exercise.vocabId, exerciseType: exercise.exerciseType, userAnswer: answer, selfGrade }];
    setAnswers(next);
    setAnswer('');
    if (index + 1 >= exercises.length) {
      onDone(next);
    } else {
      setIndex(index + 1);
    }
  }

  return (
    <section className="space-y-5">
      <p className="text-xs text-neutral-400">
        {t('student.dailyTask.reviewProgress', { current: index + 1, total: exercises.length })}
      </p>
      <div className="rounded-xl border border-neutral-200 bg-white p-4">
        <p className="text-xs uppercase tracking-wide text-brand-600">{exercise.exerciseType}</p>
        <p className="mt-2 text-lg font-medium text-neutral-800">{exercise.prompt}</p>

        {isListening ? (
          <div className="mt-4 space-y-3">
            <button
              type="button"
              onClick={playAudio}
              className="rounded-lg bg-brand-50 px-4 py-2.5 text-sm font-semibold text-brand-700 transition-colors hover:bg-brand-100"
            >
              🔊 {t('student.dailyTask.playAudio')}
            </button>
            {!ttsAvailable && (
              <p className="text-xs text-red-500">{t('student.dailyTask.ttsUnavailable')}</p>
            )}
            <div className="grid gap-2 sm:grid-cols-2">
              {(exercise.options ?? []).map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setAnswer(option)}
                  className={`rounded-lg border px-3 py-2 text-left text-sm transition-colors ${
                    answer === option
                      ? 'border-brand-500 bg-brand-50 text-brand-700'
                      : 'border-neutral-200 text-neutral-700 hover:border-brand-400'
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
        <p className="text-sm text-neutral-500">{t('student.dailyTask.selfGradeTitle')}</p>
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {SRS_GRADES.map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => grade(g)}
              disabled={!answer.trim()}
              className="rounded-lg border border-neutral-200 px-3 py-2 text-sm text-neutral-700 transition-colors hover:border-brand-500 hover:text-brand-700 disabled:opacity-40"
            >
              {t(`student.dailyTask.grade${g}`)}
            </button>
          ))}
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
        <div className="rounded-xl bg-neutral-50 p-4">
          <h3 className="text-sm font-semibold text-neutral-600">{t('student.dailyTask.reviewOnlyTitle')}</h3>
          <p className="mt-1 text-sm text-neutral-500">{t('student.dailyTask.reviewOnlyNotice')}</p>
        </div>
        <button type="button" onClick={() => onSubmit('')} disabled={busy} className={primaryButtonClass}>
          {busy ? t('student.dailyTask.submitting') : t('student.dailyTask.submit')}
        </button>
      </section>
    );
  }

  return (
    <section className="space-y-5">
      <div className="rounded-xl bg-brand-50 p-4">
        <h3 className="text-sm font-semibold text-brand-700">{t('student.dailyTask.scenarioTitle')}</h3>
        <p className="mt-2 text-lg font-medium leading-relaxed text-neutral-800">{question}</p>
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
    <section className="space-y-6">
      <div className="rounded-2xl bg-brand-600 p-6 text-center text-white">
        <p className="text-sm opacity-80">{t('student.dailyTask.scoreTitle')}</p>
        <p className="mt-1 text-5xl font-bold">{result.score}</p>
      </div>

      <div>
        <h3 className="text-sm font-semibold text-neutral-600">{t('student.dailyTask.correctionsTitle')}</h3>
        {result.corrections.length === 0 ? (
          <p className="mt-2 rounded-xl bg-green-50 p-4 text-sm text-green-700">
            {t('student.dailyTask.noCorrections')}
          </p>
        ) : (
          <ul className="mt-2 space-y-3">
            {result.corrections.map((c, i) => (
              <li key={i} className="rounded-xl border border-neutral-200 bg-white p-4">
                <p className="text-sm text-neutral-400 line-through">{c.original}</p>
                <p className="mt-1 font-medium text-green-700">{c.nativeAlternative}</p>
                <p className="mt-1 text-sm text-neutral-600">{c.explanation}</p>
                {c.errorTags.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {c.errorTags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs text-amber-700"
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
          <h3 className="text-sm font-semibold text-neutral-600">{t('student.dailyTask.srsUpdatesTitle')}</h3>
          <ul className="mt-2 space-y-1.5">
            {result.srsUpdates.map((u) => (
              <li key={u.vocabId} className="rounded-lg bg-neutral-50 px-3 py-2 text-sm text-neutral-600">
                <span className="font-medium text-neutral-800">#{u.vocabId}</span> ·{' '}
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
        <div className="rounded-xl border border-neutral-200 bg-white p-4">
          <h3 className="text-sm font-semibold text-neutral-600">{t('student.dailyTask.masteryTitle')}</h3>
          <p className="mt-2 text-2xl font-bold text-brand-600">
            {percentFormatter.format(result.newMasteryScore)}
          </p>
        </div>
        <div className="rounded-xl border border-neutral-200 bg-white p-4">
          <h3 className="text-sm font-semibold text-neutral-600">{t('student.dailyTask.skillTitle')}</h3>
          <ul className="mt-2 space-y-1.5">
            {skills.map((skill) => (
              <li key={skill} className="flex items-center gap-2 text-sm">
                <span className="w-16 text-neutral-500">{t(`student.dailyTask.skill${skill}`)}</span>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-neutral-100">
                  <div className="h-full rounded-full bg-brand-500" style={{ width: `${result.skillMastery[skill] * 100}%` }} />
                </div>
                <span className="w-10 text-right text-neutral-600">{percentFormatter.format(result.skillMastery[skill])}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <Link to="/" className={`${primaryButtonClass} inline-block`}>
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
      <div className="mt-12 rounded-2xl bg-white p-8 shadow-sm">
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">
          {t(`error.${errorKey}`, { defaultValue: t('error.UNKNOWN') })}
        </p>
      </div>
    );
  }

  if (!task) {
    return (
      <div className="mt-12 rounded-2xl bg-white p-8 text-center text-sm text-neutral-400 shadow-sm">
        {t('common.loading')}
      </div>
    );
  }

  return (
    <div className="mt-8 space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <h1 className="text-lg font-bold text-neutral-800">{t('student.dailyTask.title')}</h1>
          {task.catchUpMode && (
            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-700">
              {t('student.dailyTask.catchUpBadge')}
            </span>
          )}
        </div>
        <StageIndicator stage={stage} />
      </div>

      <div className="rounded-2xl bg-white p-6 shadow-sm">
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
    </div>
  );
}
