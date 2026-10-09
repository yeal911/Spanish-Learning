#!/bin/bash
set -e

echo "=========================================="
echo "🚀 开始自动化更新与部署 Spanish-Learning..."
echo "=========================================="

# 1. 强制同步远程最新代码
echo "📥 [1/3] 正在拉取远程最新代码..."
cd /root/ai-project/Spanish-Learning
git fetch --all
git reset --hard origin/main
# 说明：backend/.env 与 SQLite 数据库文件均未被 git 跟踪，reset 不会覆盖它们

# 2. 安装依赖、构建并重启后端 (Fastify + TypeScript + Prisma)
echo "📦 [2/3] 正在构建并重启后端..."
cd /root/ai-project/Spanish-Learning/backend
if [ ! -f .env ]; then
  echo "❌ 缺少 backend/.env，请先参考 .env.example 创建并填写 PORT / JWT_SECRET / DATABASE_URL"
  exit 1
fi
npm install
npx prisma generate
npx prisma migrate deploy
# 幂等 seed：同步 schema 后写入/更新基础数据（admin、Agent 配置、错误标签、课程大纲等），
# 全部 upsert，重复执行安全；数据文件有增补时部署即自动入库
npm run seed
npm run build
# 说明：后端不内置 dotenv，生产环境用 Node 的 --env-file 注入 .env（dev 模式由 tsx 自动加载）
pm2 restart spanish-learning-api 2>/dev/null || pm2 start dist/src/server.js --name "spanish-learning-api" --cwd /root/ai-project/Spanish-Learning/backend --node-args="--env-file=/root/ai-project/Spanish-Learning/backend/.env"
pm2 save

# 健康验证：后端必须真正响应，否则部署判失败（防止"pm2 显示 online 但实际崩溃循环"的假成功）
sleep 3
HTTP=$(curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:3002/api/v1/health)
if [ "$HTTP" != "200" ]; then
  pm2 logs spanish-learning-api --lines 20 --nostream
  echo "❌ 后端健康检查未通过 (HTTP $HTTP)，部署失败，请检查上方日志"
  exit 1
fi
echo "✅ 后端健康检查通过 (HTTP $HTTP)"

# 3. 编译前端 React (Vite)
echo "🎨 [3/3] 正在构建前端 (React + Vite)..."
cd /root/ai-project/Spanish-Learning/frontend
npm install
npm run build

echo "=========================================="
echo "✅ Spanish-Learning 部署完成！"
echo "💡 请在浏览器中按 Ctrl+F5 (Mac 用户 Cmd+Shift+R) 刷新查看最新界面。"
echo "=========================================="
