import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  createStudent,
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
import { Card, ErrorBanner, Loading, SuccessNotice, dangerButtonClass, inputClass, primaryButtonClass, secondaryButtonClass } from './ui';

/**
 * 学生管理页（§8 /admin/students）：
 * 列表（搜索 / 状态 / at-risk 过滤打标）、新建账号、详情编辑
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
        <span key={flag} className="rounded-full bg-red-50 px-2 py-0.5 text-xs text-red-600">
          {t(`admin.students.risk.${flag}`)}
        </span>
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
        <div className="rounded-lg bg-neutral-50 p-3">
          <p className="text-xs text-neutral-400">{t('admin.students.report.dueBacklog')}</p>
          <p className="mt-1 text-xl font-bold text-neutral-800">{report.dueBacklog}</p>
        </div>
        <div className="rounded-lg bg-neutral-50 p-3">
          <p className="text-xs text-neutral-400">{t('admin.students.report.weakTagCount')}</p>
          <p className="mt-1 text-xl font-bold text-neutral-800">{report.weakTags.length}</p>
        </div>
        <div className="rounded-lg bg-neutral-50 p-3">
          <p className="text-xs text-neutral-400">{t('admin.students.report.riskCount')}</p>
          <p className="mt-1 text-xl font-bold text-neutral-800">{report.riskFlags.length}</p>
        </div>
      </div>

      <div>
        <p className="text-xs font-semibold text-neutral-500">{t('admin.students.report.trendTitle')}</p>
        <div className="mt-2 flex h-20 items-end gap-1">
          {report.trend.map((point) => (
            <div
              key={point.date}
              className={`flex-1 rounded-t ${point.studied ? 'bg-brand-500' : 'bg-neutral-100'}`}
              style={{ height: `${point.score !== null ? Math.max(6, point.score) : 6}%` }}
              title={dateFormatter.format(new Date(point.date))}
            />
          ))}
        </div>
      </div>

      {report.weakTags.length > 0 && (
        <div>
          <p className="text-xs font-semibold text-neutral-500">{t('admin.students.report.weakTagsTitle')}</p>
          <ul className="mt-2 space-y-1">
            {report.weakTags.map((tag) => (
              <li key={tag.key} className="text-sm text-neutral-600">
                {t(`errorTag.${tag.key}`, { defaultValue: tag.key })}
                {tag.suggestedTopics.length > 0 && (
                  <span className="ml-2 text-xs text-neutral-400">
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

  // 新建表单
  const [createForm, setCreateForm] = useState({ email: '', username: '', password: '', currentLevel: 'A1' });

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

  return (
    <>
      <Card
        title={t('admin.students.title')}
        actions={
          <button type="button" className={primaryButtonClass} onClick={() => setDetail(null)}>
            {t('admin.students.create')}
          </button>
        }
      >
        <div className="mb-4 flex flex-wrap gap-2">
          <input
            className={`${inputClass} max-w-xs`}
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

        {error !== null && <ErrorBanner error={error} />}
        {notice && <div className="mb-3"><SuccessNotice message={notice} /></div>}

        {!students ? (
          <Loading />
        ) : students.length === 0 ? (
          <p className="text-sm text-neutral-400">{t('admin.students.empty')}</p>
        ) : (
          <ul className="divide-y divide-neutral-100">
            {students.map((s) => (
              <li key={s.id} className="flex items-start gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-neutral-800">
                    {s.username}
                    <span className="ml-2 text-xs font-normal text-neutral-400">{s.email}</span>
                    {s.status !== 'ACTIVE' && (
                      <span className="ml-2 rounded bg-neutral-100 px-1.5 py-0.5 text-xs text-neutral-400">
                        {t(`admin.students.status${s.status}`)}
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-neutral-400">
                    {s.currentLevel} · {t('admin.students.lastStudy', {
                      date: s.lastStudyAt ? dateFormatter.format(new Date(s.lastStudyAt)) : t('admin.students.neverStudied'),
                    })}
                  </p>
                  <RiskBadges flags={s.riskFlags} />
                </div>
                <button type="button" className={secondaryButtonClass} onClick={() => openDetail(s.id)}>
                  {t('admin.students.detail')}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* 新建账号 */}
      <Card title={t('admin.students.createTitle')}>
        <div className="grid gap-2 sm:grid-cols-4">
          <input
            className={inputClass}
            placeholder={t('login.email')}
            value={createForm.email}
            onChange={(e) => setCreateForm({ ...createForm, email: e.target.value })}
          />
          <input
            className={inputClass}
            placeholder={t('admin.students.username')}
            value={createForm.username}
            onChange={(e) => setCreateForm({ ...createForm, username: e.target.value })}
          />
          <input
            className={inputClass}
            type="password"
            placeholder={t('admin.students.password')}
            value={createForm.password}
            onChange={(e) => setCreateForm({ ...createForm, password: e.target.value })}
            minLength={8}
          />
          <div className="flex gap-2">
            <select
              className={inputClass}
              value={createForm.currentLevel}
              onChange={(e) => setCreateForm({ ...createForm, currentLevel: e.target.value })}
            >
              {LEVELS.map((l) => (
                <option key={l} value={l}>{l}</option>
              ))}
            </select>
            <button
              type="button"
              className={primaryButtonClass}
              onClick={handleCreate}
              disabled={busy || !createForm.email.trim() || !createForm.username.trim() || createForm.password.length < 8}
            >
              {t('admin.common.add')}
            </button>
          </div>
        </div>
      </Card>

      {/* 详情 + 学习诊断报告 */}
      {detail && (
        <Card
          title={t('admin.students.detailTitle', { name: detail.username })}
          actions={
            <button type="button" className={secondaryButtonClass} onClick={() => setDetail(null)}>
              {t('common.cancel')}
            </button>
          }
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-lg bg-neutral-50 p-3">
              <p className="text-xs text-neutral-400">{t('admin.students.stats.vocab')}</p>
              <p className="mt-1 text-xl font-bold text-neutral-800">{detail.stats.vocabCount}</p>
            </div>
            <div className="rounded-lg bg-neutral-50 p-3">
              <p className="text-xs text-neutral-400">{t('admin.students.stats.due')}</p>
              <p className="mt-1 text-xl font-bold text-neutral-800">{detail.stats.dueReviewCount}</p>
            </div>
            <div className="rounded-lg bg-neutral-50 p-3">
              <p className="text-xs text-neutral-400">{t('admin.students.stats.completed')}</p>
              <p className="mt-1 text-xl font-bold text-neutral-800">{detail.stats.completedTopics}</p>
            </div>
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
            <button
              type="button"
              className={secondaryButtonClass}
              onClick={() =>
                handleUpdate(detail.id, { status: detail.status === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED' })
              }
              disabled={busy}
            >
              {detail.status === 'SUSPENDED'
                ? t('admin.students.unfreeze')
                : t('admin.students.freeze')}
            </button>
            <button type="button" className={secondaryButtonClass} onClick={() => handleResetPassword(detail.id)} disabled={busy}>
              {t('admin.students.resetPassword')}
            </button>
            <button type="button" className={dangerButtonClass} onClick={() => handleResetProgress(detail.id)} disabled={busy}>
              {t('admin.students.resetProgress')}
            </button>
          </div>

          {report && (
            <div className="mt-6 border-t border-neutral-100 pt-4">
              <h3 className="mb-3 text-sm font-semibold text-neutral-600">{t('admin.students.report.title')}</h3>
              <ReportView report={report} />
            </div>
          )}
        </Card>
      )}
    </>
  );
}
