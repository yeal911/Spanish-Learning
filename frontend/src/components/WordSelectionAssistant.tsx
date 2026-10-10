import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../lib/api';
import {
  addVocabBookEntry,
  glossVocabBookWord,
  lookupVocabBookWord,
  type VocabBookWordType,
} from '../lib/student';

/**
 * 划词添加生词（POLA-72-4，含所有者追加需求）。
 *
 * 包裹学习内容区域：选中西语词后在选区末尾出现浮动工具条——
 * 「+」入本（词典外生词由后台 LEXICOGRAPHER LLM 生成中英释义，无手动表单）、
 * 「查词义」打开 WordReference 西英词典、「查变位」打开 WordReference 动词变位表。
 *
 * 入本过程在界面顶部居中分阶段展示（真实进度，非定时器模拟）：
 * 查询中英文释义中…（lookup / LLM gloss）→ 添加到生词本中… → 已完成添加。
 * 结果以右下角 toast 提示（无 toast 库依赖，与全站轻依赖口径一致）。
 */

/** WordReference 西英词典 / 动词变位表（单词拼接在地址后）。 */
const WR_ES_EN_URL = 'https://www.wordreference.com/esen/';
const WR_CONJ_URL = 'https://www.wordreference.com/conj/esverbs.aspx?v=';

type AddStatus = 'idle' | 'adding';

/** 入本进度阶段（顶部居中进度条）：查询释义 → 添加 → 完成。 */
type ProgressStage = 'gloss' | 'adding' | 'done';

const PROGRESS_STAGE_KEYS: Record<ProgressStage, string> = {
  gloss: 'student.vocabBook.progressGloss',
  adding: 'student.vocabBook.progressAdding',
  done: 'student.vocabBook.progressDone',
};

interface SelectionTarget {
  word: string;
  x: number;
  y: number;
}

interface ToastState {
  kind: 'success' | 'error';
  message: string;
}

