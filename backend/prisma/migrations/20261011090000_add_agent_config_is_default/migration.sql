-- POLA-100：内置默认 Agent 标记（种子数据播种）；默认 Agent 禁止删除，仅允许修改 prompt 与配置
ALTER TABLE "AgentConfig" ADD COLUMN "isDefault" BOOLEAN NOT NULL DEFAULT false;
