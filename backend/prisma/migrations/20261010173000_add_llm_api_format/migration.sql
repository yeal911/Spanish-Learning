-- POLA-69：LlmProviderConfig 增加显式 apiFormat 列（"openai_compatible" | "anthropic"），
-- 支持 Anthropic Messages API 与 OpenAI 兼容 Chat Completions 双格式并存。
-- 显式列而非从 provider 展示名推导（provider 是自由文本，第三方兼容网关无法靠名称识别）；
-- 存量行默认 openai_compatible，完全向后兼容。
ALTER TABLE "LlmProviderConfig" ADD COLUMN "apiFormat" TEXT NOT NULL DEFAULT 'openai_compatible';