/** 选中文本是否为单个西语词（≥2 字母，允许重音/ñ 与内部连字符/撇号）。 */
function isSpanishWord(raw: string): boolean {
  const word = raw
    .trim()
    .replace(/^[¿¡.,!?;:()"“”'’-]+/, '')
    .replace(/[¿¡.,!?;:()"“”'’-]+$/, '');
  if (word.length < 2 || word.length > 100) return false;
  if (/\s/.test(word)) return false;
  return /^[\p{L}\p{M}]+(?:['-][\p{L}\p{M}]+)*$/u.test(word);
}

/** 新窗口打开外部词典页（noopener 防止反向引用泄漏）。 */
function openReference(url: string, word: string): void {
  window.open(`${url}${encodeURIComponent(word)}`, '_blank', 'noopener,noreferrer');
}

export default function WordSelectionAssistant({
  topicId,
  children,
}: {
  topicId?: number;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [target, setTarget] = useState<SelectionTarget | null>(null);
  const [addStatus, setAddStatus] = useState<AddStatus>('idle');
  const [progress, setProgress] = useState<ProgressStage | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  // 选区变化：仅当无进行中的入本请求时更新浮动工具条
  useEffect(() => {
    function updateFromSelection() {
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
        if (addStatus === 'idle') setTarget(null);
        return;
      }

      const range = selection.getRangeAt(0);
      const node = range.commonAncestorContainer;
      const element = node instanceof Element ? node : node.parentElement;
      if (!element || !containerRef.current?.contains(element)) {
        if (addStatus === 'idle') setTarget(null);
        return;
      }
      // 表单控件内的选区不触发划词（避免干扰输入）
      if (element.closest('input, textarea, select, button')) return;

      const raw = selection.toString();
      if (!isSpanishWord(raw)) {
        if (addStatus === 'idle') setTarget(null);
        return;
      }

      const rect = range.getBoundingClientRect();
      setTarget({ word: raw.trim(), x: rect.right, y: rect.bottom });
    }

    document.addEventListener('mouseup', updateFromSelection);
    document.addEventListener('selectionchange', updateFromSelection);
    return () => {
      document.removeEventListener('mouseup', updateFromSelection);
      document.removeEventListener('selectionchange', updateFromSelection);
    };
  }, [addStatus]);

  // toast 自动收起
  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 3000);
    return () => window.clearTimeout(id);
  }, [toast]);

  // 进度条在「已完成添加。」停留后收起
  useEffect(() => {
    if (progress !== 'done') return;
    const id = window.setTimeout(() => setProgress(null), 2000);
    return () => window.clearTimeout(id);
  }, [progress]);

  async function addToBook() {
    if (!target) return;
    setAddStatus('adding');
    setProgress('gloss');
    try {
      // 阶段 1：查询中英文释义——先走字典解析链，词典外生词再由 LLM 生成释义
      const lookup = await lookupVocabBookWord(target.word);
      let wordToAdd = target.word;
      let glossInput:
        | { translationZh: string; translationEn: string; wordType: VocabBookWordType }
        | undefined;
      if (!lookup.found) {
        const gloss = await glossVocabBookWord(target.word);
        // 动词变位形式 → 入本词取 LLM 返回的原型（hablo → hablar）
        wordToAdd = gloss.word;
        glossInput = {
          translationZh: gloss.translationZh,
          translationEn: gloss.translationEn,
          wordType: gloss.wordType,
        };
      }

      // 阶段 2：添加到生词本（幂等；原型已在字典时关联字典词条）
      setProgress('adding');
      const result = await addVocabBookEntry({ word: wordToAdd, topicId, ...glossInput });

      // 阶段 3：已完成
      setProgress('done');
      setToast({
        kind: 'success',
        message: t(result.added ? 'student.vocabBook.added' : 'student.vocabBook.alreadyInBook'),
      });
      if (result.added) setTarget(null);
    } catch (err) {
      setProgress(null);
      setToast({
        kind: 'error',
        message: t(`error.${err instanceof ApiError ? err.code : 'UNKNOWN'}`, {
          defaultValue: t('student.vocabBook.addFailed'),
        }),
      });
    } finally {
      setAddStatus('idle');
    }
  }

  const barLeft = target ? Math.min(target.x + 6, window.innerWidth - 120) : 0;
  const barTop = target ? Math.min(target.y + 4, window.innerHeight - 44) : 0;

  return (
    <div ref={containerRef} className="relative">
      {children}

      {target && (
        <div
          className="fixed z-50 flex items-center gap-1.5"
          style={{ left: barLeft, top: barTop }}
        >
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void addToBook()}
            disabled={addStatus === 'adding'}
            aria-label={t('student.vocabBook.addToVocabBook')}
            title={t('student.vocabBook.addToVocabBook')}
            className="flex h-7 w-7 items-center justify-center rounded-full bg-brand-600 text-white shadow-glow transition-colors ease-out-fast hover:bg-brand-700 disabled:cursor-wait disabled:opacity-60"
          >
            {addStatus === 'adding' ? (
              <svg className="h-3.5 w-3.5 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
              </svg>
            ) : (
              <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" className="h-4 w-4">
                <path d="M10.75 4.75a.75.75 0 00-1.5 0v4.5h-4.5a.75.75 0 000 1.5h4.5v4.5a.75.75 0 001.5 0v-4.5h4.5a.75.75 0 000-1.5h-4.5v-4.5z" />
              </svg>
            )}
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => openReference(WR_ES_EN_URL, target.word)}
            aria-label={t('student.vocabBook.lookupMeaning')}
            title={t('student.vocabBook.lookupMeaning')}
            className="flex h-7 w-7 items-center justify-center rounded-full border border-neutral-200 bg-white text-neutral-600 shadow-soft transition-colors ease-out-fast hover:bg-neutral-50 hover:text-neutral-800"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" className="h-3.5 w-3.5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
            </svg>
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => openReference(WR_CONJ_URL, target.word)}
            aria-label={t('student.vocabBook.lookupConjugation')}
            title={t('student.vocabBook.lookupConjugation')}
            className="flex h-7 w-7 items-center justify-center rounded-full border border-neutral-200 bg-white text-neutral-600 shadow-soft transition-colors ease-out-fast hover:bg-neutral-50 hover:text-neutral-800"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" className="h-3.5 w-3.5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M3 5h18M3 12h18M3 19h18M8 5v14M16 5v14" />
            </svg>
          </button>
        </div>
      )}

      {progress && (
        <div
          role="status"
          aria-live="polite"
          className="fixed left-1/2 top-4 z-50 -translate-x-1/2"
        >
          <div
            className={`flex items-center gap-2 rounded-full border px-4 py-2 text-[13px] font-medium shadow-soft ${
              progress === 'done'
                ? 'border-green-100 bg-green-50 text-green-700'
                : 'border-neutral-200 bg-white text-neutral-700'
            }`}
          >
            {progress === 'done' ? (
              <svg
                viewBox="0 0 20 20"
                fill="currentColor"
                aria-hidden="true"
                className="h-4 w-4 shrink-0 text-green-500"
              >
                <path
                  fillRule="evenodd"
                  d="M16.7 5.3a.75.75 0 010 1.06l-7.5 7.5a.75.75 0 01-1.06 0l-3.5-3.5a.75.75 0 111.06-1.06l2.97 2.97 6.97-6.97a.75.75 0 011.06 0z"
                  clipRule="evenodd"
                />
              </svg>
            ) : (
              <svg className="h-4 w-4 shrink-0 animate-spin text-brand-600" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
              </svg>
            )}
            {t(PROGRESS_STAGE_KEYS[progress])}
          </div>
        </div>
      )}

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-4 right-4 z-50 flex max-w-sm items-center gap-2 rounded-xl px-3.5 py-2.5 text-[13px] font-medium shadow-soft ${
            toast.kind === 'success'
              ? 'border border-green-100 bg-green-50 text-green-700'
              : 'border border-red-100 bg-red-50 text-red-600'
          }`}
        >
          <svg
            viewBox="0 0 20 20"
            fill="currentColor"
            aria-hidden="true"
            className={`h-4 w-4 shrink-0 ${toast.kind === 'success' ? 'text-green-500' : 'text-red-500'}`}
          >
            {toast.kind === 'success' ? (
              <path
                fillRule="evenodd"
                d="M16.7 5.3a.75.75 0 010 1.06l-7.5 7.5a.75.75 0 01-1.06 0l-3.5-3.5a.75.75 0 111.06-1.06l2.97 2.97 6.97-6.97a.75.75 0 011.06 0z"
                clipRule="evenodd"
              />
            ) : (
              <path
                fillRule="evenodd"
                d="M10 18a8 8 0 100-16 8 8 0 000 16zm-1-11a1 1 0 112 0v4a1 1 0 11-2 0V7zm1 8a1 1 0 100-2 1 1 0 000 2z"
                clipRule="evenodd"
              />
            )}
          </svg>
          {toast.message}
        </div>
      )}
    </div>
  );
}
