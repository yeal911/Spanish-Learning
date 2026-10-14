import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  batchImportVocab,
  createVocabEntry,
  deleteVocabEntry,
  exportVocab,
  fetchVocabList,
  updateVocabEntry,
  type AdminVocabEntry,
  type VocabEntryInput,
} from '../../lib/admin';
import { ApiError } from '../../lib/api';
import { DotBadge } from '@/components/ui/badge';
import { SectionCard } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorBanner } from '@/components/ui/error-banner';
import { inputClass } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { SuccessNotice } from '@/components/ui/success-notice';
import { Button, labelButtonSmClass } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

/**
 * 词汇字典页（§8 /admin/vocab）：
 * 搜索/类型过滤/分页列表、新建/编辑（中英双释义双必填、§3.1 变位表）、
 * 删除（在用词条仅停用）、批量导入导出。
 */

const WORD_TYPES = ['NOUN', 'VERB', 'ADJ', 'PHRASE'] as const;
const PAGE_SIZE = 20;

interface VocabForm {
  word: string;
  wordType: (typeof WORD_TYPES)[number];
  translationZh: string;
  translationEn: string;
  gender: '' | 'M' | 'F';
  exampleSentence: string;
  conjugationJson: string;
}

const emptyForm: VocabForm = {
  word: '',
  wordType: 'NOUN',
  translationZh: '',
  translationEn: '',
  gender: '',
  exampleSentence: '',
  conjugationJson: '',
};

function formToInput(form: VocabForm): VocabEntryInput {
  let conjugations: VocabEntryInput['conjugations'];
  if (form.conjugationJson.trim()) {
    conjugations = JSON.parse(form.conjugationJson) as VocabEntryInput['conjugations'];
  }
  return {
    word: form.word.trim(),
    wordType: form.wordType,
    translationZh: form.translationZh.trim(),
    translationEn: form.translationEn.trim(),
    gender: form.gender || undefined,
    exampleSentence: form.exampleSentence.trim() || undefined,
    conjugations,
  };
}

