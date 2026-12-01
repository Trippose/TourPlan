// 패키지 상태 localStorage 영속화 — 새로고침·세션 종료 시 사용자 입력 보존
// - 스키마 버전 관리 (마이그레이션 안전)
// - SSR 안전 (typeof window 가드)
// - JSON 파싱 오류 fail-closed (손상 데이터 시 null 반환)

export const STORAGE_KEY = "tour-pricing-pwa:state";
export const STORAGE_VERSION = 1;
// 슬롯별 키 — 견적 3개 슬롯 (0/1/2)
export const slotKey = (slot: number) => `${STORAGE_KEY}:slot-${slot}`;

export interface PersistedState<T = unknown> {
  version: number;
  savedAt: string; // ISO timestamp
  data: T;
}

export function loadState<T = unknown>(slot?: number): T | null {
  if (typeof window === "undefined") return null;
  try {
    const key = slot === undefined ? STORAGE_KEY : slotKey(slot);
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedState<T>;
    if (parsed.version !== STORAGE_VERSION) {
      // 스키마 마이그레이션 — 현재는 v1 한정. 향후 변환 함수 추가.
      console.warn(`[storage] version mismatch — expected ${STORAGE_VERSION}, got ${parsed.version}. Skipping load.`);
      return null;
    }
    return parsed.data ?? null;
  } catch (e) {
    console.warn("[storage] load failed:", e);
    return null;
  }
}

export function saveState<T>(data: T, slot?: number): boolean {
  if (typeof window === "undefined") return false;
  try {
    const key = slot === undefined ? STORAGE_KEY : slotKey(slot);
    const payload: PersistedState<T> = {
      version: STORAGE_VERSION,
      savedAt: new Date().toISOString(),
      data,
    };
    window.localStorage.setItem(key, JSON.stringify(payload));
    return true;
  } catch (e) {
    // 용량 초과 등
    console.warn("[storage] save failed:", e);
    return false;
  }
}

export function clearState(slot?: number): void {
  if (typeof window === "undefined") return;
  try {
    const key = slot === undefined ? STORAGE_KEY : slotKey(slot);
    window.localStorage.removeItem(key);
  } catch (e) {
    console.warn("[storage] clear failed:", e);
  }
}

// 디바운스 — 빈번한 입력에서 매번 저장하지 않게
export function debounce<F extends (...args: never[]) => unknown>(fn: F, wait: number): (...args: Parameters<F>) => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return (...args: Parameters<F>) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      fn(...args);
      timer = null;
    }, wait);
  };
}

// ──────────────── 명명 견적 보관함(Library) ────────────────
// 이름 붙여 다수 견적을 저장하고 목록에서 불러오기·삭제. (구 슬롯 3개를 대체)
export const LIBRARY_KEY = "tour-pricing-pwa:library";

// 브라우저 세션 마커(sessionStorage 키). 로그인 성공 시 설정되고, 탭/창을 닫으면 자동 삭제된다.
// 인증 페이지 로드 시 이 마커가 없으면 "창 닫고 다시 열기/새 탭"(새 브라우저 세션)으로 보고
// 로그아웃시킨다. 같은 탭 새로고침은 sessionStorage가 유지되므로 로그인을 유지한다.
export const SESSION_FLAG = "tour-pricing-pwa:session-active";
export const LIBRARY_MAX = 50; // 보관 상한 (localStorage 용량 보호)

export interface LibrarySummary {
  packageName: string;
  partyTotal: number;
  stops: number;
  salePrice: number;
}

export interface LibraryItem {
  id: string;
  name: string;
  author?: string; // 작성자명 (선택 — 누가 만든 상품인지 표시. 없으면 미표시, 하위호환)
  savedAt: string; // ISO timestamp
  summary: LibrarySummary;
  data: unknown; // 견적 payload 전체
  // 4자리 PIN의 SHA-256(`id:pin`) 해시. 있으면 삭제 시 PIN 일치를 요구한다(평문 미저장).
  // id를 salt로 써 항목별로 다른 해시가 되게 한다. 없으면 PIN 미설정(하위호환).
  pinHash?: string;
}

