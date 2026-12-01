// 보관함 서버 API — 공용 보관함(모든 로그인 운영자 공유)을 Neon Postgres에 저장.
// GET 목록 / POST 저장(UPSERT) / DELETE 삭제. 인증(AUTH 쿠키) 필수.
//
// 폴백 계약(no-silent-fallback): DB 미설정·오류 시 200 + { ok:false, mode:'localStorage' }로
// 응답해 클라이언트가 기존 localStorage 경로로 안전하게 동작하게 한다(조용한 실패 없음).
// PIN 보호(2026-12 서버 검증 전환): 목록 응답에는 실제 해시·보호 항목 본문을 싣지 않고(오프라인 대입·우회 차단),
// 삭제·덮어쓰기는 서버가 PIN을 검증한다. 보호 항목 본문은 /api/library/unlock 에서 PIN 일치 시에만 내려준다.
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AUTH_COOKIE, readAuthConfig, verifyAuthToken } from '@/lib/auth';
import { isDbConfigured, dbListLibrary, dbSaveLibrary, dbDeleteLibrary, dbGetPinHash } from '@/lib/library-db';
import { checkLibraryPin, clientIp, pinRateOk, PIN_PROTECTED_MARK } from '@/lib/library-pin';
import type { LibraryItem } from '@/lib/storage';

export const runtime = 'nodejs';

async function isAuthed(req: NextRequest): Promise<boolean> {
  const cfg = readAuthConfig();
  if (!cfg) return false;
  const token = req.cookies.get(AUTH_COOKIE)?.value;
  return verifyAuthToken(cfg.secret, token);
}

// 폴백 응답 — DB 미설정/오류 시 클라이언트가 localStorage로 동작하도록 신호
const fallback = (reason: string) =>
  NextResponse.json({ ok: false, mode: 'localStorage', reason }, { status: 200 });

// 공개용 목록 — 보호 항목은 해시를 표식으로 바꾸고 본문(data)을 비운다.
const publicItems = (items: LibraryItem[]): LibraryItem[] =>
  items.map((i) => (i.pinHash ? { ...i, pinHash: PIN_PROTECTED_MARK, data: null } : i));

const SummarySchema = z.object({
  packageName: z.string(),
  partyTotal: z.number(),
  stops: z.number(),
  salePrice: z.number(),
});

const ItemSchema = z
  .object({
    id: z.string().min(1).max(80),
    name: z.string().min(1).max(120),
    author: z.string().max(40).optional(),
    savedAt: z.string().min(1).max(40),
    summary: SummarySchema,
    data: z.unknown(),
    pinHash: z.string().max(128).optional(),
  })
  .strict();

export async function GET(req: NextRequest) {
  if (!isDbConfigured()) return fallback('db-not-configured');
  if (!(await isAuthed(req))) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  try {
    const items = await dbListLibrary();
    return NextResponse.json({ ok: true, mode: 'server', items: publicItems(items) });
  } catch (e) {
    console.warn('[api/library] GET failed:', e);
    return fallback('db-error');
  }
}

export async function POST(req: NextRequest) {
  if (!isDbConfigured()) return fallback('db-not-configured');
  if (!(await isAuthed(req))) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  let item: LibraryItem;
  try {
    const raw = await req.json();
    const parsed = ItemSchema.safeParse(raw?.item);
    if (!parsed.success) return NextResponse.json({ ok: false, error: 'invalid-item' }, { status: 400 });
    item = parsed.data as LibraryItem;
  } catch {
    return NextResponse.json({ ok: false, error: 'bad-json' }, { status: 400 });
  }
  if (item.pinHash === PIN_PROTECTED_MARK) {
    return NextResponse.json({ ok: false, error: 'invalid-pin-hash' }, { status: 400 });
  }
  try {
    // 보호된 기존 항목은 같은 해시(동일 PIN으로 재업로드)일 때만 덮어쓸 수 있다.
    const existing = await dbGetPinHash(item.id);
    if (existing && existing !== item.pinHash) {
      return NextResponse.json({ ok: false, error: 'pin-protected' }, { status: 403 });
    }
    const items = await dbSaveLibrary(item);
    return NextResponse.json({ ok: true, mode: 'server', items: publicItems(items) });
  } catch (e) {
    console.warn('[api/library] POST failed:', e);
    return fallback('db-error');
  }
}

export async function DELETE(req: NextRequest) {
  if (!isDbConfigured()) return fallback('db-not-configured');
  if (!(await isAuthed(req))) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  const id = req.nextUrl.searchParams.get('id');
  if (!id) return NextResponse.json({ ok: false, error: 'missing-id' }, { status: 400 });
  const pin = req.headers.get('x-library-pin') ?? '';
  try {
    const stored = await dbGetPinHash(id);
    // 보호 항목 삭제 시도는 unlock 과 같은 시도 제한을 받는다(마스터 PIN 대입 차단 — 적대 검증 H2)
    if (stored && !pinRateOk(clientIp(req.headers))) {
      return NextResponse.json({ ok: false, error: 'rate-limited' }, { status: 429 });
    }
    if (!checkLibraryPin(id, pin, stored)) {
      return NextResponse.json({ ok: false, error: 'pin-mismatch' }, { status: 403 });
    }
    const items = await dbDeleteLibrary(id);
    return NextResponse.json({ ok: true, mode: 'server', items: publicItems(items) });
  } catch (e) {
    console.warn('[api/library] DELETE failed:', e);
    return fallback('db-error');
  }
}
