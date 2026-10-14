import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fetchErrorTags, updateErrorTag, type AdminErrorTag } from '../../lib/admin';
import {
  Card,
  DotBadge,
  ErrorBanner,
  PageHeader,
  Skeleton,
  SuccessNotice,
  inputClass,
  primaryButtonSmClass,
  secondaryButtonSmClass,
} from './ui';

/**
 * 错误标签维护页（§8 /admin/error-tags，§9.4 API）：
 * ErrorTag 字典的启用/停用与多语标签名（labelLocal）编辑。
 * 文案全部走 i18n 键。
 */

/** labelLocal 编辑用的语言键（与 seed 字典口径一致）。 */
const LABEL_LANGS = ['zh-CN', 'en', 'es'] as const;

export default function AdminErrorTagsPage() {
  const { t } = useTranslation();
  const [tags, setTags] = useState<AdminErrorTag[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** 当前编辑中的 tag key 与多语标签草稿 */
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});

  const reload = useCallback(async () => {
    try {
      const res = await fetchErrorTags();
      setTags(res.tags);
      setError(null);
    } catch (err) {
      setError(err);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  function startEdit(tag: AdminErrorTag) {
    setEditingKey(tag.key);
    setDraft(tag.labelLocal ?? {});
  }

  async function handleSave(key: string) {
    setBusy(true);
    setNotice(null);
    try {
      await updateErrorTag(key, { labelLocal: draft });
      setNotice(t('admin.errorTags.saved', { key }));
      setEditingKey(null);
      await reload();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleToggle(tag: AdminErrorTag) {
    setBusy(true);
    setNotice(null);
    try {
      await updateErrorTag(tag.key, { isActive: !tag.isActive });
      setNotice(
        t(tag.isActive ? 'admin.errorTags.deactivated' : 'admin.errorTags.activated', { key: tag.key }),
      );
      await reload();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader sticky title={t('admin.errorTags.title')} description={t('admin.errorTags.description')} />

      {error !== null && <ErrorBanner error={error} />}
      {notice && <div className="mb-3"><SuccessNotice message={notice} /></div>}

      <Card>
        {!tags ? (
          <Skeleton rows={6} />
        ) : (
          <ul className="max-h-[60vh] divide-y divide-border-soft overflow-y-auto">
            {tags.map((tag) => (
              <li key={tag.key} className="py-2 hover:bg-muted">
                <div className="flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-foreground">
                      <span className="font-mono">{tag.key}</span>
                      <span className="rounded bg-secondary px-1.5 py-0.5 text-xs text-muted-foreground">
                        {t(`admin.errorTags.category.${tag.category}`, { defaultValue: tag.category })}
                      </span>
                      {!tag.isActive && <DotBadge>{t('admin.errorTags.inactive')}</DotBadge>}
                    </p>
                    <p className="truncate text-xs text-foreground-faint">
                      {tag.labelLocal
                        ? Object.entries(tag.labelLocal)
                            .map(([lang, label]) => `${lang}: ${label}`)
                            .join(' · ')
                        : t('admin.errorTags.noLabels')}
                    </p>
                  </div>
                  <button
                    type="button"
                    className={secondaryButtonSmClass}
                    onClick={() => (editingKey === tag.key ? setEditingKey(null) : startEdit(tag))}
                    disabled={busy}
                  >
                    {editingKey === tag.key
                      ? t('admin.errorTags.closeEditor')
                      : t('admin.common.edit')}
                  </button>
                  <button
                    type="button"
                    className={secondaryButtonSmClass}
                    onClick={() => handleToggle(tag)}
                    disabled={busy}
                  >
                    {tag.isActive ? t('admin.errorTags.disable') : t('admin.errorTags.enable')}
                  </button>
                </div>

                {editingKey === tag.key && (
                  <div className="mt-2 grid gap-2 md:grid-cols-3">
                    {LABEL_LANGS.map((lang) => (
                      <label key={lang} className="text-xs text-muted-foreground">
                        {t(`admin.errorTags.labelLang.${lang}`)}
                        <input
                          className={`${inputClass} mt-1`}
                          value={draft[lang] ?? ''}
                          onChange={(e) => setDraft({ ...draft, [lang]: e.target.value })}
                        />
                      </label>
                    ))}
                    <div className="md:col-span-3">
                      <button
                        type="button"
                        className={primaryButtonSmClass}
                        onClick={() => handleSave(tag.key)}
                        disabled={busy}
                      >
                        {t('admin.common.save')}
                      </button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
