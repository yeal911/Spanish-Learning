import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../lib/api';
import {
  addVocabBookEntry,
  lookupVocabBookWord,
  type VocabBookWordType,
} from '../lib/student';

/**
 * 划词添加生词（POLA-72-4）。
 *
 * 包裹学习内容区域：选中西语词后在选区末尾出现浮动「+」图标，
 * 点击走 lookup 解析链 —— 命中且未收录直接入本；未命中弹手动补录表单；
 * 已收录置灰提示。无 toast 依赖，反馈以浮动内联徽标呈现（与全站口径一致）。
 */

type AssistantStatus = 'idle' | 'loading' | 'added' | 'already' | 'manual' | 'error';

interface SelectionTarget {
  word: string;
  x: number;
  y: number;
}

const WORD_TYPES: VocabBookWordType[] = ['NOUN', 'VERB', 'ADJ', 'PHRASE'];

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
  const [status, setStatus] = useState<AssistantStatus>('idle');
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [translationZh, setTranslationZh] = useState('');
  const [translationEn, setTranslationEn] = useState('');
  const [wordType, setWordType] = useState<VocabBookWordType>('PHRASE');
  const [manualBusy, setManualBusy] = useState(false);

  // 选区变化：仅当无进行中的补录/反馈时更新浮动图标
  useEffect(() => {
    function updateFromSelection() {
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
        if (status === 'idle') {
          setTarget(null);
          setErrorCode(null);
        }
        return;
      }

      const range = selection.getRangeAt(0);
      const node = range.commonAncestorContainer;
      const element = node instanceof Element ? node : node.parentElement;
      if (!element || !containerRef.current?.contains(element)) {
        if (status === 'idle') setTarget(null);
        return;
      }
      // 表单控件内的选区不触发划词（避免干扰输入）
      if (element.closest('input, textarea, select, button')) return;

      const raw = selection.toString();
      if (!isSpanishWord(raw)) {
        if (status === 'idle') setTarget(null);
        return;
      }

      const rect = range.getBoundingClientRect();
      setTarget({ word: raw.trim(), x: rect.right, y: rect.bottom });
      setStatus('idle');
      setErrorCode(null);
    }

    document.addEventListener('mouseup', updateFromSelection);
    document.addEventListener('selectionchange', updateFromSelection);
    return () => {
      document.removeEventListener('mouseup', updateFromSelection);
      document.removeEventListener('selectionchange', updateFromSelection);
    };
  }, [status]);

  // 入本成功 / 已收录：浮动徽标短暂停留后自动收起
  useEffect(() => {
    if (status !== 'added' && status !== 'already') return;
    const id = window.setTimeout(() => {
      setTarget(null);
      setStatus('idle');
      setErrorCode(null);
    }, 2200);
    return () => window.clearTimeout(id);
  }, [status]);

  async function addToBook() {
    if (!target) return;
    setStatus('loading');
    setErrorCode(null);
    try {
      const lookup = await lookupVocabBookWord(target.word);
      if (!lookup.found) {
        setTranslationZh('');
        setTranslationEn('');
        setWordType('PHRASE');
        setStatus('manual');
        return;
      }
      if (lookup.alreadyInBook) {
        setStatus('already');
        return;
      }
      const result = await addVocabBookEntry({ word: target.word, topicId });
      setStatus(result.added ? 'added' : 'already');
    } catch (err) {
      setErrorCode(err instanceof ApiError ? err.code : 'UNKNOWN');
      setStatus('error');
    }
  }

  async function submitManualEntry() {
    if (!target) return;
    setManualBusy(true);
    setErrorCode(null);
    try {
      const result = await addVocabBookEntry({
        word: target.word,
        topicId,
        translationZh,
        translationEn,
        wordType,
      });
      setStatus(result.added ? 'added' : 'already');
    } catch (err) {
      setErrorCode(err instanceof ApiError ? err.code : 'UNKNOWN');
    } finally {
      setManualBusy(false);
    }
  }

  const iconLeft = target ? Math.min(target.x + 6, window.innerWidth - 44) : 0;
  const iconTop = target ? Math.min(target.y + 4, window.innerHeight - 44) : 0;
  const panelLeft = target ? Math.min(target.x + 6, Math.max(8, window.innerWidth - 340)) : 0;
  const panelTop = target ? Math.min(target.y + 4, Math.max(8, window.innerHeight - 240)) : 0;

  return (
    <div ref={containerRef} className="relative">
      {children}

      {target && status !== 'manual' && (
        <div
          className="fixed z-50 flex items-center gap-1.5"
          style={{ left: iconLeft, top: iconTop }}
        >
          {status === 'added' || status === 'already' ? (
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium shadow-soft ${
                status === 'added' ? 'bg-green-50 text-green-700' : 'bg-neutral-100 text-neutral-500'
              }`}
            >
              <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" className="h-3 w-3">
                <path
                  fillRule="evenodd"
                  d="M16.7 5.3a.75.75 0 010 1.06l-7.5 7.5a.75.75 0 01-1.06 0l-3.5-3.5a.75.75 0 111.06-1.06l2.97 2.97 6.97-6.97a.75.75 0 011.06 0z"
                  clipRule="evenodd"
                />
              </svg>
              {t(status === 'added' ? 'student.vocabBook.added' : 'student.vocabBook.alreadyInBook')}
            </span>
          ) : status === 'error' ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-600 shadow-soft">
              {t(
                `error.${errorCode ?? 'UNKNOWN'}`,
                { defaultValue: t('student.vocabBook.lookupFailed') },
              )}
            </span>
          ) : (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void addToBook()}
              disabled={status === 'loading'}
              aria-label={t('student.vocabBook.addToVocabBook')}
              title={t('student.vocabBook.addToVocabBook')}
              className="flex h-7 w-7 items-center justify-center rounded-full bg-brand-600 text-white shadow-glow transition-colors ease-out-fast hover:bg-brand-700 disabled:cursor-wait disabled:opacity-60"
            >
              {status === 'loading' ? (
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
          )}
        </div>
      )}

      {target && status === 'manual' && (
        <div
          className="fixed z-50 w-80 max-w-[calc(100vw-1rem)] rounded-xl border border-neutral-200 bg-white p-3.5 shadow-soft"
          style={{ left: panelLeft, top: panelTop }}
        >
          <h3 className="text-sm font-semibold text-neutral-800">
            {t('student.vocabBook.manualFormTitle')}
          </h3>
          <p className="mt-1 rounded-lg bg-neutral-50 px-2 py-1 text-sm font-medium text-neutral-700">
            {target.word}
          </p>
          <div className="mt-2.5 space-y-2">
            <input
              className="h-9 w-full rounded-lg border border-neutral-200 px-3 text-sm outline-none transition-colors ease-out-fast focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
              placeholder={t('student.vocabBook.translationZhLabel')}
              value={translationZh}
              onChange={(e) => setTranslationZh(e.target.value)}
              autoFocus
            />
            <input
              className="h-9 w-full rounded-lg border border-neutral-200 px-3 text-sm outline-none transition-colors ease-out-fast focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
              placeholder={t('student.vocabBook.translationEnLabel')}
              value={translationEn}
              onChange={(e) => setTranslationEn(e.target.value)}
            />
            <select
              className="h-9 w-full rounded-lg border border-neutral-200 px-3 text-sm outline-none transition-colors ease-out-fast focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
              value={wordType}
              onChange={(e) => setWordType(e.target.value as VocabBookWordType)}
              aria-label={t('student.vocabBook.wordTypeLabel')}
            >
              {WORD_TYPES.map((type) => (
                <option key={type} value={type}>
                  {t(`student.vocabBook.type${type}`)}
                </option>
              ))}
            </select>
          </div>
          {errorCode && (
            <p className="mt-2 rounded-lg bg-red-50 px-2 py-1 text-xs text-red-600">
              {t(`error.${errorCode}`, { defaultValue: t('student.vocabBook.lookupFailed') })}
            </p>
          )}
          <div className="mt-3 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setTarget(null);
                setStatus('idle');
                setErrorCode(null);
              }}
              className="rounded-lg border border-neutral-200 px-3 py-1.5 text-[13px] text-neutral-600 transition-colors ease-out-fast hover:bg-neutral-50"
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              onClick={() => void submitManualEntry()}
              disabled={manualBusy || !translationZh.trim() || !translationEn.trim()}
              className="rounded-lg bg-brand-600 px-3 py-1.5 text-[13px] font-semibold text-white shadow-soft transition-colors ease-out-fast hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {t('common.submit')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
