-- 生词本掌握标记（POLA-84-3）：学生手动标记，独立于 SRS masteryLevel
ALTER TABLE "UserVocabulary" ADD COLUMN "isMastered" BOOLEAN NOT NULL DEFAULT false;
