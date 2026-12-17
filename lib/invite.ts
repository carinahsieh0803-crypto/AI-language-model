// 邀請碼放在網址的 # 後面：被導向登入頁時瀏覽器會保留，再暫存到 localStorage。
const STORAGE_KEY = "pending-group-invite";

export function buildInviteLink(origin: string, code: string) {
  const cleanOrigin = origin.replace(/\/+$/, "");
  return `${cleanOrigin}/#invite=${encodeURIComponent(code)}`;
}

export function rememberInviteFromUrl() {
  if (typeof window === "undefined") return;
  try {
    const match = window.location.hash.match(/(?:^#|&)invite=([A-Za-z0-9_-]+)/);
    if (match) {
      window.localStorage.setItem(STORAGE_KEY, match[1]);
    }
  } catch {
    // 忽略隱私模式或沙箱禁用 localStorage 的情況
  }
}

export function getPendingInvite() {
  if (typeof window === "undefined") return null;
  rememberInviteFromUrl();
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function clearPendingInvite() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // 忽略 storage 存取錯誤
  }
  try {
    if (/(?:^#|&)invite=/.test(window.location.hash)) {
      const cleanedHash = window.location.hash
        .replace(/^#/, "")
        .split("&")
        .filter((part) => !part.startsWith("invite="))
        .join("&");
      const nextUrl = window.location.pathname
        + window.location.search
        + (cleanedHash ? `#${cleanedHash}` : "");
      window.history.replaceState(null, "", nextUrl);
    }
  } catch {
    // 忽略 history.replaceState 失敗
  }
}
