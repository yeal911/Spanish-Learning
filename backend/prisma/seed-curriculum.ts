/**
 * 课程大纲种子脚本（POLA-54）：《现代西班牙语》A1-C2 静态数据入库。
 *
 * 数据源：src/curriculum（人工审校的大纲常量，蓝本为《现代西班牙语》第 1-6 册）。
 *
 * 幂等策略（可重复执行，不产生脏数据）：
 * - VocabEntry 按 word 唯一键 upsert（释义 / 变位修正随数据文件生效）；
 * - Topic 无唯一约束，按 (level, sortOrder) 定位：存在则更新、不存在则创建；
 * - TopicVocab 按 (topicId, vocabEntryId) 唯一键 upsert，并清理该 Topic 下
 *   不在大纲中的旧关联（词条换课时避免残留）。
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
  for (const topic of CURRICULUM) {
    const data = {
      level: topic.level,
      sortOrder: topic.sortOrder,
      title: topic.title,
      titleLocal: JSON.stringify(topic.titleLocal),
      grammarFocus: topic.grammarFocus,
      errorTagKeys: JSON.stringify(topic.errorTagKeys),
    };
    const existing = await prisma.topic.findFirst({
      where: { level: topic.level, sortOrder: topic.sortOrder },
    });
    const topicRow = existing
      ? await prisma.topic.update({ where: { id: existing.id }, data })
      : await prisma.topic.create({ data });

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

  const topicsByLevel = new Map<string, number>();
  for (const topic of CURRICULUM) {
    topicsByLevel.set(topic.level, (topicsByLevel.get(topic.level) ?? 0) + 1);
  }
  const summary = [...topicsByLevel.entries()]
    .map(([level, count]) => `${level}:${count}`)
    .join(' ');
  console.log(`Curriculum seeded: ${CURRICULUM.length} topics (${summary}), ${vocabIdByWord.size} vocab entries.`);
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
