import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { fetchAdminOverview, type AdminOverview } from '../lib/auth';
import { ApiError } from '../lib/api';
import { StatCard } from '@/components/ui/stat-card';

/**
 * 首页（POLA-60-5 视觉升级）：
 * 品牌渐变 hero 卡 + 学生端入口卡（hover 抬升、入场错峰）/ 管理端概览 StatCard。
 * 修改密码收纳为默认折叠的 amber 区块；文案全部走 i18n 键。
 */

const inputClass =
  'w-full rounded-lg border border-input bg-card px-3 py-2 text-sm outline-none transition-colors ease-out-fast focus:border-primary-500';

/** 修改密码：默认折叠的 amber 警示区块，展开后显示表单（保留原有校验与错误口径）。 */
function ChangePasswordCard() {
  const { t } = useTranslation();
  const { changePassword } = useAuth();
  const [open, setOpen] = useState(false);
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorKey(null);
    setBusy(true);
    try {
      await changePassword(oldPassword, newPassword);
    } catch (err) {
      setErrorKey(err instanceof ApiError ? err.code : 'UNKNOWN');
      setBusy(false);
    }
  }

  return (
    <div className="animate-fade-in-up rounded-2xl border border-warning-200 bg-warning-50/70 p-4 shadow-soft [animation-delay:200ms]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 text-left"
      >
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-warning-800">{t('changePassword.title')}</span>
          <span className="mt-0.5 block text-xs text-warning-700">{t('changePassword.requiredNotice')}</span>
        </span>
        <span className="flex shrink-0 items-center gap-1 text-xs font-medium text-warning-700">
          {open ? t('changePassword.collapse') : t('changePassword.expand')}
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 20 20"
            fill="currentColor"
            aria-hidden="true"
            className={`h-4 w-4 transition-transform duration-200 ease-out-fast ${open ? 'rotate-180' : ''}`}
          >
            <path
              fillRule="evenodd"
              d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
              clipRule="evenodd"
            />
          </svg>
        </span>
      </button>

      {open && (
        <form className="mt-4 animate-scale-in space-y-3" onSubmit={handleSubmit}>
          <input
            className={inputClass}
            type="password"
            value={oldPassword}
            onChange={(e) => setOldPassword(e.target.value)}
            placeholder={t('changePassword.oldPassword')}
            autoComplete="current-password"
            required
          />
          <input
            className={inputClass}
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder={t('changePassword.newPassword')}
            autoComplete="new-password"
            minLength={8}
            required
          />
          {errorKey && (
            <p className="animate-scale-in rounded-lg bg-destructive-50 px-3 py-2 text-sm text-destructive">
              {t(`error.${errorKey}`, { defaultValue: t('error.UNKNOWN') })}
            </p>
          )}
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-warning px-4 py-2 text-sm font-semibold text-warning-foreground transition-colors ease-out-fast hover:bg-warning-700 disabled:opacity-50"
          >
            {busy ? t('common.loading') : t('changePassword.submit')}
          </button>
        </form>
      )}
    </div>
  );
}

/** 学生端入口卡：图标 + 标题 + 描述，hover 抬升（shadow-lift + 上移），入场错峰 fade-in-up。 */
function EntryCard({
  to,
  icon,
  title,
  description,
  delay,
  primary,
}: {
  to: string;
  icon: React.ReactNode;
  title: string;
  description: string;
  delay: string;
  primary?: boolean;
}) {
  return (
    <Link
      to={to}
      style={{ animationDelay: delay }}
      className={`group animate-fade-in-up block rounded-2xl p-5 shadow-soft transition-all duration-200 ease-out-fast hover:-translate-y-1 hover:shadow-lift ${
        primary ? 'bg-gradient-to-br from-primary-500 to-primary text-primary-foreground' : 'bg-card text-foreground'
      }`}
    >
      <span
        className={`inline-flex h-10 w-10 items-center justify-center rounded-xl ${
          primary ? 'bg-primary-foreground/15 text-primary-foreground' : 'bg-accent text-primary'
        }`}
      >
        {icon}
      </span>
      <span className="mt-3 flex items-center gap-1.5 text-base font-semibold">
        {title}
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 20 20"
          fill="currentColor"
          aria-hidden="true"
          className="h-4 w-4 opacity-60 transition-transform duration-200 ease-out-fast group-hover:translate-x-0.5"
        >
          <path
            fillRule="evenodd"
            d="M3 10a.75.75 0 01.75-.75h10.638L10.23 5.29a.75.75 0 111.04-1.08l5.5 5.25a.75.75 0 010 1.08l-5.5 5.25a.75.75 0 11-1.04-1.08l4.158-3.96H3.75A.75.75 0 013 10z"
            clipRule="evenodd"
          />
        </svg>
      </span>
      <span className={`mt-1 block text-sm ${primary ? 'text-primary-foreground' : 'text-muted-foreground'}`}>{description}</span>
    </Link>
  );
}