// 4자리 PIN 등 짧은 문자열의 SHA-256 hex (Web Crypto). 평문 PIN을 저장하지 않기 위함.
export async function sha256Hex(text: string): Promise<string> {
  const enc = new TextEncoder();
  const buf = await crypto.subtle.digest("SHA-256", enc.encode(text));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// 보관함 항목의 PIN 검증 — 서버(/api/library/unlock)가 판정한다(마스터 PIN은 서버에만 존재).
//  - pinHash 없는 항목(하위호환): 항상 통과
//  - 서버 항목: 서버 DB 해시로 검증 + 일치 시 본문(data) 수신(목록에는 보호 항목 본문이 없다)
//  - 로컬 항목: 서버가 로컬 해시로 판정. 네트워크 실패 시에만 로컬 해시 비교로 폴백(마스터 PIN 불가)
export async function verifyLibraryPin(
  item: LibraryItem,
  pin: string,
): Promise<{ ok: boolean; data?: unknown; mode: 'none' | 'server' | 'local' | 'offline'; reason?: 'pin-mismatch' | 'rate-limited' | 'unauthorized' | 'server-error' }> {
  if (!item.pinHash) return { ok: true, data: item.data, mode: 'none' };
  const localHash = item.pinHash !== 'protected' ? item.pinHash : undefined;
  try {
    const r = await fetch('/api/library/unlock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: item.id, pin, pinHash: localHash }),
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j?.ok) return { ok: true, data: j.mode === 'server' ? j.data : item.data, mode: j.mode === 'server' ? 'server' : 'local' };
    const reason = r.status === 429 ? 'rate-limited' : r.status === 401 ? 'unauthorized' : r.status === 403 ? 'pin-mismatch' : 'server-error';
    return { ok: false, mode: j?.mode === 'server' ? 'server' : 'local', reason };
  } catch (e) {
    console.warn('[storage] PIN 서버 확인 실패 — 로컬 해시로 판정:', e);
    if (!localHash) return { ok: false, mode: 'offline' };
    return { ok: (await sha256Hex(`${item.id}:${pin}`)) === localHash, data: item.data, mode: 'offline' };
  }
}

// 저장된 data(payload)에서 목록 표시용 요약 추출 — page.tsx의 partyTotal 계산과 동일 규칙.
function summaryFromData(data: unknown): LibrarySummary {
  const d = (data ?? {}) as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const partyTiered = !!d.partyTiered;
  const partyTotal = partyTiered
    ? num(d.adult) + num(d.youth) + num(d.child) + num(d.infant)
    : num(d.totalPax);
  return {
    packageName: typeof d.packageName === "string" ? d.packageName : "",
    partyTotal,
    stops: Array.isArray(d.stops) ? d.stops.length : 0,
    salePrice: num(d.salePrice),
  };
}

export function loadLibrary(): LibraryItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(LIBRARY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as PersistedState<LibraryItem[]>;
    if (parsed.version !== STORAGE_VERSION) return [];
    return Array.isArray(parsed.data) ? parsed.data : [];
  } catch (e) {
    console.warn("[storage] library load failed:", e);
    return [];
  }
}

function writeLibrary(items: LibraryItem[]): boolean {
  try {
    const payload: PersistedState<LibraryItem[]> = {
      version: STORAGE_VERSION,
      savedAt: new Date().toISOString(),
      data: items,
    };
    window.localStorage.setItem(LIBRARY_KEY, JSON.stringify(payload));
    return true;
  } catch (e) {
    console.warn("[storage] library write failed:", e);
    return false;
  }
}

