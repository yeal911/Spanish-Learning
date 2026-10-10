import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import LanguageSwitcher from '../components/LanguageSwitcher';
import { useAuth } from '../context/AuthContext';
import { ApiError } from '../lib/api';

type Tab = 'admin' | 'student';

const inputClass =
  'w-full rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm outline-none transition-colors duration-200 ease-out-fast focus:border-brand-500 focus:ring-2 focus:ring-brand-100';

export default function LoginPage() {
  const { t } = useTranslation();
  const { adminLogin, studentLogin } = useAuth();
  const [tab, setTab] = useState<Tab>('admin');
  const [username, setUsername] = useState('');
  const [identifier, setIdentifier] = useState('');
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
        await studentLogin(identifier, password);
      }
    } catch (err) {
      setErrorKey(err instanceof ApiError ? err.code : 'UNKNOWN');
      setBusy(false);
    }
  }

  return (
    <div className="aurora-bg relative flex min-h-screen items-center justify-center overflow-hidden px-4 py-10">
      {/* 漂移光斑：纯装饰，不参与交互与可读性 */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <div className="absolute -left-24 -top-24 h-80 w-80 rounded-full bg-brand-200/60 blur-3xl animate-float-slow" />
        <div className="absolute -right-28 top-1/4 h-96 w-96 rounded-full bg-accent-100/70 blur-3xl animate-float-slow [animation-delay:-7s]" />
        <div className="absolute -bottom-28 left-1/4 h-80 w-80 rounded-full bg-brand-300/50 blur-3xl animate-float-slow [animation-delay:-14s]" />
      </div>

      {/* 沉浸式布局下全局 Header 不渲染，语言切换移入本页右上角 */}
      <div className="absolute right-6 top-6 z-20">
        <LanguageSwitcher />
      </div>

      <div className="relative z-10 w-full max-w-md animate-fade-in-up">
        <div className="rounded-2xl border border-white/60 bg-white/85 p-8 shadow-soft backdrop-blur-xl sm:p-10">
          {/* 品牌区 */}
          <div className="text-center">
            <h1 className="text-3xl font-bold tracking-tight text-brand-600">{t('app.title')}</h1>
            <p className="mt-2 text-sm text-neutral-500">{t('app.tagline')}</p>
          </div>

          <div className="mt-8 text-center">
            <h2 className="text-lg font-semibold text-neutral-800">{t('login.title')}</h2>
            <p className="mt-1 text-sm text-neutral-500">{t('login.subtitle')}</p>
          </div>

          {/* 管理员/学生切换：滑动式 segmented control */}
          <div className="relative mt-6 flex rounded-xl bg-brand-50 p-1" role="tablist">
            <span
              aria-hidden="true"
              className="absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-lg bg-white shadow-soft transition-transform duration-200 ease-out-fast"
              style={{ transform: tab === 'student' ? 'translateX(100%)' : 'translateX(0)' }}
            />
            {(['admin', 'student'] as Tab[]).map((key) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                onClick={() => {
                  setTab(key);
                  setErrorKey(null);
                }}
                className={`relative z-10 flex-1 rounded-lg px-4 py-2 text-sm font-medium transition-colors duration-200 ${
                  tab === key ? 'text-brand-600' : 'text-neutral-500 hover:text-neutral-700'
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
                  {t('login.identifier')}
                </span>
                <input
                  className={inputClass}
                  type="text"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder={t('login.identifierPlaceholder')}
                  autoComplete="username"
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
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg bg-red-50 px-3 py-2.5 text-sm text-red-600 animate-scale-in"
              >
                <svg
                  className="mt-0.5 h-4 w-4 shrink-0"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path
                    fillRule="evenodd"
                    d="M10 18a8 8 0 100-16 8 8 0 000 16zm-1-5a1 1 0 112 0 1 1 0 01-2 0zm1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z"
                    clipRule="evenodd"
                  />
                </svg>
                <span>{t(`error.${errorKey}`, { defaultValue: t('error.UNKNOWN') })}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-gradient-to-r from-brand-500 to-brand-600 px-4 py-2.5 text-sm font-semibold text-white shadow-soft transition-all duration-200 ease-out-fast hover:-translate-y-0.5 hover:shadow-glow active:translate-y-0 disabled:translate-y-0 disabled:cursor-not-allowed disabled:opacity-60 disabled:shadow-none"
            >
              {busy ? t('common.loading') : t('login.submit')}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
