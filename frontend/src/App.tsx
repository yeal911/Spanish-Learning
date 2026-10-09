import { Navigate, Route, Routes } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import LanguageSwitcher from './components/LanguageSwitcher';
import { AuthProvider, useAuth } from './context/AuthContext';
import LoginPage from './pages/LoginPage';
import HomePage from './pages/HomePage';
import DailyTaskPage from './pages/DailyTaskPage';

function Header() {
  const { t } = useTranslation();
  return (
    <header className="flex items-center justify-between px-6 py-4">
      <div>
        <h1 className="text-xl font-bold text-brand-600">{t('app.title')}</h1>
        <p className="text-sm text-neutral-500">{t('app.tagline')}</p>
      </div>
      <LanguageSwitcher />
    </header>
  );
}

/** 路由守卫：登录态来自 AuthContext（响应式 state），路由切换由声明式 <Navigate> 完成。 */
function AppRoutes() {
  const { user } = useAuth();
  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/" replace /> : <LoginPage />} />
      <Route path="/" element={user ? <HomePage /> : <Navigate to="/login" replace />} />
      <Route path="/daily" element={user ? <DailyTaskPage /> : <Navigate to="/login" replace />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <div className="min-h-screen">
        <Header />
        <main className="mx-auto max-w-2xl px-6 pb-16">
          <AppRoutes />
        </main>
      </div>
    </AuthProvider>
  );
}
