// 로그인 후 이동 경로 검증 — 같은 출처의 경로만 허용(오픈 리다이렉트 차단)
export function safeFrom(from: string | null | undefined, origin: string): string {
  if (!from) return '/';
  try {
    const u = new URL(from, origin);
    if (u.origin !== origin) return '/';
    return u.pathname + u.search;
  } catch (err) {
    console.warn('[safeFrom] 잘못된 from 값 — 기본 경로로 이동:', err);
    return '/';
  }
}
