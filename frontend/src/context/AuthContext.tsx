import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useLocation } from 'react-router-dom';
import {
  adminLogin as adminLoginApi,
  changePassword as changePasswordApi,
  getStoredUser,
  logout as logoutApi,
  studentLogin as studentLoginApi,
  type SessionUser,
} from '../lib/auth';
import {
  SESSION_EXPIRED_EVENT,
  getStoredToken,
  handleSessionExpired,
  isTokenExpired,
} from '../lib/session';

/**
 * 登录态上下文：以 React state 为唯一事实来源（localStorage 仅作持久化）。
 * 路由守卫与页面都从这里读登录态，避免在渲染路径上直接读 localStorage
 * 导致的过期快照问题。
 */
interface AuthContextValue {
  user: SessionUser | null;
  adminLogin: (username: string, password: string) => Promise<void>;
  studentLogin: (identifier: string, password: string) => Promise<void>;
  changePassword: (oldPassword: string, newPassword: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(() => getStoredUser());
  const location = useLocation();

  // 被动兜底：API client 收到会话失效 401 后广播事件，这里置空登录态，
  // 路由守卫随即 <Navigate> 到登录页。必须先于下方主动检查注册，
  // 保证应用启动时检查发出的首次事件也能被收到。
  useEffect(() => {
    const onSessionExpired = () => setUser(null);
    window.addEventListener(SESSION_EXPIRED_EVENT, onSessionExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onSessionExpired);
  }, []);

  // 主动过期检查（POLA-117）：应用启动（首次 effect）与每次路由切换时本地解码
  // token exp，已过期立即按登出处理，不等第一次 401。
  useEffect(() => {
    const token = getStoredToken();
    if (token && isTokenExpired(token)) {
      handleSessionExpired();
    }
  }, [location.pathname]);

  const adminLogin = useCallback(async (username: string, password: string) => {
    const u = await adminLoginApi(username, password);
    setUser(u);
  }, []);

  const studentLogin = useCallback(async (identifier: string, password: string) => {
    const u = await studentLoginApi(identifier, password);
    setUser(u);
  }, []);

  const changePassword = useCallback(async (oldPassword: string, newPassword: string) => {
    await changePasswordApi(oldPassword, newPassword);
    setUser((prev) => (prev ? { ...prev, mustChangePassword: false } : prev));
  }, []);

  const logout = useCallback(() => {
    logoutApi();
    setUser(null);
  }, []);

  const value = useMemo(
    () => ({ user, adminLogin, studentLogin, changePassword, logout }),
    [user, adminLogin, studentLogin, changePassword, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
