// 보관함 PIN 확인 — POST { id, pin, pinHash? } → { ok, data? }
// 서버 모드: DB에 저장된 해시로 검증하고, 일치하면 보호 항목 본문(data)을 내려준다.
// 로컬 모드(DB 미설정): 클라이언트가 보낸 로컬 해시로 검증(마스터 PIN 판정을 서버에서만 하기 위함).
// 무차별 대입 방지 — IP당 분당 10회(DELETE와 버킷 공유, library-pin.pinRateOk).
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AUTH_COOKIE, readAuthConfig, verifyAuthToken } from '@/lib/auth';
import { isDbConfigured, dbGetPinHash, dbListLibrary } from '@/lib/library-db';
import { checkLibraryPin, clientIp, pinRateOk } from '@/lib/library-pin';

export const runtime = 'nodejs';

const BodySchema = z
  .object({ id: z.string().min(1).max(80), pin: z.string().max(8), pinHash: z.string().max(128).optional() })
  .strict();

export async function POST(req: NextRequest) {
  const cfg = readAuthConfig();
  if (!cfg || !(await verifyAuthToken(cfg.secret, req.cookies.get(AUTH_COOKIE)?.value))) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }
  if (!pinRateOk(clientIp(req.headers))) return NextResponse.json({ ok: false, error: 'rate-limited' }, { status: 429 });

  let body: z.infer<typeof BodySchema>;
  try {
    const parsed = BodySchema.safeParse(await req.json());
    if (!parsed.success) return NextResponse.json({ ok: false, error: 'invalid' }, { status: 400 });
    body = parsed.data;
  } catch {
    return NextResponse.json({ ok: false, error: 'bad-json' }, { status: 400 });
  }

  try {
    if (isDbConfigured()) {
      const stored = await dbGetPinHash(body.id);
      if (stored !== undefined) {
        if (!checkLibraryPin(body.id, body.pin, stored)) {
          return NextResponse.json({ ok: false, error: 'pin-mismatch' }, { status: 403 });
        }
        const item = (await dbListLibrary()).find((i) => i.id === body.id);
        return NextResponse.json({ ok: true, mode: 'server', data: item?.data ?? null });
      }
    }
    // 로컬 항목(서버에 없음) — 클라이언트 로컬 해시 기준 판정만 수행
    const ok = checkLibraryPin(body.id, body.pin, body.pinHash);
    return NextResponse.json({ ok, mode: 'local' }, { status: ok ? 200 : 403 });
  } catch (e) {
    console.warn('[api/library/unlock] failed:', e);
    return NextResponse.json({ ok: false, error: 'server-error' }, { status: 500 });
  }
}
