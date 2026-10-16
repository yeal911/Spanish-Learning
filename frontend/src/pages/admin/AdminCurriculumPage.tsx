import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  createTopic,
  deleteTopic,
  exportCurriculum,
  fetchCurriculum,
  importCurriculum,
  reorderTopics,
  updateTopic,
  type AdminTopic,
} from '../../lib/admin';
import { ApiError } from '../../lib/api';
import { DotBadge } from '@/components/ui/badge';
import { labelButtonSmClass } from '@/components/ui/button';
import { SectionCard } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorBanner } from '@/components/ui/error-banner';
import { inputClass } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { SuccessNotice } from '@/components/ui/success-notice';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

/**
 * 大纲配置页（§8 /admin/curriculum）：
 * Topic 列表 / 新建 / 编辑（含词条勾选）/ 上移下移排序 / JSON 导入导出。
 */

const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];

interface TopicForm {
  level: string;
  sortOrder: number;
  title: string;
  descriptionZh: string;
  descriptionEn: string;
  grammarFocus: string;
  errorTagKeys: string;
  vocabEntryIds: string;
}

const emptyForm: TopicForm = {
  level: 'A1',
  sortOrder: 1,
  title: '',
  descriptionZh: '',
  descriptionEn: '',
  grammarFocus: '',
  errorTagKeys: '',
  vocabEntryIds: '',
};

function parseForm(form: TopicForm) {
  // Topic 说明（中文/英文）→ descriptionLocal JSON（POLA-94）；两者均空则不传（保持原值/置空由后端口径决定）
  const descriptionLocal: Record<string, string> = {};
  if (form.descriptionZh.trim()) descriptionLocal['zh-CN'] = form.descriptionZh.trim();
  if (form.descriptionEn.trim()) descriptionLocal.en = form.descriptionEn.trim();
  return {
    level: form.level,
    sortOrder: Number(form.sortOrder) || 0,
    title: form.title.trim(),
    ...(Object.keys(descriptionLocal).length > 0 ? { descriptionLocal } : {}),
    grammarFocus: form.grammarFocus.trim() || undefined,
    errorTagKeys: form.errorTagKeys
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean),
    vocabEntryIds: form.vocabEntryIds
      .split(/[,，]/)
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0),
  };
}

