-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_VocabEntry" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "word" TEXT NOT NULL,
    "wordType" TEXT NOT NULL,
    "translationZh" TEXT NOT NULL,
    "translationEn" TEXT NOT NULL,
    "gender" TEXT,
    "conjugations" TEXT,
    "exampleSentence" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isUserCreated" BOOLEAN NOT NULL DEFAULT false,
    "createdByUserId" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_VocabEntry" ("conjugations", "createdAt", "exampleSentence", "gender", "id", "isActive", "translationEn", "translationZh", "updatedAt", "word", "wordType") SELECT "conjugations", "createdAt", "exampleSentence", "gender", "id", "isActive", "translationEn", "translationZh", "updatedAt", "word", "wordType" FROM "VocabEntry";
DROP TABLE "VocabEntry";
ALTER TABLE "new_VocabEntry" RENAME TO "VocabEntry";
CREATE UNIQUE INDEX "VocabEntry_word_key" ON "VocabEntry"("word");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
