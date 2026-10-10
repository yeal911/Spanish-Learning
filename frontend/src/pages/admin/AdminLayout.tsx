import { Outlet } from 'react-router-dom';

/**
 * 管理端内容容器：模块导航已上移至 AppLayout 侧栏（POLA-60-3），
 * 这里只负责页面间距。路由守卫在 App.tsx（仅 SUPER_ADMIN 可进入 /admin/*）。
 */
export default function AdminLayout() {
  return (
    <div className="mt-4 space-y-4">
      <Outlet />
    </div>
  );
}
