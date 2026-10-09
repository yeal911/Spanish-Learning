import { buildApp } from './app';
import { env } from './config/env';
import { startScheduler } from './jobs/scheduler';

async function main(): Promise<void> {
  const app = await buildApp();
  try {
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
