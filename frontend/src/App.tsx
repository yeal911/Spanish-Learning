import { Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import AppLayout from './components/AppLayout';
import LoginPage from './pages/LoginPage';
import HomePage from './pages/HomePage';
import DailyTaskPage from './pages/DailyTaskPage';
import StudentDashboardPage from './pages/StudentDashboardPage';
import TopicProgressPage from './pages/TopicProgressPage';
import StudentLlmLogsPage from './pages/StudentLlmLogsPage';
import VocabBookPage from './pages/VocabBookPage';
import ArticlePracticePage from './pages/ArticlePracticePage';
import PracticeHistoryPage from './pages/PracticeHistoryPage';
import PracticeHistoryDetailPage from './pages/PracticeHistoryDetailPage';
import AdminLayout from './pages/admin/AdminLayout';
import AdminCurriculumPage from './pages/admin/AdminCurriculumPage';
import AdminVocabPage from './pages/admin/AdminVocabPage';
import AdminAgentSettingsPage from './pages/admin/AdminAgentSettingsPage';
import AdminLlmPage from './pages/admin/AdminLlmPage';
import AdminLlmLogsPage from './pages/admin/AdminLlmLogsPage';
import AdminStudentsPage from './pages/admin/AdminStudentsPage';
import AdminAnalyticsPage from './pages/admin/AdminAnalyticsPage';
import AdminStudentAnalyticsPage from './pages/admin/AdminStudentAnalyticsPage';
import AdminErrorTagsPage from './pages/admin/AdminErrorTagsPage';
import { Toaster } from './components/ui/sonner';

/** 路由守卫：登录态来自 AuthContext（响应式 state），路由切换由声明式 <Navigate> 完成。 */
function AppRoutes() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'SUPER_ADMIN';
  return (
    <Routes>
      {/* 登录页为全屏沉浸式布局（POLA-60-2），不套 AppLayout */}
      <Route path="/login" element={user ? <Navigate to="/" replace /> : <LoginPage />} />
      {/* 登录后的页面统一套 AppLayout（POLA-60-3），守卫逻辑不变 */}
      <Route element={user ? <AppLayout /> : <Navigate to="/login" replace />}>
        <Route path="/" element={<HomePage />} />
        <Route path="/daily" element={<DailyTaskPage />} />
        <Route path="/dashboard" element={<StudentDashboardPage />} />
        <Route path="/topics" element={<TopicProgressPage />} />
        <Route path="/llm-logs" element={<StudentLlmLogsPage />} />
        <Route path="/vocab-book" element={<VocabBookPage />} />
        <Route path="/article-practice" element={<ArticlePracticePage />} />
        <Route path="/practice-history" element={<PracticeHistoryPage />} />
        <Route path="/practice-history/:id" element={<PracticeHistoryDetailPage />} />
        <Route
          path="/admin"
          element={isAdmin ? <AdminLayout /> : <Navigate to="/" replace />}
        >
          <Route index element={<Navigate to="/admin/curriculum" replace />} />
          <Route path="curriculum" element={<AdminCurriculumPage />} />
          <Route path="vocab" element={<AdminVocabPage />} />
          <Route path="agent-settings" element={<AdminAgentSettingsPage />} />
          <Route path="llm" element={<AdminLlmPage />} />
          <Route path="llm-logs" element={<AdminLlmLogsPage />} />
          <Route path="students" element={<AdminStudentsPage />} />
          <Route path="analytics" element={<AdminAnalyticsPage />} />
          <Route path="student-analytics" element={<AdminStudentAnalyticsPage />} />
          <Route path="error-tags" element={<AdminErrorTagsPage />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppRoutes />
      {/* 全局 toast 出口（Sonner，shadcn 默认 toast 方案） */}
      <Toaster />
    </AuthProvider>
  );
}
