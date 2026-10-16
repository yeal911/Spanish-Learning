import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import type { ArticlePracticeSummary } from '../lib/student';

/**
 * 文章练习总结区（POLA-103-7）：REFLECTOR 结构化知识点卡片列表 +
 * 生词列表（word + 词性徽标 + 中英释义）。「每日文章」结果态与
 * 「练习记录」详情页经 ArticlePracticeView 共用；传入 onRemoveVocab
 * 时每个生词后渲染红色 X（纯前端移除，不调接口——入库时由页面层
 * 收集保留词），否则只读（详情页口径）。文案全部走 i18n 键。
 */

/** 红色 X 移除按钮（aria-label 走 i18n，携带词原文）。 */
function RemoveVocabButton({ word, onRemove }: { word: string; onRemove: (word: string) => void }) {
  const { t } = useTranslation();
  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={() => onRemove(word)}
      aria-label={t('student.articlePractice.removeVocabAriaLabel', { word })}
      className="size-7 shrink-0 rounded-full text-destructive-500 hover:bg-destructive-50 hover:text-destructive"
    >
      <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" className="h-4 w-4">
        <path d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z" />
      </svg>
    </Button>
  );
}

export default function ArticleSummarySection({
  summary,
  removedVocab,
  onRemoveVocab,
}: {
  summary: ArticlePracticeSummary;
  /** 已被红 X 移除的词（仅「每日文章」结果态传入；详情页不传，全量只读）。 */
  removedVocab?: ReadonlySet<string>;
  onRemoveVocab?: (word: string) => void;
}) {
  const { t } = useTranslation();
  const visibleVocab = summary.vocabulary.filter((v) => !removedVocab?.has(v.word));

  return (
    <div className="space-y-5">
      {/* 知识点卡片：标题加粗 + 讲解 + 可选西语例句 */}
      {summary.knowledgePoints.length > 0 && (
        <section className="space-y-2.5">
          <h3 className="text-sm font-semibold text-foreground-tertiary">
            {t('student.articlePractice.knowledgePointsTitle')}
          </h3>
          <ul className="space-y-3">
            {summary.knowledgePoints.map((point) => (
              <li key={point.title} className="rounded-xl border border-border bg-card p-4">
                <p className="font-semibold leading-relaxed text-foreground">{point.title}</p>
                <p className="mt-1.5 text-sm leading-relaxed text-foreground-tertiary">{point.explanation}</p>
                {point.example && (
                  <p className="mt-2 text-sm italic leading-relaxed text-accent-foreground">{point.example}</p>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* 生词列表：word + 词性徽标 + 中英释义（+ 红色 X 移除） */}
      {visibleVocab.length > 0 && (
        <section className="space-y-2.5">
          <h3 className="text-sm font-semibold text-foreground-tertiary">
            {t('student.articlePractice.vocabularyTitle')}
          </h3>
          <ul className="space-y-2.5">
            {visibleVocab.map((item) => (
              <li
                key={item.word}
                className="flex items-start gap-2.5 rounded-xl border border-border bg-card p-4"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-foreground">{item.word}</span>
                    <span className="rounded-full bg-accent px-2 py-0.5 text-xs font-medium text-accent-foreground">
                      {t(`student.vocabBook.type${item.wordType}`, { defaultValue: item.wordType })}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-foreground-tertiary">{item.translationZh}</p>
                  <p className="text-sm text-foreground-faint">{item.translationEn}</p>
                </div>
                {onRemoveVocab && <RemoveVocabButton word={item.word} onRemove={onRemoveVocab} />}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
