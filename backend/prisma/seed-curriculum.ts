/**
 * 课程大纲种子脚本（POLA-54）：《现代西班牙语》A1-C2 静态数据入库。
 *
 * 数据源：src/curriculum（人工审校的大纲常量，蓝本为《现代西班牙语》第 1-6 册）。
 *
 * 幂等策略（可重复执行，不产生脏数据）：
 * - VocabEntry 按 word 唯一键 upsert（释义 / 变位修正随数据文件生效）；
 * - Topic 无唯一约束，按 (level, sortOrder) 定位：存在则更新、不存在则创建；
 * - TopicVocab 按 (topicId, vocabEntryId) 唯一键 upsert，并清理该 Topic 下
 *   不在大纲中的旧关联（词条换课时避免残留）；
 * - 清理不在大纲中的旧 Topic（含同键重复行；先删其 DailyLog / ContentCache，
 *   FK 限制所致）；
 * - 清理未被任何学生学习状态引用的孤儿词条（大纲换版后避免残留）。
 *
 * 执行：npm run seed:curriculum（或由 prisma/seed.ts 统一调用）。
 */
import { PrismaClient } from '@prisma/client';
import { CURRICULUM } from '../src/curriculum';

// 直接执行时自建客户端；被 prisma/seed.ts 的 seedAll(prisma) 调用时注入复用
const fallbackPrisma = new PrismaClient();

export async function seedCurriculum(prisma: PrismaClient = fallbackPrisma): Promise<void> {
  // 1. 词条字典：按 word 唯一键 upsert（跨 Topic 复用同一行）
  const vocabIdByWord = new Map<string, number>();
  for (const topic of CURRICULUM) {
    for (const entry of topic.vocab) {
      if (vocabIdByWord.has(entry.word)) continue;
      const data = {
        word: entry.word,
        wordType: entry.wordType,
        translationZh: entry.translationZh,
        translationEn: entry.translationEn,
        gender: entry.wordType === 'NOUN' ? entry.gender : null,
        conjugations: entry.conjugations ? JSON.stringify(entry.conjugations) : null,
        exampleSentence: entry.exampleSentence ?? null,
        isActive: true,
      };
      const row = await prisma.vocabEntry.upsert({
        where: { word: entry.word },
        update: data,
        create: data,
      });
      vocabIdByWord.set(entry.word, row.id);
    }
  }

  // 2. Topic 与 TopicVocab：按 (level, sortOrder) 定位后更新 / 创建
  const seededTopicIds = new Set<number>();
  for (const topic of CURRICULUM) {
    const data = {
      level: topic.level,
      sortOrder: topic.sortOrder,
      title: topic.title,
      titleLocal: JSON.stringify(topic.titleLocal),
      descriptionLocal: JSON.stringify(topic.description),
      grammarFocus: topic.grammarFocus,
      errorTagKeys: JSON.stringify(topic.errorTagKeys),
    };
    const existing = await prisma.topic.findFirst({
      where: { level: topic.level, sortOrder: topic.sortOrder },
    });
    const topicRow = existing
      ? await prisma.topic.update({ where: { id: existing.id }, data })
      : await prisma.topic.create({ data });
    seededTopicIds.add(topicRow.id);

    const wantedIds = topic.vocab.map((v) => {
      const id = vocabIdByWord.get(v.word);
      if (!id) throw new Error(`词条未入库: ${v.word}`);
      return id;
    });
    for (const vocabEntryId of wantedIds) {
      await prisma.topicVocab.upsert({
        where: { topicId_vocabEntryId: { topicId: topicRow.id, vocabEntryId } },
        update: {},
        create: { topicId: topicRow.id, vocabEntryId },
      });
    }
    // 清理该 Topic 下不在当前大纲中的旧关联
    await prisma.topicVocab.deleteMany({
      where: { topicId: topicRow.id, vocabEntryId: { notIn: wantedIds } },
    });
  }

  // 3. 清理不在大纲中的旧 Topic：包括换版后 (level, sortOrder) 不在大纲内的残留
  //    （如旧 C1/C2 第 9-10 课），以及同一 (level, sortOrder) 键上除已入库行外的
  //    重复行（sortOrder 级别内唯一是 Planner / 大纲排序的不变式）。
  //    DailyLog.topic 为 Restrict 外键，须先删日志；ContentCache 无外键、按
  //    cacheKey 前缀 "{topicId}:" 清理；UserTopicProgress/TopicVocab 随 Topic
  //    级联删除；UserVocabulary.topicId 自动置空。
  const allTopics = await prisma.topic.findMany({
    select: { id: true, level: true, sortOrder: true },
  });
  const staleTopics = allTopics.filter((t) => !seededTopicIds.has(t.id));
  for (const stale of staleTopics) {
    await prisma.dailyLog.deleteMany({ where: { topicId: stale.id } });
    await prisma.contentCache.deleteMany({
      where: { cacheKey: { startsWith: `${stale.id}:` } },
    });
    await prisma.topic.delete({ where: { id: stale.id } });
  }

  // 4. 清理孤儿词条：不在大纲字典中、且未被学生学习状态（UserVocabulary，
  //    Restrict 外键）引用的 VocabEntry。仍被引用的保留，避免破坏学生 SRS 状态。
  const wantedWords = new Set(vocabIdByWord.keys());
  const allVocab = await prisma.vocabEntry.findMany({
    select: { id: true, word: true },
  });
  const orphanIds = allVocab
    .filter((v) => !wantedWords.has(v.word))
    .map((v) => v.id);
  if (orphanIds.length > 0) {
    const referenced = await prisma.userVocabulary.findMany({
      where: { vocabEntryId: { in: orphanIds } },
      select: { vocabEntryId: true },
    });
    const referencedIds = new Set(referenced.map((r) => r.vocabEntryId));
    const deletableIds = orphanIds.filter((id) => !referencedIds.has(id));
    if (deletableIds.length > 0) {
      await prisma.vocabEntry.deleteMany({ where: { id: { in: deletableIds } } });
    }
  }

  const topicsByLevel = new Map<string, number>();
  for (const topic of CURRICULUM) {
    topicsByLevel.set(topic.level, (topicsByLevel.get(topic.level) ?? 0) + 1);
  }
  const summary = [...topicsByLevel.entries()]
    .map(([level, count]) => `${level}:${count}`)
    .join(' ');
  console.log(
    `Curriculum seeded: ${CURRICULUM.length} topics (${summary}), ${vocabIdByWord.size} vocab entries` +
      (staleTopics.length > 0 ? `, pruned ${staleTopics.length} stale topics` : '') +
      '.',
  );
}

async function main(): Promise<void> {
  await seedCurriculum();
}

// 直接执行时运行；被 prisma/seed.ts 引入时只导出 seedCurriculum，不重复执行
if (require.main === module) {
  main()
    .catch((err) => {
      console.error(err);
      process.exit(1);
    })
    .finally(() => fallbackPrisma.$disconnect());
}
