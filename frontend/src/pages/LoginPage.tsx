import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { ApiError } from '../lib/api';

type Tab = 'admin' | 'student';

const inputClass =
  'w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm outline-none transition-colors focus:border-brand-500 focus:ring-2 focus:ring-brand-100';

export default function LoginPage() {
  const { t } = useTranslation();
  const { adminLogin, studentLogin } = useAuth();
  const [tab, setTab] = useState<Tab>('admin');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorKey(null);
    setBusy(true);
    try {
      // 登录成功后由 AuthContext 更新状态，路由守卫自动跳转首页
      if (tab === 'admin') {
        await adminLogin(username, password);
      } else {
        await studentLogin(email, password);
      }
    } catch (err) {
      setErrorKey(err instanceof ApiError ? err.code : 'UNKNOWN');
      setBusy(false);
    }
  }

  return (
    <div className="mt-12 rounded-2xl bg-white p-8 shadow-sm">
      <h2 className="text-2xl font-bold text-neutral-800">{t('login.title')}</h2>
      <p className="mt-1 text-sm text-neutral-500">{t('login.subtitle')}</p>

      <div className="mt-6 flex rounded-lg bg-brand-50 p-1">
        {(['admin', 'student'] as Tab[]).map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              setTab(key);
              setErrorKey(null);
            }}
            className={`flex-1 rounded-md px-4 py-2 text-sm font-medium transition-colors ${
              tab === key ? 'bg-white text-brand-600 shadow-sm' : 'text-neutral-500'
            }`}
          >
            {t(key === 'admin' ? 'login.tabAdmin' : 'login.tabStudent')}
          </button>
        ))}
      </div>

      <form className="mt-6 space-y-4" onSubmit={handleSubmit}>
        {tab === 'admin' ? (
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-neutral-700">
              {t('login.username')}
            </span>
            <input
              className={inputClass}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder={t('login.usernamePlaceholder')}
              autoComplete="username"
              required
            />
          </label>
        ) : (
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-neutral-700">
              {t('login.email')}
            </span>
            <input
              className={inputClass}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t('login.emailPlaceholder')}
              autoComplete="email"
              required
            />
          </label>
        )}

        <label className="block">
          <span className="mb-1 block text-sm font-medium text-neutral-700">
            {t('login.password')}
          </span>
          <input
            className={inputClass}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={t('login.passwordPlaceholder')}
            autoComplete="current-password"
            required
          />
        </label>

        {errorKey && (
          <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">
            {t(`error.${errorKey}`, { defaultValue: t('error.UNKNOWN') })}
          </p>
        )}

        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-lg bg-brand-500 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-brand-600 disabled:opacity-50"
        >
          {busy ? t('common.loading') : t('login.submit')}
        </button>
      </form>
    </div>
  );
}
