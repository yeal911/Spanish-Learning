import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  createStudent,
  deleteStudent,
  fetchLearningReport,
  fetchStudents,
  fetchStudentDetail,
  resetStudentPassword,
  resetStudentProgress,
  updateStudent,
  type AdminStudent,
  type AdminStudentDetail,
  type LearningReport,
} from '../../lib/admin';
import { DotBadge } from '@/components/ui/badge';
import { SectionCard } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorBanner } from '@/components/ui/error-banner';
import { inputClass } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { StatCard } from '@/components/ui/stat-card';
import { SuccessNotice } from '@/components/ui/success-notice';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

/**
 * 学生管理页（§8 /admin/students）：
 * 列表（搜索 / 状态 / at-risk 过滤打标）、新建账号、行内编辑 / 删除
 * （POLA-84-5：删除级联清理该生全部数据，确认后执行）、详情
 * （级别干预 / 冻结）、重置密码、重置进度、学习诊断报告（§9.4）。
 */

const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
const RISK_FLAGS = ['DISENGAGED', 'SLIDING_SCORE', 'REVIEW_BACKLOG'] as const;

function RiskBadges({ flags }: { flags: string[] }) {
  const { t } = useTranslation();
  if (flags.length === 0) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {flags.map((flag) => (
        <DotBadge key={flag} tone="red">
          {t(`admin.students.risk.${flag}`)}
        </DotBadge>
      ))}
    </div>
  );
}

