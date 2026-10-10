import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import LanguageSwitcher from './components/LanguageSwitcher';
import { AuthProvider, useAuth } from './context/AuthContext';
import LoginPage from './pages/LoginPage';
import HomePage from './pages/HomePage';
import DailyTaskPage from './pages/DailyTaskPage';
import StudentDashboardPage from './pages/StudentDashboardPage';
import AdminLayout from './pages/admin/AdminLayout';
import AdminCurriculumPage from './pages/admin/AdminCurriculumPage';
import AdminVocabPage from './pages/admin/AdminVocabPage';
import AdminAgentSettingsPage from './pages/admin/AdminAgentSettingsPage';
import AdminLlmPage from './pages/admin/AdminLlmPage';
import AdminStudentsPage from './pages/admin/AdminStudentsPage';
import AdminAnalyticsPage from './pages/admin/AdminAnalyticsPage';
import AdminErrorTagsPage from './pages/admin/AdminErrorTagsPage';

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
  const isAdmin = user?.role === 'SUPER_ADMIN';
  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/" replace /> : <LoginPage />} />
      <Route path="/" element={user ? <HomePage /> : <Navigate to="/login" replace />} />
      <Route path="/daily" element={user ? <DailyTaskPage /> : <Navigate to="/login" replace />} />
      <Route path="/dashboard" element={user ? <StudentDashboardPage /> : <Navigate to="/login" replace />} />
      <Route
        path="/admin"
        element={isAdmin ? <AdminLayout /> : <Navigate to="/" replace />}
      >
        <Route index element={<Navigate to="/admin/curriculum" replace />} />
        <Route path="curriculum" element={<AdminCurriculumPage />} />
        <Route path="vocab" element={<AdminVocabPage />} />
        <Route path="agent-settings" element={<AdminAgentSettingsPage />} />
        <Route path="llm" element={<AdminLlmPage />} />
        <Route path="students" element={<AdminStudentsPage />} />
        <Route path="analytics" element={<AdminAnalyticsPage />} />
        <Route path="error-tags" element={<AdminErrorTagsPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

/** 管理端为多栏布局，内容区比学生端更宽。 */
function MainWidth() {
  const { pathname } = useLocation();
  const wide = pathname.startsWith('/admin');
  return (
    <main className={`mx-auto px-6 pb-16 ${wide ? 'max-w-6xl' : 'max-w-2xl'}`}>
      <AppRoutes />
    </main>
  );
}

/** 登录页为全屏沉浸式布局：不渲染全局 Header，也不受内容宽度容器约束。 */
function AppFrame() {
  const { pathname } = useLocation();
  if (pathname === '/login') {
    return <AppRoutes />;
  }
  return (
    <div className="min-h-screen">
      <Header />
      <MainWidth />
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppFrame />
    </AuthProvider>
  );
}
