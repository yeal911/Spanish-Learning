import { buildApp } from './app';
import { env } from './config/env';
import { startScheduler } from './jobs/scheduler';
import prisma from './lib/prisma';
import { seedAgents } from '../prisma/seed';

async function main(): Promise<void> {
  const app = await buildApp();
  try {
    // POLA-100-1：启动即幂等补齐缺失的内置 Agent（7 次 upsert，开销可忽略）。
    // 仅在 server 进程入口做（buildApp 被测试复用，测试库有自己的播种）；
    // 失败只记日志不阻断启动，下次重启再试。
    await seedAgents(prisma).catch((err) => app.log.error(err, 'seedAgents backfill failed'));
    await app.listen({ port: env.port, host: '0.0.0.0' });
    // §12.2 定时任务（node-cron，UTC）：at-risk 扫描 06:00 / 掌握度汇总 06:30。
    // 仅在 server 进程启动（buildApp 不注册 cron，测试进程无定时器）。
    startScheduler();
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

void main();