/** 学习诊断报告（trend / weakTags / dueBacklog / riskFlags，§9.4）。 */
function ReportView({ report }: { report: LearningReport }) {
  const { t, i18n } = useTranslation();
  const dateFormatter = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { month: 'numeric', day: 'numeric' }),
    [i18n.language],
  );
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-lg bg-muted p-3">
          <p className="text-xs text-foreground-faint">{t('admin.students.report.dueBacklog')}</p>
          <p className="mt-1 text-xl font-bold text-foreground">{report.dueBacklog}</p>
        </div>
        <div className="rounded-lg bg-muted p-3">
          <p className="text-xs text-foreground-faint">{t('admin.students.report.weakTagCount')}</p>
          <p className="mt-1 text-xl font-bold text-foreground">{report.weakTags.length}</p>
        </div>
        <div className="rounded-lg bg-muted p-3">
          <p className="text-xs text-foreground-faint">{t('admin.students.report.riskCount')}</p>
          <p className="mt-1 text-xl font-bold text-foreground">{report.riskFlags.length}</p>
        </div>
      </div>

      <div>
        <p className="text-xs font-semibold text-muted-foreground">{t('admin.students.report.trendTitle')}</p>
        <div className="mt-2 flex h-20 items-end gap-1">
          {report.trend.map((point) => (
            <div
              key={point.date}
              className={`flex-1 rounded-t ${point.studied ? 'bg-primary-500' : 'bg-secondary'}`}
              style={{ height: `${point.score !== null ? Math.max(6, point.score) : 6}%` }}
              title={dateFormatter.format(new Date(point.date))}
            />
          ))}
        </div>
      </div>

      {report.weakTags.length > 0 && (
        <div>
          <p className="text-xs font-semibold text-muted-foreground">{t('admin.students.report.weakTagsTitle')}</p>
          <ul className="mt-2 space-y-1">
            {report.weakTags.map((tag) => (
              <li key={tag.key} className="text-sm text-foreground-tertiary">
                {t(`errorTag.${tag.key}`, { defaultValue: tag.key })}
                {tag.suggestedTopics.length > 0 && (
                  <span className="ml-2 text-xs text-foreground-faint">
                    {t('student.dashboard.suggestedTopics', {
                      topics: tag.suggestedTopics.map((s) => s.title).join(' · '),
                    })}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export default function AdminStudentsPage() {
  const { t, i18n } = useTranslation();
  const [students, setStudents] = useState<AdminStudent[] | null>(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [risk, setRisk] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // 新建表单（默认收起，点顶部「新建账号」展开，减少常态滚动）
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({ email: '', username: '', password: '', currentLevel: 'A1' });

  // 行内编辑（POLA-84-5）：与新建一致的表单，预填当前值；密码留空 = 不改
  const [editing, setEditing] = useState<AdminStudent | null>(null);
  const [editForm, setEditForm] = useState({ email: '', username: '', password: '', currentLevel: 'A1' });

  // 删除确认（POLA-84-5）：确认后才调 DELETE（后端级联清理该生全部数据）
  const [deleting, setDeleting] = useState<AdminStudent | null>(null);

  // 详情面板
  const [detail, setDetail] = useState<AdminStudentDetail | null>(null);
  const [report, setReport] = useState<LearningReport | null>(null);

  const dateFormatter = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' }),
    [i18n.language],
  );

  const reload = useCallback(async () => {
    try {
      const res = await fetchStudents({
        search: search || undefined,
        status: status || undefined,
        risk: risk || undefined,
      });
      setStudents(res.items);
      setError(null);
    } catch (err) {
      setError(err);
    }
  }, [search, status, risk]);

  useEffect(() => {
    void reload();
  }, [reload]);

  async function openDetail(id: number) {
    setReport(null);
    try {
      const [d, r] = await Promise.all([fetchStudentDetail(id), fetchLearningReport(id)]);
      setDetail(d);
      setReport(r);
    } catch (err) {
      setError(err);
    }
  }

  async function handleCreate() {
    setBusy(true);
    setNotice(null);
    try {
      await createStudent({
        email: createForm.email.trim(),
        username: createForm.username.trim(),
        password: createForm.password,
        currentLevel: createForm.currentLevel,
      });
      setNotice(t('admin.students.created'));
      setCreateForm({ email: '', username: '', password: '', currentLevel: 'A1' });
      await reload();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdate(id: number, input: Parameters<typeof updateStudent>[1]) {
    setBusy(true);
    setNotice(null);
    try {
      await updateStudent(id, input);
      setNotice(t('admin.students.updated'));
      await reload();
      await openDetail(id);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleResetPassword(id: number) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await resetStudentPassword(id);
      setNotice(
        res.generatedPassword
          ? t('admin.students.passwordGenerated', { password: res.generatedPassword })
          : t('admin.students.passwordReset'),
      );
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleResetProgress(id: number) {
    setBusy(true);
    setNotice(null);
    try {
      await resetStudentProgress(id);
      setNotice(t('admin.students.progressReset'));
      await reload();
      await openDetail(id);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  function openEdit(s: AdminStudent) {
    setEditing(s);
    setEditForm({ email: s.email, username: s.username, password: '', currentLevel: s.currentLevel });
  }

  async function handleEditSave() {
    if (!editing) return;
    setBusy(true);
    setNotice(null);
    try {
      await updateStudent(editing.id, {
        email: editForm.email.trim(),
        username: editForm.username.trim(),
        currentLevel: editForm.currentLevel,
        // 密码留空 = 不修改；填了才提交（后端 min(8) 校验）
        ...(editForm.password ? { password: editForm.password } : {}),
      });
      setNotice(t('admin.students.updated'));
      setEditing(null);
      await reload();
      if (detail?.id === editing.id) await openDetail(editing.id);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteConfirmed() {
    if (!deleting) return;
    setBusy(true);
    setNotice(null);
    try {
      await deleteStudent(deleting.id);
      setNotice(t('admin.students.deleted', { name: deleting.username }));
      // 该生详情面板若开着，一并收起
      if (detail?.id === deleting.id) {
        setDetail(null);
        setReport(null);
      }
      setDeleting(null);
      await reload();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        sticky
        title={t('admin.students.title')}
        description={t('admin.students.description')}
        actions={
          <Button type="button" onClick={() => setCreateOpen((v) => !v)}>
            {t('admin.students.create')}
          </Button>
        }
      />

      {error !== null && <ErrorBanner error={error} />}
      {notice && <div className="mb-3"><SuccessNotice message={notice} /></div>}

      <SectionCard>
        <div className="mb-3 flex flex-wrap gap-2">
          <Input
            className="max-w-xs"
            placeholder={t('admin.students.searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select className={`${inputClass} max-w-36`} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">{t('admin.students.allStatuses')}</option>
            <option value="ACTIVE">{t('admin.students.statusACTIVE')}</option>
            <option value="SUSPENDED">{t('admin.students.statusSUSPENDED')}</option>
            <option value="ARCHIVED">{t('admin.students.statusARCHIVED')}</option>
          </select>
          <select className={`${inputClass} max-w-36`} value={risk} onChange={(e) => setRisk(e.target.value)}>
            <option value="">{t('admin.students.allRisks')}</option>
            {RISK_FLAGS.map((f) => (
              <option key={f} value={f}>{t(`admin.students.risk.${f}`)}</option>
            ))}
          </select>
        </div>

        {!students ? (
          <Skeleton rows={5} />
        ) : students.length === 0 ? (
          <EmptyState>{t('admin.students.empty')}</EmptyState>
        ) : (
          <ul className="max-h-[60vh] divide-y divide-border-soft overflow-y-auto">
            {students.map((s) => (
              <li key={s.id} className="flex items-start gap-3 py-2 hover:bg-muted">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 truncate text-sm font-medium text-foreground">
                    {s.username}
                    <span className="text-xs font-normal text-foreground-faint">{s.email}</span>
                    {s.status !== 'ACTIVE' && (
                      <DotBadge tone={s.status === 'SUSPENDED' ? 'amber' : 'neutral'}>
                        {t(`admin.students.status${s.status}`)}
                      </DotBadge>
                    )}
                  </p>
                  <p className="text-xs text-foreground-faint">
                    {s.currentLevel} · {t('admin.students.lastStudy', {
                      date: s.lastStudyAt ? dateFormatter.format(new Date(s.lastStudyAt)) : t('admin.students.neverStudied'),
                    })}
                  </p>
                  <RiskBadges flags={s.riskFlags} />
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  <Button type="button" variant="secondary" size="sm" onClick={() => openDetail(s.id)}>
                    {t('admin.students.detail')}
                  </Button>
                  <Button type="button" variant="secondary" size="sm" onClick={() => openEdit(s)}>
                    {t('admin.common.edit')}
                  </Button>
                  <Button type="button" variant="danger" size="sm" onClick={() => setDeleting(s)}>
                    {t('admin.common.delete')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      {/* 新建账号：默认收起，从顶部主操作展开 */}
      {createOpen && (
        <SectionCard title={t('admin.students.createTitle')}>
          <div className="grid gap-3 md:grid-cols-2">
            <Input
             
              placeholder={t('login.email')}
              value={createForm.email}
              onChange={(e) => setCreateForm({ ...createForm, email: e.target.value })}
            />
            <Input
             
              placeholder={t('admin.students.username')}
              value={createForm.username}
              onChange={(e) => setCreateForm({ ...createForm, username: e.target.value })}
            />
            <Input
             
              type="password"
              placeholder={t('admin.students.password')}
              value={createForm.password}
              onChange={(e) => setCreateForm({ ...createForm, password: e.target.value })}
              minLength={8}
            />
            <div className="flex gap-2">
              <select
                className={`${inputClass} max-w-24`}
                value={createForm.currentLevel}
                onChange={(e) => setCreateForm({ ...createForm, currentLevel: e.target.value })}
              >
                {LEVELS.map((l) => (
                  <option key={l} value={l}>{l}</option>
                ))}
              </select>
              <Button
                type="button"
               
                onClick={handleCreate}
                disabled={busy || !createForm.email.trim() || !createForm.username.trim() || createForm.password.length < 8}
              >
                {t('admin.common.add')}
              </Button>
            </div>
          </div>
        </SectionCard>
      )}

      {/* 行内编辑（POLA-84-5）：与新建一致的表单，预填当前值 */}
      {editing && (
        <SectionCard
          title={t('admin.students.editTitle', { name: editing.username })}
          actions={
            <Button type="button" variant="secondary" size="sm" onClick={() => setEditing(null)}>
              {t('common.cancel')}
            </Button>
          }
        >
          <div className="grid gap-3 md:grid-cols-2">
            <Input
             
              placeholder={t('login.email')}
              value={editForm.email}
              onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
            />
            <Input
             
              placeholder={t('admin.students.username')}
              value={editForm.username}
              onChange={(e) => setEditForm({ ...editForm, username: e.target.value })}
            />
            <Input
             
              type="password"
              placeholder={t('admin.students.newPasswordOptional')}
              value={editForm.password}
              onChange={(e) => setEditForm({ ...editForm, password: e.target.value })}
              minLength={8}
            />
            <div className="flex gap-2">
              <select
                className={`${inputClass} max-w-24`}
                value={editForm.currentLevel}
                onChange={(e) => setEditForm({ ...editForm, currentLevel: e.target.value })}
              >
                {LEVELS.map((l) => (
                  <option key={l} value={l}>{l}</option>
                ))}
              </select>
              <Button
                type="button"
               
                onClick={handleEditSave}
                disabled={busy || !editForm.email.trim() || !editForm.username.trim() || (editForm.password.length > 0 && editForm.password.length < 8)}
              >
                {t('admin.common.save')}
              </Button>
            </div>
          </div>
        </SectionCard>
      )}

      {/* 删除确认（POLA-84-5）：列明级联删除范围，确认后才调 DELETE */}
      {deleting && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-overlay/30 p-4">
          <div className="w-full max-w-md rounded-xl bg-card p-5 shadow-soft">
            <h3 className="text-base font-semibold text-foreground">
              {t('admin.students.deleteConfirmTitle', { name: deleting.username })}
            </h3>
            <p className="mt-2 text-sm text-foreground-tertiary">{t('admin.students.deleteConfirmBody')}</p>
            <p className="mt-2 text-xs text-destructive">{t('admin.students.deleteConfirmNote')}</p>
            <div className="mt-4 flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setDeleting(null)}
                disabled={busy}
              >
                {t('common.cancel')}
              </Button>
              <Button
                type="button"
                variant="danger"
                onClick={handleDeleteConfirmed}
                disabled={busy}
              >
                {t('admin.common.delete')}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* 详情 + 学习诊断报告 */}
      {detail && (
        <SectionCard
          title={t('admin.students.detailTitle', { name: detail.username })}
          actions={
            <Button type="button" variant="secondary" size="sm" onClick={() => setDetail(null)}>
              {t('common.cancel')}
            </Button>
          }
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <StatCard label={t('admin.students.stats.vocab')} value={detail.stats.vocabCount} />
            <StatCard label={t('admin.students.stats.due')} value={detail.stats.dueReviewCount} />
            <StatCard label={t('admin.students.stats.completed')} value={detail.stats.completedTopics} />
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <select
              className={`${inputClass} max-w-28`}
              value={detail.currentLevel}
              onChange={(e) => handleUpdate(detail.id, { currentLevel: e.target.value })}
              disabled={busy}
            >
              {LEVELS.map((l) => (
                <option key={l} value={l}>{l}</option>
              ))}
            </select>
            <Button
              type="button"
              variant="secondary" size="sm"
              onClick={() =>
                handleUpdate(detail.id, { status: detail.status === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED' })
              }
              disabled={busy}
            >
              {detail.status === 'SUSPENDED'
                ? t('admin.students.unfreeze')
                : t('admin.students.freeze')}
            </Button>
            <Button type="button" variant="secondary" size="sm" onClick={() => handleResetPassword(detail.id)} disabled={busy}>
              {t('admin.students.resetPassword')}
            </Button>
            <Button type="button" variant="danger" size="sm" onClick={() => handleResetProgress(detail.id)} disabled={busy}>
              {t('admin.students.resetProgress')}
            </Button>
          </div>

          {report && (
            <div className="mt-4 border-t border-border-soft pt-3">
              <h3 className="mb-3 text-sm font-semibold text-foreground-tertiary">{t('admin.students.report.title')}</h3>
              <ReportView report={report} />
            </div>
          )}
        </SectionCard>
      )}
    </>
  );
}
