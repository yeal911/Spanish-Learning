import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import LanguageSwitcher from './LanguageSwitcher';
import ThemeSwitcher from './ThemeSwitcher';
import { useAuth } from '../context/AuthContext';

/**
 * 应用外壳（POLA-60-3）：登录后所有页面共用「左侧固定侧栏 + 右侧内容区」。
 * 侧栏全高、不随内容滚动，页面级滚动条只出现在右侧内容区。
 * 窄屏（<md）侧栏收起为抽屉：hamburger 展开遮罩 + 侧栏，点击遮罩或导航后关闭。
 */

interface NavItem {
  path: string;
  key: string;
  /** 首页需要精确匹配，避免在 /daily 等页面仍保持激活。 */
  end: boolean;
}

const STUDENT_NAV: NavItem[] = [
  { path: '/', key: 'nav.home', end: true },
  { path: '/daily', key: 'nav.dailyTask', end: false },
  { path: '/article-practice', key: 'nav.articlePractice', end: false },
  { path: '/practice-history', key: 'nav.practiceHistory', end: false },
  { path: '/dashboard', key: 'nav.dashboard', end: false },
  { path: '/topics', key: 'nav.topics', end: false },
  { path: '/vocab-book', key: 'nav.vocabBook', end: false },
  { path: '/llm-logs', key: 'nav.llmLogs', end: false },
];

const ADMIN_NAV: NavItem[] = [
  { path: '/', key: 'nav.home', end: true },
  { path: '/admin/curriculum', key: 'admin.nav.curriculum', end: false },
  { path: '/admin/vocab', key: 'admin.nav.vocab', end: false },
  { path: '/admin/agent-settings', key: 'admin.nav.agentSettings', end: false },
  { path: '/admin/llm', key: 'admin.nav.llm', end: false },
  { path: '/admin/llm-logs', key: 'admin.nav.llmLogs', end: false },
  { path: '/admin/students', key: 'admin.nav.students', end: false },
  { path: '/admin/analytics', key: 'admin.nav.analytics', end: false },
  { path: '/admin/student-analytics', key: 'admin.nav.studentAnalytics', end: false },
  { path: '/admin/error-tags', key: 'admin.nav.errorTags', end: false },
];

function SidebarContent({ onNavigate }: { onNavigate: () => void }) {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const isAdmin = user?.role === 'SUPER_ADMIN';
  const items = isAdmin ? ADMIN_NAV : STUDENT_NAV;
  const roleKey = isAdmin ? 'home.roleAdmin' : 'home.roleStudent';
  const displayName = user?.email ?? user?.username ?? `#${user?.id ?? ''}`;

  return (
    <div className="flex h-full flex-col">
      {/* 品牌区 + 当前登录身份（POLA-84-5：身份显示从底部移到左上角） */}
      <div className="px-5 pb-4 pt-6">
        <h1 className="text-lg font-bold text-primary">{t('app.title')}</h1>
        <p className="mt-0.5 text-xs text-muted-foreground">{t('app.tagline')}</p>
        <div className="mt-2 min-w-0">
          <p className="truncate text-sm font-medium text-foreground-secondary" title={displayName}>
            {displayName}
          </p>
          <span className="mt-1 inline-block rounded-full bg-highlight-soft px-2 py-0.5 text-xs text-highlight">
            {t(roleKey)}
          </span>
        </div>
      </div>

      {/* 角色感知导航 */}
      <nav className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
        <ul className="space-y-1">
          {items.map((item) => (
            <li key={item.path}>
              <NavLink
                to={item.path}
                end={item.end}
                onClick={onNavigate}
                className={({ isActive }) =>
                  `block rounded-lg px-3 py-2 text-sm transition-colors duration-150 ${
                    isActive
                      ? 'bg-primary font-medium text-primary-foreground'
                      : 'text-foreground-tertiary hover:bg-accent hover:text-primary-700'
                  }`
                }
              >
                {t(item.key)}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>

      {/* 底部：语言 / 主题切换 / 退出（身份显示已上移至左上角品牌区） */}
      <div className="space-y-3 border-t border-border-soft px-5 py-4">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <LanguageSwitcher compact />
          </div>
          <ThemeSwitcher />
        </div>
        <button
          type="button"
          onClick={logout}
          className="w-full rounded-lg border border-border px-3 py-2 text-sm text-foreground-tertiary transition-colors duration-150 hover:bg-muted"
        >
          {t('common.logout')}
        </button>
      </div>
    </div>
  );
}

export default function AppLayout() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const [drawerOpen, setDrawerOpen] = useState(false);
  // 管理端与学习地图为多栏布局，内容区比其余学生端页面更宽（原 MainWidth 逻辑）。
  const wide = pathname.startsWith('/admin') || pathname.startsWith('/topics');

  // 路由切换后收起移动端抽屉
  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  return (
    <div className="flex h-screen overflow-hidden">
      {/* 移动端遮罩：点击关闭抽屉 */}
      {drawerOpen && (
        <div
          className="fixed inset-0 z-30 bg-overlay/30 md:hidden"
          onClick={() => setDrawerOpen(false)}
        />
      )}

      {/* 侧栏：md 及以上固定常驻；窄屏为抽屉 */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-60 shrink-0 border-r border-border-soft bg-card shadow-soft transition-transform duration-150 ease-out-fast md:static md:translate-x-0 ${
          drawerOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <SidebarContent onNavigate={() => setDrawerOpen(false)} />
      </aside>

      {/* 内容区：唯一滚动容器 */}
      <main className="min-w-0 flex-1 overflow-y-auto">
        {/* 窄屏顶栏：hamburger 展开侧栏抽屉 */}
        <div className="sticky top-0 z-20 flex items-center gap-3 border-b border-border-soft bg-card/80 px-4 py-3 backdrop-blur md:hidden">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label={t('nav.openMenu')}
            className="rounded-lg border border-border p-2 text-foreground-tertiary transition-colors duration-150 hover:bg-muted"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              fill="none"
              viewBox="0 0 24 24"
              strokeWidth={2}
              stroke="currentColor"
              className="h-4 w-4"
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h16.5" />
            </svg>
          </button>
          <span className="text-sm font-semibold text-primary">{t('app.title')}</span>
        </div>

        <div className={`mx-auto px-6 pb-16 ${wide ? 'max-w-6xl' : 'max-w-2xl'}`}>
          <Outlet />
        </div>
      </main>
    </div>
  );
}