// 신규 id 생성 — crypto.randomUUID 우선, 폴백은 시각+난수.
function newId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch {
    /* 폴백 */
  }
  return `q-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
}

// 현재 견적을 이름 붙여 저장. 신규면 맨 앞에 추가. 상한 초과 시 null.
// pin(4자리)이 있으면 SHA-256(id:pin)으로 해시해 저장 — 이후 삭제 시 PIN 일치를 요구한다.
export async function saveToLibrary(
  name: string,
  data: unknown,
  pin?: string,
  id?: string,
  author?: string,
): Promise<LibraryItem | null> {
  if (typeof window === "undefined") return null;
  const items = loadLibrary();
  const itemId = id ?? newId();
  const pinHash = pin ? await sha256Hex(`${itemId}:${pin}`) : undefined;
  const item: LibraryItem = {
    id: itemId,
    name: name.trim() || "이름 없는 상품",
    author: author?.trim() || undefined,
    savedAt: new Date().toISOString(),
    summary: summaryFromData(data),
    data,
    pinHash,
  };
  const idx = items.findIndex((i) => i.id === item.id);
  if (idx >= 0) {
    items[idx] = item;
  } else {
    if (items.length >= LIBRARY_MAX) return null;
    items.unshift(item);
  }
  return writeLibrary(items) ? item : null;
}

export function deleteFromLibrary(id: string): void {
  if (typeof window === "undefined") return;
  writeLibrary(loadLibrary().filter((i) => i.id !== id));
}

// 구 슬롯(slot-0/1/2)에 남은 데이터를 보관함으로 1회 이전 후 슬롯 키 삭제. 이전 건수 반환.
// writeLibrary 성공 이후에만 슬롯 삭제 — 용량 초과 시 데이터 손실 방지.
export function migrateSlotsToLibrary(): number {
  if (typeof window === "undefined") return 0;
  const items = loadLibrary();
  const slotsToClear: number[] = [];
  let migrated = 0;
  for (let slot = 0; slot < 3; slot++) {
    if (items.length >= LIBRARY_MAX) break;
    const data = loadState(slot);
    if (!data) continue;
    const summary = summaryFromData(data);
    const name = summary.packageName.trim() || `슬롯 ${slot + 1} (이전)`;
    items.unshift({ id: newId(), name, savedAt: new Date().toISOString(), summary, data });
    slotsToClear.push(slot);
    migrated++;
  }
  if (migrated > 0 && writeLibrary(items)) {
    for (const slot of slotsToClear) clearState(slot);
  }
  return migrated;
}

// ──────────────── 서버 우선 + localStorage 폴백 (공유 보관함) ────────────────
// DB(Neon)가 설정돼 있으면 /api/library로 서버 저장(모든 기기·사용자 공유), 아니면 localStorage.
// no-silent-fallback: 반환 mode('server'|'local')로 어느 경로인지 호출부에 노출한다.
export type LibraryMode = 'server' | 'local';

// 마이그레이션 — 서버에 없는 localStorage 항목을 1회 업로드(UPSERT라 중복 안전).
// 기존 기기에 쌓인 보관함을 서버 공유로 끌어올린다. 업로드 실패는 무시(다음 기회 재시도).
async function migrateLocalToServer(serverItems: LibraryItem[]): Promise<LibraryItem[]> {
  const local = loadLibrary();
  const serverIds = new Set(serverItems.map((i) => i.id));
  const toUpload = local.filter((i) => !serverIds.has(i.id));
  if (toUpload.length === 0) return serverItems;
  let latest = serverItems;
  for (const item of toUpload) {
    try {
      const r = await fetch('/api/library', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ item }),
      });
      if (r.ok) {
        const j = await r.json();
        if (j?.ok && Array.isArray(j.items)) latest = j.items as LibraryItem[];
      }
    } catch (e) {
      console.warn('[storage] 마이그레이션 업로드 실패(다음 기회 재시도):', e);
    }
  }
  return latest;
}

// 목록 로드 — 서버 우선(+localStorage 미업로드 항목 마이그레이션), 실패/미설정 시 localStorage.
export async function loadLibrarySmart(): Promise<{ items: LibraryItem[]; mode: LibraryMode }> {
  if (typeof window === 'undefined') return { items: [], mode: 'local' };
  try {
    const r = await fetch('/api/library', { cache: 'no-store' });
    if (r.ok) {
      const j = await r.json();
      if (j?.ok && j.mode === 'server' && Array.isArray(j.items)) {
        const merged = await migrateLocalToServer(j.items as LibraryItem[]);
        return { items: merged, mode: 'server' };
      }
    }
  } catch (e) {
    console.warn('[storage] remote load 실패 — localStorage 폴백:', e);
  }
  return { items: loadLibrary(), mode: 'local' };
}

// 저장 — localStorage에 저장(백업) 후 서버 UPSERT 시도. 서버 성공 시 server 목록 반환.
export async function saveToLibrarySmart(
  name: string,
  data: unknown,
  pin?: string,
  author?: string,
): Promise<{ item: LibraryItem | null; items: LibraryItem[]; mode: LibraryMode }> {
  const item = await saveToLibrary(name, data, pin, undefined, author);
  if (!item) return { item: null, items: loadLibrary(), mode: 'local' };
  if (typeof window !== 'undefined') {
    try {
      const r = await fetch('/api/library', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ item }),
      });
      if (r.ok) {
        const j = await r.json();
        if (j?.ok && j.mode === 'server' && Array.isArray(j.items)) {
          return { item, items: j.items as LibraryItem[], mode: 'server' };
        }
      }
    } catch (e) {
      console.warn('[storage] remote save 실패 — localStorage 폴백:', e);
    }
  }
  return { item, items: loadLibrary(), mode: 'local' };
}

// 삭제 — 서버 삭제(PIN 서버 검증) 후 localStorage 삭제. 서버 거부·실패는 error로 호출부에 노출한다.
export async function deleteFromLibrarySmart(
  id: string,
  pin = '',
): Promise<{ items: LibraryItem[]; mode: LibraryMode; error?: string }> {
  if (typeof window !== 'undefined') {
    try {
      const r = await fetch(`/api/library?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { 'x-library-pin': pin },
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j?.ok && j.mode === 'server' && Array.isArray(j.items)) {
        deleteFromLibrary(id);
        return { items: j.items as LibraryItem[], mode: 'server' };
      }
      // DB 미설정(mode:'localStorage') 이외의 응답은 서버 거부·오류 — 로컬만 지우면 다음 열기 때
      // 되살아나므로 지우지 않고 호출부에 알린다.
      // reason 까지 확인 — DB 일시 오류(db-error)도 mode:'localStorage'로 오므로 미설정과 구분한다(적대 검증 M5)
      if (!(r.ok && j?.mode === 'localStorage' && j?.reason === 'db-not-configured')) {
        const error = r.status === 403 ? 'pin-mismatch' : r.status === 429 ? 'rate-limited' : r.status === 401 ? 'unauthorized' : 'server-error';
        return { items: loadLibrary(), mode: 'server', error };
      }
    } catch (e) {
      console.warn('[storage] remote delete 실패 — 이 기기에서만 삭제:', e);
      deleteFromLibrary(id);
      return { items: loadLibrary(), mode: 'local', error: 'network' };
    }
  }
  deleteFromLibrary(id);
  return { items: loadLibrary(), mode: 'local' };
}
