/**
 * 定时任务（§12.2 node-cron，全部按 UTC 触发）：
 *
 * | jobKey         | 频率            | 说明                                          |
 * |----------------|-----------------|-----------------------------------------------|
 * | at-risk-scan   | 每日 06:00 UTC  | §6.4 三规则检测，结果物化到 User.riskFlags    |
 * | mastery-summary| 每日 06:30 UTC  | 重算 UserSkillMastery 与弱点 weaknessScore 衰减 |
 *
 * 手动触发：`POST /api/v1/admin/jobs/:jobKey/run`（验收口径"可手动触发验证"），
 * 与 cron 走同一入口 runJobNow，结果摘要记录在内存 lastRun 供 /admin/jobs 展示。
 *
 * 调度只在 server 进程启动（buildApp 不注册 cron，测试进程无定时器）。
 */
import cron, { type ScheduledTask } from 'node-cron';
import prisma from '../lib/prisma';
import { computeRiskFlags, type RiskFlag } from '../services/dashboard';
import { decayWeight } from '../services/weakness';
import { recomputeSkillMastery } from '../services/skill-mastery';
import { utcNow } from '../utils/datetime';

export type JobKey = 'at-risk-scan' | 'mastery-summary';

export interface JobResult {
  jobKey: JobKey;
  startedAt: string;
  finishedAt: string;
  summary: Record<string, number>;
}

export const JOB_SCHEDULES: Record<JobKey, { cron: string; description: string }> = {
  'at-risk-scan': { cron: '0 6 * * *', description: 'at-risk scan (daily 06:00 UTC)' },
  'mastery-summary': { cron: '30 6 * * *', description: 'mastery & weakness summary (daily 06:30 UTC)' },
};

const tasks = new Map<JobKey, ScheduledTask>();
const lastRuns = new Map<JobKey, JobResult>();

/** §6.4 at-risk 扫描：三规则检测并物化到 User.riskFlags / riskScannedAt。 */
export async function runAtRiskScan(now: Date = utcNow()): Promise<Record<string, number>> {
  const users = await prisma.user.findMany({ where: { status: 'ACTIVE' } });
  const counts: Record<string, number> = { scanned: users.length, flagged: 0 };
  for (const rule of ['DISENGAGED', 'SLIDING_SCORE', 'REVIEW_BACKLOG'] as RiskFlag[]) {
    counts[rule] = 0;
  }

  for (const user of users) {
    const flags = await computeRiskFlags(user, now);
    for (const flag of flags) counts[flag]++;
    if (flags.length > 0) counts.flagged++;
    await prisma.user.update({
      where: { id: user.id },
      data: { riskFlags: JSON.stringify(flags), riskScannedAt: now },
    });
  }
  return counts;
}

/**
 * §12.2 掌握度与弱点汇总：
 * - UserErrorTagStat.weaknessScore 按距上次命中的天数时间衰减（§6.1）
 * - UserSkillMastery 四维全量重算（VOCAB/GRAMMAR/LISTENING/OUTPUT）
 */
export async function runMasterySummary(now: Date = utcNow()): Promise<Record<string, number>> {
  const users = await prisma.user.findMany({ where: { status: 'ACTIVE' } });
  const summary = { users: users.length, tagStatsUpdated: 0, skillMasteryUpdated: 0 };

  for (const user of users) {
    // 弱点分时间衰减：长期未命中的标签权重自然回落
    const stats = await prisma.userErrorTagStat.findMany({ where: { userId: user.id } });
    for (const stat of stats) {
      const daysSince = (now.getTime() - stat.lastSeenAt.getTime()) / (24 * 60 * 60 * 1000);
      const decayed = stat.weaknessScore * decayWeight(daysSince);
      if (decayed !== stat.weaknessScore) {
        await prisma.userErrorTagStat.update({
          where: { id: stat.id },
          data: { weaknessScore: Math.round(decayed * 10000) / 10000 },
        });
        summary.tagStatsUpdated++;
      }
    }

    await recomputeSkillMastery(user.id, null);
    summary.skillMasteryUpdated++;
  }
  return summary;
}

/** 手动/定时统一入口：执行任务并记录 lastRun 摘要。 */
export async function runJobNow(jobKey: JobKey): Promise<JobResult> {
  const startedAt = utcNow();
  const summary =
    jobKey === 'at-risk-scan' ? await runAtRiskScan(startedAt) : await runMasterySummary(startedAt);
  const result: JobResult = {
    jobKey,
    startedAt: startedAt.toISOString(),
    finishedAt: utcNow().toISOString(),
    summary,
  };
  lastRuns.set(jobKey, result);
  return result;
}

/** 调度状态（GET /api/v1/admin/jobs）：cron 表达式 + 最近一次执行摘要。 */
export function getJobsStatus() {
  return (Object.keys(JOB_SCHEDULES) as JobKey[]).map((jobKey) => ({
    jobKey,
    schedule: JOB_SCHEDULES[jobKey].cron,
    timezone: 'UTC',
    description: JOB_SCHEDULES[jobKey].description,
    running: tasks.has(jobKey),
    lastRun: lastRuns.get(jobKey) ?? null,
  }));
}

/** 启动调度（server 进程调用；CRON_ENABLED=false 可关闭，如单测/本地调试）。 */
export function startScheduler(): void {
  if (process.env.CRON_ENABLED === 'false') {
    console.log('[scheduler] disabled by CRON_ENABLED=false');
    return;
  }
  for (const [jobKey, def] of Object.entries(JOB_SCHEDULES) as [JobKey, (typeof JOB_SCHEDULES)[JobKey]][]) {
    const task = cron.schedule(def.cron, () => {
      runJobNow(jobKey).catch((err) => console.error(`[scheduler] job ${jobKey} failed`, err));
    }, { timezone: 'UTC' });
    tasks.set(jobKey, task);
    console.log(`[scheduler] ${jobKey} scheduled: "${def.cron}" (${def.description})`);
  }
}

export function stopScheduler(): void {
  for (const task of tasks.values()) task.stop();
  tasks.clear();
}
