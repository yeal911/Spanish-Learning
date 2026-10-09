import { NavLink, Outlet } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

/**
 * 管理端布局（§8）：左侧五模块导航 + 右侧内容区。
 * 路由守卫在 App.tsx（仅 SUPER_ADMIN 可进入 /admin/*）。
 */

const MODULES = [
  { path: '/admin/curriculum', key: 'admin.nav.curriculum' },
  { path: '/admin/vocab', key: 'admin.nav.vocab' },
  { path: '/admin/agent-settings', key: 'admin.nav.agentSettings' },
  { path: '/admin/llm', key: 'admin.nav.llm' },
  { path: '/admin/students', key: 'admin.nav.students' },
  { path: '/admin/analytics', key: 'admin.nav.analytics' },
  { path: '/admin/error-tags', key: 'admin.nav.errorTags' },
] as const;

export default function AdminLayout() {
  const { t } = useTranslation();
  return (
    <div className="mt-6 flex gap-6">
      <nav className="w-44 shrink-0">
        <p className="px-3 pb-2 text-xs font-semibold uppercase tracking-wide text-neutral-400">
          {t('admin.nav.title')}
        </p>
        <ul className="space-y-1">
          {MODULES.map((m) => (
            <li key={m.path}>
              <NavLink
                to={m.path}
                className={({ isActive }) =>
                  `block rounded-lg px-3 py-2 text-sm transition-colors ${
                    isActive ? 'bg-brand-600 text-white' : 'text-neutral-600 hover:bg-neutral-100'
                  }`
                }
              >
                {t(m.key)}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <div className="min-w-0 flex-1 space-y-6">
        <Outlet />
      </div>
    </div>
  );
}
