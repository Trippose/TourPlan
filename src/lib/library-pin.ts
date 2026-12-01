// 보관함 PIN 서버 검증 — 서버 전용(node:crypto). 마스터 PIN은 클라이언트 번들에 절대 포함하지 않는다.
import { createHash, timingSafeEqual } from 'node:crypto';

// 목록 응답에서 실제 해시 대신 내려보내는 표식 — 클라이언트는 "보호됨" 여부만 알면 된다(오프라인 대입 차단).
export const PIN_PROTECTED_MARK = 'protected';

// 운영자 마스터 PIN — LIBRARY_MASTER_PIN 환경변수 우선. 미설정 시 기존 운영값을 서버에서만 유지(하위호환).
// TODO(운영): Vercel 환경변수 LIBRARY_MASTER_PIN 설정 후 아래 기본값 제거.
export function masterPin(): string {
  return process.env.LIBRARY_MASTER_PIN || '5978';
}

export function pinHashOf(id: string, pin: string): string {
  return createHash('sha256').update(`${id}:${pin}`).digest('hex');
}

function safeEq(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

// PIN 시도 제한 — unlock·DELETE 가 같은 버킷을 공유(IP당 분당 10회). 4자리 PIN·마스터 PIN 무차별 대입 차단.
// 서버리스 인스턴스별 메모리라 완전한 전역 제한은 아니다(로그인 rate limit 과 같은 한계).
const PIN_WINDOW_MS = 60_000;
const PIN_MAX_TRIES = 10;
const pinBuckets = new Map<string, number[]>();
export function pinRateOk(ip: string, now = Date.now()): boolean {
  const b = (pinBuckets.get(ip) ?? []).filter((t) => t > now - PIN_WINDOW_MS);
  if (b.length >= PIN_MAX_TRIES) {
    pinBuckets.set(ip, b);
    return false;
  }
  b.push(now);
  pinBuckets.set(ip, b);
  if (pinBuckets.size > 1000) {
    const k = pinBuckets.keys().next().value;
    if (k) pinBuckets.delete(k);
  }
  return true;
}
export function clientIp(h: Headers): string {
  return h.get('x-forwarded-for')?.split(',')[0].trim() || h.get('x-real-ip') || 'unknown';
}

// storedHash 가 없으면(보호 안 된 항목) 통과. 마스터 PIN 또는 항목 PIN 해시 일치 시 통과.
export function checkLibraryPin(id: string, pin: string, storedHash: string | null | undefined, master = masterPin()): boolean {
  if (!storedHash) return true;
  if (typeof pin !== 'string' || !/^\d{4}$/.test(pin)) return false;
  if (master && safeEq(pin, master)) return true;
  return safeEq(pinHashOf(id, pin), storedHash);
}
