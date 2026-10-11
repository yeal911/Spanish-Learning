import { useTranslation } from 'react-i18next';
import type { ArticlePracticeVocab } from '../lib/student';

/**
 * 文章生词面板（POLA-103-6）：针对当前 level 与文章的生词及中英释义。
 * vocabulary 为空/缺失时由调用方整框不渲染（兼容旧数据）；词性徽标复用
 * 生词本 type* i18n 键（同 VocabEntry.wordType 口径）。数据随 practice 走，
 * 作答态与结果态共用。
 */
export default function ArticleVocabularyPanel({
  vocabulary,
}: {
  vocabulary: ArticlePracticeVocab[];
}) {
  const { t } = useTranslation();
  return (
    <aside className="rounded-2xl border border-brand-100 bg-brand-50/60 p-4 shadow-soft lg:sticky lg:top-4">
      <h3 className="text-sm font-semibold text-brand-700">
        {t('student.articlePractice.vocabTitle')}
      </h3>
      <ul className="mt-2.5 space-y-3.5">
        {vocabulary.map((v, i) => (
          <li key={`${v.word}-${i}`}>
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="font-bold text-neutral-800">{v.word}</span>
              <span className="rounded-full bg-white px-2 py-0.5 text-xs font-medium text-brand-700 shadow-soft">
                {t(`student.vocabBook.type${v.wordType}`, { defaultValue: v.wordType })}
              </span>
            </div>
            <p className="mt-0.5 text-sm leading-relaxed text-neutral-700">{v.translationZh}</p>
            <p className="text-sm leading-relaxed text-neutral-500">{v.translationEn}</p>
            {v.exampleSentence && (
              <p className="mt-1 text-xs italic leading-relaxed text-neutral-400">
                {v.exampleSentence}
              </p>
            )}
          </li>
        ))}
      </ul>
    </aside>
  );
}
