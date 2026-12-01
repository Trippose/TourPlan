// 입력칸 말풍선 도움말 — ? 버튼에 마우스 올림·포커스·탭으로 열리고 Esc·바깥 탭으로 닫힌다.
// title 속성 툴팁은 터치·키보드 사용자가 볼 수 없어 초보자 안내로 부적합 → 눈에 보이는 버튼 + role=tooltip.
// 카드 hover transform 등 부모 영향 없이 화면 가장자리에서도 잘리지 않도록 body 포털 + 위치 클램프.
'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const W = 272; // 말풍선 최대 폭(px)

export function InfoTip({ text, label = '도움말' }: { text: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number; below: boolean } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const tipId = useId();

  const place = useCallback(() => {
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    const vw = window.innerWidth;
    const left = Math.min(Math.max(8, r.left + r.width / 2 - W / 2), vw - W - 8);
    const below = r.top < 140; // 위 공간이 부족하면 아래로
    setPos({ left, top: below ? r.bottom + 8 : r.top - 8, below });
  }, []);

  const show = useCallback(() => { place(); setOpen(true); }, [place]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const onDown = (e: PointerEvent) => { if (!btnRef.current?.contains(e.target as Node)) setOpen(false); };
    const onMove = () => place();
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
    };
  }, [open, place]);

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className="infotip-btn no-print"
        aria-label={`${label} 설명`}
        aria-describedby={open ? tipId : undefined}
        aria-expanded={open}
        onMouseEnter={show}
        onMouseLeave={() => setOpen(false)}
        onFocus={show}
        onBlur={() => setOpen(false)}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); if (open) setOpen(false); else show(); }}
      >
        ?
      </button>
      {open && pos && typeof document !== 'undefined' &&
        createPortal(
          <span
            id={tipId}
            role="tooltip"
            className="infotip-bubble"
            style={{ left: pos.left, top: pos.top, width: W, transform: pos.below ? undefined : 'translateY(-100%)' }}
          >
            {text}
          </span>,
          document.body,
        )}
    </>
  );
}