export default function AdminCurriculumPage() {
  const { t } = useTranslation();
  const [topics, setTopics] = useState<AdminTopic[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState<AdminTopic | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<TopicForm>(emptyForm);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    try {
      const res = await fetchCurriculum();
      setTopics(res.topics);
      setError(null);
    } catch (err) {
      setError(err);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  function startCreate() {
    setEditing(null);
    setForm({ ...emptyForm, sortOrder: (topics?.length ?? 0) + 1 });
    setFormOpen(true);
  }

  function startEdit(topic: AdminTopic) {
    setEditing(topic);
    setFormOpen(true);
    setForm({
      level: topic.level,
      sortOrder: topic.sortOrder,
      title: topic.title,
      descriptionZh: topic.descriptionLocal ? (JSON.parse(topic.descriptionLocal)['zh-CN'] ?? '') : '',
      descriptionEn: topic.descriptionLocal ? (JSON.parse(topic.descriptionLocal).en ?? '') : '',
      grammarFocus: topic.grammarFocus ?? '',
      errorTagKeys: topic.errorTagKeys ? JSON.parse(topic.errorTagKeys).join(', ') : '',
      vocabEntryIds: topic.vocabEntryIds.join(', '),
    });
  }

  async function handleSave() {
    setBusy(true);
    setNotice(null);
    try {
      const input = parseForm(form);
      if (editing) {
        await updateTopic(editing.id, input);
        setNotice(t('admin.curriculum.saved'));
      } else {
        await createTopic(input);
        setNotice(t('admin.curriculum.created'));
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

  async function handleDelete(topic: AdminTopic) {
    setBusy(true);
    setNotice(null);
    try {
      await deleteTopic(topic.id);
      setNotice(t('admin.curriculum.deleted'));
      await reload();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  /** 上移/下移：与相邻 Topic 交换 sortOrder（拖拽排序的后端契约等价操作）。 */
  async function handleMove(index: number, direction: -1 | 1) {
    if (!topics) return;
    const target = index + direction;
    if (target < 0 || target >= topics.length) return;
    const a = topics[index];
    const b = topics[target];
    setBusy(true);
    try {
      await reorderTopics([
        { id: a.id, sortOrder: b.sortOrder },
        { id: b.id, sortOrder: a.sortOrder },
      ]);
      await reload();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleExport() {
    try {
      const pkg = await exportCurriculum();
      const blob = new Blob([JSON.stringify(pkg, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'curriculum.json';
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
      const pkg = JSON.parse(await file.text()) as Parameters<typeof importCurriculum>[0];
      const res = await importCurriculum(pkg);
      setNotice(t('admin.curriculum.imported', { topics: res.importedTopics, vocab: res.importedVocabEntries }));
      await reload();
    } catch (err) {
      setError(err instanceof ApiError ? err : { code: 'VALIDATION_INVALID_PARAM' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        sticky
        title={t('admin.curriculum.title')}
        description={t('admin.curriculum.description')}
        actions={
          <>
            <Button type="button" variant="secondary" size="sm" onClick={handleExport}>
              {t('admin.curriculum.export')}
            </Button>
            <label className={labelButtonSmClass}>
              {t('admin.curriculum.import')}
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
              {t('admin.curriculum.create')}
            </Button>
          </>
        }
      />

      {error !== null && <ErrorBanner error={error} />}
      {notice && <div className="mb-3"><SuccessNotice message={notice} /></div>}

      <SectionCard>
        {!topics ? (
          <Skeleton rows={5} />
        ) : topics.length === 0 ? (
          <EmptyState>{t('admin.curriculum.empty')}</EmptyState>
        ) : (
          <ul className="max-h-[60vh] divide-y divide-border-soft overflow-y-auto">
            {topics.map((topic, i) => (
              <li key={topic.id} className="flex items-center gap-3 py-2 hover:bg-muted">
                <div className="flex flex-col">
                  <Button
                    variant="ghost"
                    className="px-1 text-xs leading-4 text-foreground-faint hover:bg-transparent hover:text-primary disabled:opacity-30"
                    onClick={() => handleMove(i, -1)}
                    disabled={busy || i === 0}
                    aria-label={t('admin.curriculum.moveUp')}
                  >
                    ▲
                  </Button>
                  <Button
                    variant="ghost"
                    className="px-1 text-xs leading-4 text-foreground-faint hover:bg-transparent hover:text-primary disabled:opacity-30"
                    onClick={() => handleMove(i, 1)}
                    disabled={busy || i === topics.length - 1}
                    aria-label={t('admin.curriculum.moveDown')}
                  >
                    ▼
                  </Button>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 truncate text-sm font-medium text-foreground">
                    <DotBadge tone="brand">{topic.level}</DotBadge>
                    {topic.title}
                  </p>
                  <p className="truncate text-xs text-foreground-faint">
                    #{topic.sortOrder}
                    {topic.grammarFocus ? ` · ${topic.grammarFocus}` : ''}
                    {topic.vocabEntryIds.length > 0 &&
                      ` · ${t('admin.curriculum.vocabCount', { count: topic.vocabEntryIds.length })}`}
                  </p>
                </div>
                <Button type="button" variant="secondary" size="sm" onClick={() => startEdit(topic)}>
                  {t('admin.common.edit')}
                </Button>
                <Button type="button" variant="danger" size="sm" onClick={() => handleDelete(topic)} disabled={busy}>
                  {t('admin.common.delete')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      {formOpen && (
        <SectionCard title={editing ? t('admin.curriculum.editTitle') : t('admin.curriculum.createTitle')}>
          <div className="grid gap-3 md:grid-cols-2">
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">{t('admin.curriculum.level')}</span>
              <select
                className={inputClass}
                value={form.level}
                onChange={(e) => setForm({ ...form, level: e.target.value })}
              >
                {LEVELS.map((l) => (
                  <option key={l} value={l}>{l}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">{t('admin.curriculum.sortOrder')}</span>
              <Input
               
                type="number"
                min={0}
                value={form.sortOrder}
                onChange={(e) => setForm({ ...form, sortOrder: Number(e.target.value) })}
              />
            </label>
            <label className="space-y-1 md:col-span-2">
              <span className="text-xs text-muted-foreground">{t('admin.curriculum.topicTitle')}</span>
              <Input
               
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">{t('admin.curriculum.descriptionZh')}</span>
              <Input
               
                value={form.descriptionZh}
                onChange={(e) => setForm({ ...form, descriptionZh: e.target.value })}
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">{t('admin.curriculum.descriptionEn')}</span>
              <Input
               
                value={form.descriptionEn}
                onChange={(e) => setForm({ ...form, descriptionEn: e.target.value })}
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">{t('admin.curriculum.grammarFocus')}</span>
              <Input
               
                value={form.grammarFocus}
                onChange={(e) => setForm({ ...form, grammarFocus: e.target.value })}
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">{t('admin.curriculum.errorTagKeys')}</span>
              <Input
               
                value={form.errorTagKeys}
                onChange={(e) => setForm({ ...form, errorTagKeys: e.target.value })}
                placeholder="VERB_CONJ, GENDER_AGREEMENT"
              />
            </label>
            <label className="space-y-1 md:col-span-2">
              <span className="text-xs text-muted-foreground">{t('admin.curriculum.vocabEntryIds')}</span>
              <Input
               
                value={form.vocabEntryIds}
                onChange={(e) => setForm({ ...form, vocabEntryIds: e.target.value })}
                placeholder="1, 2, 3"
              />
            </label>
          </div>
          <div className="mt-4 flex gap-2">
            <Button type="button" onClick={handleSave} disabled={busy || !form.title.trim()}>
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
