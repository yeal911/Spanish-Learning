/**
 * 四阶段学习流程 —— 阶段 4 批改与沉淀（§4 / §9.3 POST /api/v1/student/submit-practice）。
 *
 * 1. SRS 微练评分：作答正误（确定性重算）+ 学生自评综合评定四档，
 *    按 §4.2 更新间隔 / easeFactor / masteryLevel，写 VocabReviewLog
 * 2. SUMMARIZER 批改情景输出（JSON Schema 强约束 errorTags）
 * 3. 命中标签更新 UserErrorTagStat（hitCount / lastSeenAt / 时间衰减 weaknessScore）
 * 4. DailyLog + LearningEvent 事件流落库，更新 UserTopicProgress 与多维掌握度
 */
import type { User } from '@prisma/client';
import { AppError } from '../lib/errors';
import prisma from '../lib/prisma';
import { utcNow } from '../utils/datetime';
import { buildExercise, gradeExerciseAnswer } from '../agents/examiner';
import { runSummarizer } from '../agents/summarizer';
import type { ExerciseType, ScenarioCorrection } from '../agents/types';
import { applySrsGrade, type SrsGrade } from './srs';
import { recomputeSkillMastery, type SkillMasteryMap } from './skill-mastery';
import { recordErrorTagHit, topWeakTags } from './weakness';

export interface SrsAnswerInput {
  vocabId: number;
  exerciseType: ExerciseType;
  userAnswer: string;
  selfGrade: SrsGrade;
}

export interface SubmitPracticeInput {
  topicId: number;
  durationSec: number;
  srsAnswers: SrsAnswerInput[];
  /** 情景作答；catch-up 只复习日（§4.1）可为空串（跳过 SUMMARIZER 批改） */
  scenarioAnswer: string;
  /** 当日情景问题回传（§9.3 契约的扩展字段，供 SUMMARIZER 批改对题） */
  scenarioQuestion?: string;
}

export interface SubmitPracticeResponse {
  score: number;
  corrections: ScenarioCorrection[];
  srsUpdates: {
    vocabId: number;
    grade: SrsGrade;
    nextIntervalDays: number;
    nextReviewAt: Date;
  }[];
  newMasteryScore: number;
  skillMastery: SkillMasteryMap;
}

const round2 = (v: number) => Math.round(v * 100) / 100;

