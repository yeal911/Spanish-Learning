/**
 * 会话过期管理（POLA-117，POLA-116 第 1 项）。
 *
 * 后端 JWT 有效期缩短为 10 分钟且无刷新机制，前端负责两类处理：
 * - 主动检查：应用启动 / 路由切换时本地解码 `exp`，已过期立即按登出处理（不等第一次 401）；
 * - 被动兜底：API client 收到 401 `AUTH_INVALID_TOKEN`（非登录凭据错误）时清除会话并回登录页。
 *
 * 本模块保持无 React 依赖：路由跳转由 AuthContext 监听事件后经路由守卫完成，
 * 过期提示由登录页消费一次性标记后以 toast 呈现。
 */

export const TOKEN_KEY = 'app.token';
export const USER_KEY = 'app.user';

/** AuthProvider 监听此事件置空登录态，路由守卫随即跳转登录页。 */
export const SESSION_EXPIRED_EVENT = 'app:session-expired';

const SESSION_EXPIRED_KEY = 'app.sessionExpired';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

/** 解码 JWT payload 中的 `exp`（秒级时间戳）；非 JWT / 缺 exp 返回 null。 */
export function getTokenExp(token: string): number | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    // base64url → base64；payload 为 ASCII JSON，atob 足够
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(atob(base64)) as { exp?: unknown };
    return typeof payload.exp === 'number' ? payload.exp : null;
  } catch {
    return null;
  }
}

export function isTokenExpired(token: string): boolean {
  const exp = getTokenExp(token);
  return exp !== null && exp * 1000 <= Date.now();
}

export function clearSession(): void {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

/** 标记"因会话失效被登出"，登录页据此提示会话过期（一次性消费）。 */
export function markSessionExpired(): void {
  sessionStorage.setItem(SESSION_EXPIRED_KEY, '1');
}

export function consumeSessionExpired(): boolean {
  if (sessionStorage.getItem(SESSION_EXPIRED_KEY) === '1') {
    sessionStorage.removeItem(SESSION_EXPIRED_KEY);
    return true;
  }
  return false;
}

/** 会话失效统一出口：清存储 → 标记过期 → 广播事件。幂等，可安全重复调用。 */
export function handleSessionExpired(): void {
  clearSession();
  markSessionExpired();
  window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
}