export default function AdminVocabPage() {
  const { t } = useTranslation();
  const [result, setResult] = useState<{ items: AdminVocabEntry[]; total: number } | null>(null);
  const [search, setSearch] = useState('');
  const [type, setType] = useState('');
  const [page, setPage] = useState(1);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState<AdminVocabEntry | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<VocabForm>(emptyForm);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    try {
      const res = await fetchVocabList({ search: search || undefined, type: type || undefined, page, limit: PAGE_SIZE });
      setResult(res);
      setError(null);
    } catch (err) {
      setError(err);
    }
  }, [search, type, page]);

  useEffect(() => {
    void reload();
  }, [reload]);

  function startCreate() {
    setEditing(null);
    setForm(emptyForm);
    setFormOpen(true);
  }

  function startEdit(entry: AdminVocabEntry) {
    setEditing(entry);
    setFormOpen(true);
    setForm({
      word: entry.word,
      wordType: entry.wordType,
      translationZh: entry.translationZh,
      translationEn: entry.translationEn,
      gender: entry.gender ?? '',
      exampleSentence: entry.exampleSentence ?? '',
      conjugationJson: entry.conjugations ?? '',
    });
  }

  async function handleSave() {
    setBusy(true);
    setNotice(null);
    try {
      const input = formToInput(form);
      if (editing) {
        await updateVocabEntry(editing.id, input);
        setNotice(t('admin.vocab.saved'));
      } else {
        await createVocabEntry(input);
        setNotice(t('admin.vocab.created'));
      }
      setEditing(null);
      setForm(emptyForm);
      setFormOpen(false);
      await reload();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(entry: AdminVocabEntry) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await deleteVocabEntry(entry.id);
      setNotice(res.deactivatedVocabEntryId ? t('admin.vocab.deactivated') : t('admin.vocab.deleted'));
      await reload();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleExport() {
    try {
      const res = await exportVocab(type || undefined);
      const blob = new Blob([JSON.stringify(res, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'vocab.json';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err);
    }
  }

  async function handleImportFile(file: File) {
    setBusy(true);
    setNotice(null);
    try {
      const pkg = JSON.parse(await file.text()) as { entries?: VocabEntryInput[] };
      if (!Array.isArray(pkg.entries) || pkg.entries.length === 0) {
        throw new ApiError('VALIDATION_INVALID_PARAM', 400);
      }
      const res = await batchImportVocab(pkg.entries);
      setNotice(t('admin.vocab.imported', { count: res.imported }));
      await reload();
    } catch (err) {
      setError(err instanceof ApiError ? err : { code: 'VALIDATION_INVALID_PARAM' });
    } finally {
      setBusy(false);
    }
  }

  const totalPages = result ? Math.max(1, Math.ceil(result.total / PAGE_SIZE)) : 1;

  return (
    <>
      <PageHeader
        sticky
        title={t('admin.vocab.title')}
        description={t('admin.vocab.description')}
        actions={
          <>
            <Button type="button" variant="secondary" size="sm" onClick={handleExport}>
              {t('admin.vocab.export')}
            </Button>
            <label className={labelButtonSmClass}>
              {t('admin.vocab.import')}
              <input
                type="file"
                accept="application/json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleImportFile(file);
                  e.target.value = '';
                }}
              />
            </label>
            <Button type="button" onClick={startCreate}>
              {t('admin.vocab.create')}
            </Button>
          </>
        }
      />

      {error !== null && <ErrorBanner error={error} />}
      {notice && <div className="mb-3"><SuccessNotice message={notice} /></div>}

      <SectionCard>
        <div className="mb-3 flex flex-wrap gap-2">
          <Input
            className="max-w-xs"
            placeholder={t('admin.vocab.searchPlaceholder')}
            value={search}
            onChange={(e) => {
              setPage(1);
              setSearch(e.target.value);
            }}
          />
          <select
            className={`${inputClass} max-w-32`}
            value={type}
            onChange={(e) => {
              setPage(1);
              setType(e.target.value);
            }}
          >
            <option value="">{t('admin.vocab.allTypes')}</option>
            {WORD_TYPES.map((w) => (
              <option key={w} value={w}>{t(`admin.vocab.type${w}`)}</option>
            ))}
          </select>
        </div>

        {!result ? (
          <Skeleton rows={6} />
        ) : result.items.length === 0 ? (
          <EmptyState>{t('common.empty')}</EmptyState>
        ) : (
          <>
            <ul className="divide-y divide-border-soft">
              {result.items.map((entry) => (
                <li key={entry.id} className="flex items-center gap-3 py-2 hover:bg-muted">
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 truncate text-sm font-medium text-foreground">
                      {entry.word}
                      {!entry.isActive && <DotBadge>{t('admin.vocab.inactive')}</DotBadge>}
                    </p>
                    <p className="truncate text-xs text-foreground-faint">
                      {t(`admin.vocab.type${entry.wordType}`)} · {entry.translationZh} · {entry.translationEn}
                    </p>
                  </div>
                  <Button type="button" variant="secondary" size="sm" onClick={() => startEdit(entry)}>
                    {t('admin.common.edit')}
                  </Button>
                  <Button type="button" variant="danger" size="sm" onClick={() => handleDelete(entry)} disabled={busy}>
                    {t('admin.common.delete')}
                  </Button>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex items-center justify-between text-[13px] text-muted-foreground">
              <span>{t('admin.vocab.total', { count: result.total })}</span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary" size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  {t('admin.common.prevPage')}
                </Button>
                <span>
                  {t('admin.common.pageIndicator', { page, total: totalPages })}
                </span>
                <Button
                  type="button"
                  variant="secondary" size="sm"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  {t('admin.common.nextPage')}
                </Button>
              </div>
            </div>
          </>
        )}
      </SectionCard>

      {formOpen && (
        <SectionCard title={editing ? t('admin.vocab.editTitle') : t('admin.vocab.createTitle')}>
          <div className="grid gap-3 md:grid-cols-2">
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">{t('admin.vocab.word')}</span>
              <Input
               
                value={form.word}
                onChange={(e) => setForm({ ...form, word: e.target.value })}
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">{t('admin.vocab.wordType')}</span>
              <select
                className={inputClass}
                value={form.wordType}
                onChange={(e) => setForm({ ...form, wordType: e.target.value as VocabForm['wordType'] })}
              >
                {WORD_TYPES.map((w) => (
                  <option key={w} value={w}>{t(`admin.vocab.type${w}`)}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">{t('admin.vocab.translationZh')}</span>
              <Input
               
                value={form.translationZh}
                onChange={(e) => setForm({ ...form, translationZh: e.target.value })}
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">{t('admin.vocab.translationEn')}</span>
              <Input
               
                value={form.translationEn}
                onChange={(e) => setForm({ ...form, translationEn: e.target.value })}
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">{t('admin.vocab.gender')}</span>
              <select
                className={inputClass}
                value={form.gender}
                onChange={(e) => setForm({ ...form, gender: e.target.value as VocabForm['gender'] })}
              >
                <option value="">—</option>
                <option value="M">{t('student.dailyTask.genderM')}</option>
                <option value="F">{t('student.dailyTask.genderF')}</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">{t('admin.vocab.exampleSentence')}</span>
              <Input
               
                value={form.exampleSentence}
                onChange={(e) => setForm({ ...form, exampleSentence: e.target.value })}
              />
            </label>
            <label className="space-y-1 md:col-span-2">
              <span className="text-xs text-muted-foreground">{t('admin.vocab.conjugations')}</span>
              <textarea
                className={`${inputClass} min-h-24 font-mono text-xs`}
                value={form.conjugationJson}
                onChange={(e) => setForm({ ...form, conjugationJson: e.target.value })}
                placeholder='{"infinitive":"hablar","tenses":{"PRESENTE":{"yo":"hablo"}}}'
              />
            </label>
          </div>
          <div className="mt-4 flex gap-2">
            <Button
              type="button"
             
              onClick={handleSave}
              disabled={busy || !form.word.trim() || !form.translationZh.trim() || !form.translationEn.trim()}
            >
              {busy ? t('common.loading') : t('admin.common.save')}
            </Button>
            <Button
              type="button"
              variant="secondary" size="sm"
              onClick={() => {
                setEditing(null);
                setForm(emptyForm);
                setFormOpen(false);
              }}
            >
              {t('common.cancel')}
            </Button>
          </div>
        </SectionCard>
      )}
    </>
  );
}
