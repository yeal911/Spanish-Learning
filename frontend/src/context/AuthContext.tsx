import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  adminLogin as adminLoginApi,
  changePassword as changePasswordApi,
  getStoredUser,
  logout as logoutApi,
  studentLogin as studentLoginApi,
  type SessionUser,
} from '../lib/auth';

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