export default function HomePage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [overview, setOverview] = useState<AdminOverview | null>(null);

  useEffect(() => {
    if (user?.role === 'SUPER_ADMIN') {
      fetchAdminOverview()
        .then(setOverview)
        .catch(() => setOverview(null));
    }
  }, [user?.role]);

  if (!user) {
    return null;
  }

  const displayName = user.username ?? user.email ?? `#${user.id}`;
  const roleKey = user.role === 'SUPER_ADMIN' ? 'home.roleAdmin' : 'home.roleStudent';

  return (
    <div className="mt-8 space-y-6">
      {/* 品牌渐变 hero 卡：问候语 + 等级徽标 */}
      <section className="animate-fade-in-up relative overflow-hidden rounded-2xl bg-gradient-to-br from-primary-500 to-primary p-6 text-primary-foreground shadow-soft md:p-8">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-primary-foreground/10 blur-2xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 -left-10 h-48 w-48 rounded-full bg-primary-foreground/10 blur-2xl"
        />
        <div className="relative flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-2xl font-bold tracking-tight">{t('home.welcome', { name: displayName })}</h2>
            {/* POLA-115 走查：渐变上的白字透明度档（/80、/60）在浅色主题不足 4.5:1，提到全不透明，层次改由字号区分 */}
            <p className="mt-1.5 text-sm text-primary-foreground">{t(roleKey)}</p>
            <p className="mt-1 text-xs text-primary-foreground">{t('home.tokenCheck')}</p>
          </div>
          {user.currentLevel && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-primary-foreground/10 px-3.5 py-1.5 text-sm font-semibold backdrop-blur">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 20 20"
                fill="currentColor"
                aria-hidden="true"
                className="h-4 w-4"
              >
                <path
                  fillRule="evenodd"
                  d="M10 1.5l2.61 5.29 5.84.85-4.22 4.12.99 5.82L10 14.85l-5.22 2.73.99-5.82L1.55 7.64l5.84-.85L10 1.5z"
                  clipRule="evenodd"
                />
              </svg>
              {t('home.levelBadge', { level: user.currentLevel })}
            </span>
          )}
        </div>
      </section>

      {/* 学生端：两张入口卡 */}
      {user.role === 'STUDENT' && (
        <div className="grid gap-4 sm:grid-cols-2">
          <EntryCard
            to="/daily"
            delay="75ms"
            primary
            title={t('student.home.startDaily')}
            description={t('student.home.startDailyDesc')}
            icon={
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" strokeWidth={1.8} stroke="currentColor" className="h-5 w-5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.042A8.967 8.967 0 006 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 016 18c2.305 0 4.408.867 6 2.292m0-14.25a8.967 8.967 0 016-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0018 18a8.967 8.967 0 00-6 2.292m0-14.25v14.25" />
              </svg>
            }
          />
          <EntryCard
            to="/dashboard"
            delay="150ms"
            title={t('student.home.openDashboard')}
            description={t('student.home.openDashboardDesc')}
            icon={
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" strokeWidth={1.8} stroke="currentColor" className="h-5 w-5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.375 8.25c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.625c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.25zM15.75 3.375c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v16.5c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125v-16.5z" />
              </svg>
            }
          />
        </div>
      )}

      {/* 管理端：概览 StatCard 横排 */}
      {user.role === 'SUPER_ADMIN' && overview && (
        <div className="grid animate-fade-in-up grid-cols-2 gap-3 md:grid-cols-4 [animation-delay:75ms]">
          <StatCard label={t('home.overviewStudents')} value={overview.students} />
          <StatCard label={t('home.overviewTopics')} value={overview.topics} />
          <StatCard label={t('home.overviewVocab')} value={overview.vocabEntries} />
          <StatCard label={t('home.overviewErrorTags')} value={overview.errorTags} />
        </div>
      )}

      {/* 管理端：快捷入口 */}
      {user.role === 'SUPER_ADMIN' && (
        <div className="flex animate-fade-in-up flex-wrap gap-3 [animation-delay:150ms]">
          {(
            [
              { to: '/admin/curriculum', key: 'admin.nav.curriculum' },
              { to: '/admin/vocab', key: 'admin.nav.vocab' },
              { to: '/admin/agent-settings', key: 'admin.nav.agentSettings' },
              { to: '/admin/llm', key: 'admin.nav.llm' },
              { to: '/admin/students', key: 'admin.nav.students' },
            ] as const
          ).map((m) => (
            <Link
              key={m.to}
              to={m.to}
              className="rounded-xl border border-border bg-card px-4 py-2.5 text-sm text-foreground-tertiary shadow-soft transition-all duration-200 ease-out-fast hover:-translate-y-0.5 hover:border-accent-300 hover:text-primary-700 hover:shadow-lift"
            >
              {t(m.key)}
            </Link>
          ))}
        </div>
      )}

      {user.role !== 'STUDENT' && <p className="text-xs text-foreground-faint">{t('app.p0SkeletonNote')}</p>}

      {user.mustChangePassword && <ChangePasswordCard />}
    </div>
  );
}