export async function submitPractice(user: User, input: SubmitPracticeInput): Promise<SubmitPracticeResponse> {
  const now = utcNow();

  const topic = await prisma.topic.findUnique({ where: { id: input.topicId } });
  if (!topic) {
    throw new AppError('TOPIC_NOT_FOUND', { topicId: input.topicId });
  }

  // ---------- 1. SRS 微练评分（作答正误 + 自评综合，§4.2） ----------
  const srsUpdates: SubmitPracticeResponse['srsUpdates'] = [];
  const exerciseResults: { exerciseId: string; type: ExerciseType; correct: boolean }[] = [];

  for (const answer of input.srsAnswers) {
    const uv = await prisma.userVocabulary.findFirst({
      where: { id: answer.vocabId, userId: user.id },
      include: { vocabEntry: true },
    });
    if (!uv) {
      throw new AppError('SRS_VOCAB_NOT_FOUND', { vocabId: answer.vocabId });
    }

    // 确定性重算该题正确答案（与 GET daily-task 生成口径一致；
    // SENTENCE 走"包含该词"判分，其余题型精确匹配，见 examiner）
    const exercise = buildExercise(uv, uv.vocabEntry, answer.exerciseType, user.currentLevel, user.locale);
    const correct = gradeExerciseAnswer(
      uv.vocabEntry,
      answer.exerciseType,
      exercise.expectedAnswer,
      answer.userAnswer,
    );
    // 综合评定：答错一律 AGAIN（未成功提取）；答对采信学生自评
    const grade: SrsGrade = correct ? answer.selfGrade : 'AGAIN';

    const update = applySrsGrade(
      {
        intervalDays: uv.intervalDays,
        easeFactor: uv.easeFactor,
        masteryLevel: uv.masteryLevel,
      },
      grade,
      now,
    );

    await prisma.userVocabulary.update({
      where: { id: uv.id },
      data: {
        intervalDays: update.intervalAfter,
        easeFactor: update.easeFactorAfter,
        masteryLevel: update.masteryLevelAfter,
        nextReviewAt: update.nextReviewAt,
        lastReviewedAt: now,
        errorCount: { increment: update.errorCountDelta },
      },
    });

    // 复习日志：前后间隔可解释、可回放（§4.2 验收口径）
    await prisma.vocabReviewLog.create({
      data: {
        userId: user.id,
        vocabId: uv.id,
        grade,
        intervalBefore: update.intervalBefore,
        intervalAfter: update.intervalAfter,
        exerciseType: answer.exerciseType,
      },
    });

    await prisma.learningEvent.create({
      data: {
        userId: user.id,
        type: 'EXERCISE_ANSWER',
        payload: JSON.stringify({
          vocabId: uv.id,
          exerciseType: answer.exerciseType,
          correct,
          selfGrade: answer.selfGrade,
          finalGrade: grade,
        }),
      },
    });
    await prisma.learningEvent.create({
      data: {
        userId: user.id,
        type: 'REVIEW_GRADE',
        payload: JSON.stringify({
          vocabId: uv.id,
          grade,
          intervalBefore: update.intervalBefore,
          intervalAfter: update.intervalAfter,
        }),
      },
    });

    srsUpdates.push({
      vocabId: uv.id,
      grade,
      nextIntervalDays: update.intervalAfter,
      nextReviewAt: update.nextReviewAt,
    });
    exerciseResults.push({ exerciseId: String(uv.id), type: answer.exerciseType, correct });
  }

  // ---------- 2. SUMMARIZER 批改情景输出 ----------
  // catch-up 只复习日（§4.1）无情景作答：跳过批改，得分由微练正误推导
  const hasScenarioAnswer = input.scenarioAnswer.trim().length > 0;
  let grading: { corrections: ScenarioCorrection[]; errorTags: string[]; grade: SrsGrade; score: number };

  if (!hasScenarioAnswer) {
    const correctRate =
      exerciseResults.length > 0
        ? exerciseResults.filter((r) => r.correct).length / exerciseResults.length
        : 0;
    grading = {
      corrections: [],
      errorTags: [],
      grade: correctRate >= 0.8 ? 'GOOD' : correctRate >= 0.5 ? 'HARD' : 'AGAIN',
      score: Math.max(1, Math.round(correctRate * 100)),
    };
  } else {
    const [activeErrorTags, topicVocabs, weakTags] = await Promise.all([
      prisma.errorTag.findMany({ where: { isActive: true }, select: { key: true } }),
      prisma.topicVocab.findMany({
        where: { topicId: topic.id, vocabEntry: { isActive: true } },
        include: { vocabEntry: true },
        orderBy: { vocabEntryId: 'asc' },
      }),
      topWeakTags(user.id),
    ]);

    // 情景问题由前端当日回传（批改需要对照原题语境）
    grading = await runSummarizer(
      user,
      topic,
      input.scenarioAnswer,
      input.scenarioQuestion ?? '',
      topicVocabs.map((tv) => tv.vocabEntry),
      activeErrorTags.map((t) => t.key),
      weakTags,
    );
  }

  // ---------- 3. 弱点画像累积（§6.1） ----------
  for (const tagKey of grading.errorTags) {
    await recordErrorTagHit(user.id, tagKey, now);
  }

  // ---------- 4. 数据沉淀：DailyLog / 事件流 / 进度 / 掌握度 ----------
  await prisma.dailyLog.create({
    data: {
      userId: user.id,
      topicId: topic.id,
      date: now,
      durationSec: input.durationSec,
      userResponse: input.scenarioAnswer,
      feedbackSummary: JSON.stringify({ corrections: grading.corrections, grade: grading.grade }),
      exerciseResults: JSON.stringify(exerciseResults),
      errorTags: JSON.stringify(grading.errorTags),
      score: grading.score,
    },
  });

  await prisma.learningEvent.create({
    data: {
      userId: user.id,
      type: 'SESSION_END',
      payload: JSON.stringify({
        topicId: topic.id,
        score: grading.score,
        durationSec: input.durationSec,
        errorTags: grading.errorTags,
      }),
    },
  });

  // Topic 掌握度：历史分与当次得分各半；≥0.8 视为完成
  const progress = await prisma.userTopicProgress.upsert({
    where: { userId_topicId: { userId: user.id, topicId: topic.id } },
    update: {},
    create: { userId: user.id, topicId: topic.id, status: 'IN_PROGRESS' },
  });
  const newMasteryScore = round2(
    Math.max(0, Math.min(1, 0.5 * progress.masteryScore + 0.5 * (grading.score / 100))),
  );
  await prisma.userTopicProgress.update({
    where: { id: progress.id },
    data: {
      masteryScore: newMasteryScore,
      status: newMasteryScore >= 0.8 ? 'COMPLETED' : 'IN_PROGRESS',
      lastStudied: now,
    },
  });

  const skillMastery = await recomputeSkillMastery(user.id, grading.score);

  await prisma.user.update({ where: { id: user.id }, data: { lastStudyAt: now } });

  return {
    score: grading.score,
    corrections: grading.corrections,
    srsUpdates,
    newMasteryScore,
    skillMastery,
  };
}
