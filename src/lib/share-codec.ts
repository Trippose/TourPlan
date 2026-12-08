// 공유 링크 코덱 — 견적 JSON 을 deflate 압축 + base64url 로 URL fragment 에 담는다(#z=…).
// 2026-12 실측: 일정 5건 견적이 비압축(#q=) 3,233자로 QR 한도(M 레벨 약 2,331자)를 넘어 QR 생성 불가 →
// 압축으로 QR 안에 들어가게 한다. 기존에 배포된 #q= 링크는 계속 해석한다(하위 호환).

const toB64Url = (bytes: Uint8Array): string => {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64Url = (s: string): Uint8Array => {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
  const bin = atob(b64 + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

async function pipeThrough(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const res = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await res.arrayBuffer());
}

/** 공유 fragment 생성 — 압축 가능하면 'z=…', 아니면 'q=…'(비압축) */
export async function encodeShare(payload: unknown): Promise<string> {
  const raw = new TextEncoder().encode(JSON.stringify(payload));
  if (typeof CompressionStream !== 'undefined') {
    try {
      return `z=${toB64Url(await pipeThrough(raw, new CompressionStream('deflate-raw')))}`;
    } catch (err) {
      console.warn('[share-codec] 압축 실패 — 비압축 링크로 대체:', err);
    }
  }
  return `q=${toB64Url(raw)}`;
}

/** 공유 fragment 여부 */
export const isShareHash = (hash: string) => hash.startsWith('#z=') || hash.startsWith('#q=');

/** '#z=…' 또는 '#q=…' 해석 — 실패 시 예외(호출부가 사용자에게 알림) */
export async function decodeShare(hash: string): Promise<Record<string, unknown>> {
  const body = hash.slice(3);
  let bytes = fromB64Url(body);
  if (hash.startsWith('#z=')) {
    if (typeof DecompressionStream === 'undefined') throw new Error('이 브라우저는 압축 링크를 열 수 없습니다');
    bytes = await pipeThrough(bytes, new DecompressionStream('deflate-raw'));
  } else if (!hash.startsWith('#q=')) {
    throw new Error('공유 링크 형식이 아닙니다');
  }
  return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
}
