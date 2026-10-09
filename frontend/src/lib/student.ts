/**
 * 学生学习端 API 客户端（§9.3 Student APIs）。
 */
import { apiFetch } from './api';

export interface InputCardVocab {
  vocabEntryId: number;
  word: string;
  translationZh: string;
  translationEn: string;
  type: string;
  gender: string | null;
  exampleSentence?: string | null;
}

export interface InputCard {
  vocab: InputCardVocab[];
  conjugation: { verb: string; tense: string; forms: Record<string, string> } | null;
  goldenPhrase: string;
}

export interface SrsReviewExercise {
  vocabId: number;
  word: string;
  translationZh: string;
  translationEn: string;
  exerciseType: 'CLOZE' | 'TRANSLATION' | 'LISTENING' | 'SENTENCE';
  prompt: string;
  audioUrl: string | null;
}

export interface DailyTask {
  date: string;
  catchUpMode: boolean;
  topicId: number;
  topicTitle: string;
  grammarFocus: string | null;
  inputCard: InputCard;
  srsReview: SrsReviewExercise[];
  scenarioQuestion: string;
}

export interface ScenarioCorrection {
  original: string;
  nativeAlternative: string;
  explanation: string;
  errorTags: string[];
}

export interface SubmitPracticeResult {
  score: number;
  corrections: ScenarioCorrection[];
  srsUpdates: {
    vocabId: number;
    grade: 'AGAIN' | 'HARD' | 'GOOD' | 'EASY';
    nextIntervalDays: number;
    nextReviewAt: string;
  }[];
  newMasteryScore: number;
  skillMastery: Record<'VOCAB' | 'GRAMMAR' | 'LISTENING' | 'OUTPUT', number>;
}

export type SrsGrade = 'AGAIN' | 'HARD' | 'GOOD' | 'EASY';

export function fetchDailyTask(): Promise<DailyTask> {
  return apiFetch<DailyTask>('/student/daily-task');
}

export function submitPractice(input: {
  topicId: number;
  durationSec: number;
  srsAnswers: { vocabId: number; exerciseType: string; userAnswer: string; selfGrade: SrsGrade }[];
  scenarioAnswer: string;
  scenarioQuestion: string;
}): Promise<SubmitPracticeResult> {
  return apiFetch<SubmitPracticeResult>('/student/submit-practice', {
    method: 'POST',
    json: input,
  });
}
