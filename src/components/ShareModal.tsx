// 견적 공유 모달 — 현재 상태를 URL fragment(#)에 base64로 인코딩 + QR 코드 PNG 생성
// fragment 사용으로 서버 전송·로그 노출 방지 (개인정보 미전송)
// QR은 qrcode 패키지로 클라이언트 PNG(data URL) 생성 — 외부 CDN 의존 0
'use client';

import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';

const PAL = {
  bg: '#F7F8FB',
  line: '#E4E7EE',
  ink: '#1D2433',
  mute: '#5A6478',
  violet: '#7252C3',
  violetPale: '#EFECFF',
  teal: '#0E6F9F',
  tealPale: '#DFF2FE',
  emerald: '#177858',
  emeraldPale: '#D5FAE9',
};

interface Props {
  open: boolean;
  onClose: () => void;
  payload: Record<string, unknown>;
}

// QR은 qrcode 패키지(BSD)로 클라이언트 PNG(data:image/png) 생성. CDN 의존 0, 오프라인 동작.

function encodePayload(payload: Record<string, unknown>): string {
  try {
    const json = JSON.stringify(payload);
    // UTF-8 → base64 (한국어 안전)
    const bytes = new TextEncoder().encode(json);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  } catch {
    return '';
  }
}

export function ShareModal({ open, onClose, payload }: Props) {
  const [url, setUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [copyErr, setCopyErr] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [qrErr, setQrErr] = useState<string | null>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 모달 닫힐 때 pending 타이머 정리
  useEffect(() => {
    if (!open) {
      if (copiedTimerRef.current !== null) {
        clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    }
  }, [open]);

  // 언마운트 시 타이머 정리
  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) clearTimeout(copiedTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    if (typeof window === 'undefined') return;
    const encoded = encodePayload(payload);
    const base = `${window.location.origin}${window.location.pathname}`;
    const fullUrl = `${base}#q=${encoded}`;
    setUrl(fullUrl);
    setCopied(false);
    setCopyErr(null);
    setQrErr(null);
    // QR PNG data URL 클라이언트 생성 (외부 CDN 의존 0 + dangerouslySetInnerHTML 회피)
    // data:image/png;base64,... 형식이라 <img src>에 안전하게 주입 가능 (XSS 벡터 0)
    QRCode.toDataURL(fullUrl, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 240,
      color: { dark: '#1D2433', light: '#FFFFFF' },
    })
      .then((dataUrl) => setQrDataUrl(dataUrl))
      .catch((err) => {
        console.warn('[share] QR 생성 실패:', err);
        setQrErr(
          `QR 코드를 만들지 못했습니다. 링크가 ${fullUrl.length.toLocaleString('ko-KR')}자로 QR에 담을 수 있는 길이(약 2,331자)를 넘었을 수 있습니다. 링크 복사를 이용해 주세요.`,
        );
        setQrDataUrl('');
      });
  }, [open, payload]);

  // ESC로 닫기
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, onClose]);

  if (!open) return null;

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setCopyErr(null);
      if (copiedTimerRef.current !== null) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => {
        setCopied(false);
        copiedTimerRef.current = null;
      }, 2000);
    } catch (err) {
      console.warn('[share] 클립보드 복사 실패:', err);
      setCopyErr('복사하지 못했습니다. 링크 칸을 선택한 뒤 Ctrl+C(휴대폰은 길게 눌러 복사)로 복사해 주세요.');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="견적 URL·QR 공유"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-2xl dark:bg-neutral-900 dark:text-neutral-100"
        style={{ border: '1px solid var(--border, ' + PAL.line + ')' }}
      >
        <header className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-lg font-black tracking-tight">
            <span aria-hidden>🔗</span>
            <span>견적 URL · QR 공유</span>
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border px-2 py-1 text-xs font-bold"
            style={{ borderColor: PAL.line }}
            aria-label="공유 모달 닫기"
          >
            ✕
          </button>
        </header>

        <div className="mb-3 rounded-lg border-l-4 px-3 py-2 text-xs leading-relaxed"
          style={{ borderColor: PAL.teal, backgroundColor: PAL.tealPale, color: PAL.teal }}
        >
          <strong>안내</strong> — 현재 입력하신 견적이 링크에 담깁니다. 링크를 받는 분도 이 도구에 로그인해야 견적을 열 수 있습니다.
        </div>

        <div className="mb-3">
          <label className="mb-1 block text-xs font-bold" style={{ color: PAL.mute }}>공유 링크 ({url.length.toLocaleString('ko-KR')}자)</label>
          <div className="flex gap-1.5">
            <input
              type="text"
              readOnly
              value={url}
              className="flex-1 rounded-lg border px-2 py-2 text-xs font-mono dark:bg-neutral-800 dark:text-neutral-100"
              style={{ borderColor: PAL.line }}
              onFocus={(e) => e.currentTarget.select()}
              aria-label="공유 URL"
            />
            <button
              type="button"
              onClick={copyUrl}
              className="rounded-lg px-3 py-2 text-xs font-bold text-white"
              style={{ backgroundColor: copied ? PAL.emerald : PAL.teal }}
              aria-label="URL 복사"
            >
              {copied ? '✓ 복사됨' : '📋 복사'}
            </button>
          </div>
          {copyErr && (
            <p role="alert" className="mt-1 text-[11px] font-semibold" style={{ color: '#B73564' }}>
              ⚠ {copyErr}
            </p>
          )}
        </div>

        <div className="mb-3">
          <p className="mb-2 text-xs font-bold" style={{ color: PAL.mute }}>QR 코드</p>
          <div className="flex items-start gap-3">
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt="견적 URL QR 코드"
                width={180}
                height={180}
                className="rounded-lg border"
                style={{ borderColor: PAL.line, backgroundColor: 'white' }}
              />
            ) : qrErr ? (
              <div
                className="flex items-center justify-center rounded-lg border bg-yellow-50 p-2 text-[11px]"
                style={{ borderColor: PAL.line, color: '#7D6915', width: 180, height: 180 }}
                role="alert"
              >
                ⚠ {qrErr}
              </div>
            ) : (
              <div
                className="flex items-center justify-center rounded-lg border bg-neutral-50 p-2"
                style={{ borderColor: PAL.line, width: 180, height: 180 }}
              >
                <span className="text-xs" style={{ color: PAL.mute }}>QR 생성 중…</span>
              </div>
            )}
            <p className="text-[11px] leading-relaxed" style={{ color: PAL.mute }}>
              휴대폰 카메라로 QR을 스캔하시면 견적 링크가 열립니다. QR에 담을 수 있는 링크 길이는 약 2,331자이며, 현재 링크는 <strong>{url.length.toLocaleString('ko-KR')}자</strong>입니다.{' '}
              {url.length > 2000 && <span style={{ color: '#7D6915' }}>링크가 길어 스캔이 잘 되지 않을 수 있습니다.</span>}
            </p>
          </div>
        </div>

        <p className="text-[10px]" style={{ color: PAL.mute }}>
          ⚠ 공유 링크에는 입력하신 내용이 모두 담깁니다. 고객사·연락처 등 개인정보가 들어 있다면 공유 전에 확인해 주세요. 링크에 담긴 견적 내용은 서버로 전송되지 않습니다.
        </p>
      </div>
    </div>
  );
}
