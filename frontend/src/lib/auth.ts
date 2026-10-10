import { apiFetch } from './api';

export type Role = 'SUPER_ADMIN' | 'STUDENT';

export interface SessionUser {
  id: number;
  role: Role;
  username?: string;
  email?: string;
  currentLevel?: string;
  locale?: string;
  timezone?: string;
  mustChangePassword?: boolean;
}

interface LoginResponse {
  token: string;
  user: SessionUser;
}

const TOKEN_KEY = 'app.token';
const USER_KEY = 'app.user';

export function getStoredUser(): SessionUser | null {
  const raw = localStorage.getItem(USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as SessionUser;
  } catch {
    return null;
  }
}

export function logout(): void {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

async function login(path: string, body: Record<string, string>): Promise<SessionUser> {
  const res = await apiFetch<LoginResponse>(path, { method: 'POST', json: body });
  localStorage.setItem(TOKEN_KEY, res.token);
  localStorage.setItem(USER_KEY, JSON.stringify(res.user));
  return res.user;
}

export function adminLogin(username: string, password: string): Promise<SessionUser> {
  return login('/auth/login', { username, password });
}

export function studentLogin(identifier: string, password: string): Promise<SessionUser> {
  return login('/auth/student-login', { identifier, password });
}

export function changePassword(oldPassword: string, newPassword: string): Promise<void> {
  return apiFetch('/auth/change-password', {
    method: 'POST',
    json: { oldPassword, newPassword },
  }).then(() => undefined);
}

export interface AdminOverview {
  students: number;
  topics: number;
  vocabEntries: number;
  errorTags: number;
}

export function fetchAdminOverview(): Promise<AdminOverview> {
  return apiFetch<AdminOverview>('/admin/overview');
}
