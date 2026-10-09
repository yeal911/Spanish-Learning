import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { fetchAdminOverview, type AdminOverview } from '../lib/auth';
import { ApiError } from '../lib/api';

const inputClass =
  'w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm outline-none transition-colors focus:border-brand-500 focus:ring-2 focus:ring-brand-100';

function ChangePasswordCard() {
  const { t } = useTranslation();
  const { changePassword } = useAuth();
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
    <div className="mt-6 rounded-2xl border border-amber-200 bg-amber-50 p-6">
      <h3 className="font-semibold text-amber-800">{t('changePassword.title')}</h3>
      <p className="mt-1 text-sm text-amber-700">{t('changePassword.requiredNotice')}</p>
      <form className="mt-4 space-y-3" onSubmit={handleSubmit}>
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
          <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">
            {t(`error.${errorKey}`, { defaultValue: t('error.UNKNOWN') })}
          </p>
        )}
        <button
          type="submit"
          disabled={busy}
          className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-amber-700 disabled:opacity-50"
        >
          {busy ? t('common.loading') : t('changePassword.submit')}
        </button>
      </form>
    </div>
  );
}

export default function HomePage() {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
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
    <div className="mt-12">
      <div className="rounded-2xl bg-white p-8 shadow-sm">
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-2xl font-bold text-neutral-800">
              {t('home.welcome', { name: displayName })}
            </h2>
            <p className="mt-2 text-sm text-neutral-500">
              {t(roleKey)}
              {user.currentLevel && ` · ${t('home.level', { level: user.currentLevel })}`}
            </p>
            <p className="mt-1 text-xs text-neutral-400">{t('home.tokenCheck')}</p>
          </div>
          <button
            type="button"
            onClick={logout}
            className="rounded-lg border border-neutral-200 px-4 py-2 text-sm text-neutral-600 transition-colors hover:bg-neutral-50"
          >
            {t('common.logout')}
          </button>
        </div>

        {overview && (
          <p className="mt-4 rounded-lg bg-brand-50 px-4 py-3 text-sm text-brand-700">
            {t('home.adminOverview', {
              students: overview.students,
              topics: overview.topics,
              vocabEntries: overview.vocabEntries,
              errorTags: overview.errorTags,
            })}
          </p>
        )}

        {user.role === 'STUDENT' && (
          <div className="mt-6 flex flex-wrap gap-3">
            <Link
              to="/daily"
              className="rounded-lg bg-brand-600 px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-brand-700"
            >
              {t('student.home.startDaily')}
            </Link>
            <Link
              to="/dashboard"
              className="rounded-lg border border-brand-200 px-6 py-3 text-sm font-semibold text-brand-700 transition-colors hover:bg-brand-50"
            >
              {t('student.home.openDashboard')}
            </Link>
          </div>
        )}

        {user.role === 'SUPER_ADMIN' && (
          <div className="mt-6 flex flex-wrap gap-3">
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
                className="rounded-lg border border-neutral-200 px-4 py-2.5 text-sm text-neutral-600 transition-colors hover:border-brand-400 hover:text-brand-700"
              >
                {t(m.key)}
              </Link>
            ))}
          </div>
        )}

        {user.role !== 'STUDENT' && <p className="mt-4 text-xs text-neutral-400">{t('app.p0SkeletonNote')}</p>}
      </div>

      {user.mustChangePassword && <ChangePasswordCard />}
    </div>
  );
}
