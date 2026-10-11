-- AlterTable
ALTER TABLE "ArticlePractice" ADD COLUMN "durationSec" INTEGER;
ALTER TABLE "ArticlePractice" ADD COLUMN "summarizedAt" DATETIME;
ALTER TABLE "ArticlePractice" ADD COLUMN "summary" TEXT;
ALTER TABLE "ArticlePractice" ADD COLUMN "vocabulary" TEXT;

-- CreateTable
CREATE TABLE "UserKnowledgePoint" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "userId" INTEGER NOT NULL,
    "practiceId" INTEGER,
    "topicId" INTEGER,
    "title" TEXT NOT NULL,
    "explanation" TEXT NOT NULL,
    "errorTagKey" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "UserKnowledgePoint_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "UserKnowledgePoint_userId_createdAt_idx" ON "UserKnowledgePoint"("userId", "createdAt");
