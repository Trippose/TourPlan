// 투어 패키지 단가 의사결정 빌더 (제작기획서 v2.1 S28·S31·S33·S35·S43 통합)
// 글로벌 트렌드 파스텔×진한 팔레트 · 가로 레이아웃 · 인라인 툴팁 · 룰 기반 AI 요약 · 카카오맵
'use client';

import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ensureKakaoSdk, kakaoPlacesSearch, type PlaceResult } from '@/components/KakaoMap';

// KakaoMap·CampaignSimulator는 초기 화면에 필수 아니므로 dynamic import로 코드 스플릿
// → First Paint·LCP 단축, 카카오 SDK·캠페인 코드는 클라이언트 렌더 시점에 fetch
const KakaoMap = dynamic(
  () => import('@/components/KakaoMap').then((m) => ({ default: m.KakaoMap })),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-[420px] items-center justify-center rounded-2xl border border-[#E4E7EE] bg-white text-sm text-[#5A6478]">
        지도 로드 중…
      </div>
    ),
  },
);
const CampaignSimulator = dynamic(
  () => import('@/components/CampaignSimulator').then((m) => ({ default: m.CampaignSimulator })),
  {
    ssr: false,
    loading: () => (
      <div className="rounded-2xl border bg-white p-6 text-center text-sm text-[#5A6478]">
        캠페인 시뮬레이터 로드 중…
      </div>
    ),
  },
);
import { PWAInstallPrompt } from '@/components/PWAInstallPrompt';
import { WelcomeGuide } from '@/components/WelcomeGuide';
import { Chatbot } from '@/components/Chatbot';
import { AuthKeepAlive } from '@/components/AuthKeepAlive';
// 공유(QR 라이브러리 포함)·보관함 모달은 열 때만 필요 — 지연 로딩으로 첫 화면 JS에서 제외
const ShareModal = dynamic(() => import('@/components/ShareModal').then((m) => ({ default: m.ShareModal })), { ssr: false });
const LibraryModal = dynamic(() => import('@/components/LibraryModal').then((m) => ({ default: m.LibraryModal })), { ssr: false });
import { HeaderMenu } from '@/components/HeaderMenu';
import { ValidationBanner } from '@/components/ValidationBanner';
import { InfoTip } from '@/components/InfoTip';
import {
  BookOpen, Bus, Camera, Clock, Flag, FlagTriangleRight, Grid3x3, Languages, Lightbulb,
  Map as MapIcon, Package, Route, Signpost, Store, Tag, Ticket, Users, Utensils,
  type LucideIcon,
} from 'lucide-react';
import { analyzeChannels, computeCost, DEFAULT_CHANNELS } from '@/lib/pricing';
import type {
  CalculationInput,
  PaymentType,
  PriceMode,
  SalesChannel,
  StopType,
} from '@/lib/pricing';
import { computeItinerary, formatMin } from '@/lib/itinerary';
import { decodeShare, isShareHash } from '@/lib/share-codec';
import {
  loadState, saveState, clearState, SESSION_FLAG,
  loadLibrary, loadLibrarySmart, saveToLibrarySmart, deleteFromLibrarySmart, verifyLibraryPin, migrateSlotsToLibrary, LIBRARY_MAX,
  type LibraryItem,
} from '@/lib/storage';

// ──────────────── 상수 ────────────────
const VALID_PRODUCT_TYPES = new Set(['', 'half-day', 'full-day', '2d1n', '3d2n', '4d3n', '5d4n', '6d5n', 'longstay']);
const MAX_STOPS = 30;
const MAX_VEHICLES = 10;
const MAX_GUIDES = 10;

const VEHICLE_KINDS = [
  '카니발 9인승',
  '스타리아 11인승',
  '솔라티 15인승',
  '카운티 25인승',
  '에어로타운 28인승',
  '유니버스 35인승',
  '그랜버드 40인승',
  '45인승 버스',
];
const LANGUAGES = [
  '한국어',
  '영어',
  '일본어',
  '중국어(간체)',
  '중국어(번체)',
  '스페인어',
  '프랑스어',
  '독일어',
  '러시아어',
];

// 산뜻한 파스텔 팔레트 (2026-12 리프레시) — 쿨 화이트 바탕 + 로즈·민트·라벤더·스카이·애프리콧·버터.
// 진한색은 흰 배경·자기 파스텔·페이지 배경 3면 모두 WCAG 대비 4.82:1 이상(상대휘도 공식 실측).
// 사용 규칙: 면적 60 중립(bg·surface) / 30 파스텔(칩·연한 바탕) / 10 진한색(CTA·판단 숫자).
// 의미 고정: rose=브랜드·관광, red=손실·위험(브랜드와 분리), emerald=흑자·도착, amber=주의·고정·경유.
const PAL = {
  bg: '#F7F8FB',       // 쿨 화이트 (배경)
  surface: '#FFFFFF',
  line: '#E4E7EE',
  ink: '#1D2433',      // 본문 15.53:1
  inkSoft: '#424B5E',  // 보조 본문 8.75:1
  mute: '#5A6478',     // 메타 정보 5.95:1
  // ── 진한색 (글자·아이콘·강조) ──
  rose:    '#B73564',  // 브랜드 · 관광
  emerald: '#177858',  // 민트 — 흑자 · 도착
  violet:  '#7252C3',  // 라벤더 — 정보 · 체험
  amber:   '#7D6915',  // 버터 — 주의 · 시각 고정
  orange:  '#9E5416',  // 애프리콧 — 식사
  yellow:  '#7D6915',  // 버터 — 경유
  teal:    '#60697B',  // 슬레이트 — 체류(중립)
  sky:     '#0E6F9F',  // 스카이 — 출발
  red:     '#BE2E31',  // 손실 · 위험
  // ── 파스텔 (배경·칩) ──
  rosePale:    '#FFE8ED',
  emeraldPale: '#D5FAE9',
  violetPale:  '#EFECFF',
  amberPale:   '#FFF4CB',
  orangePale:  '#FEECE1',
  yellowPale:  '#FFF4CB',
  tealPale:    '#ECF0F8',
  skyPale:     '#DFF2FE',
  redPale:     '#FEE7E4',
} as const;

const STOP_META: Record<StopType, { label: string; color: string; bg: string; hasPrice: boolean }> = {
  departure: { label: '출발', color: PAL.sky, bg: PAL.skyPale, hasPrice: false },
  waypoint: { label: '경유', color: PAL.yellow, bg: PAL.yellowPale, hasPrice: false },
  sight: { label: '관광', color: PAL.rose, bg: PAL.rosePale, hasPrice: true },
  meal: { label: '식사', color: PAL.orange, bg: PAL.orangePale, hasPrice: true },
  experience: { label: '체험', color: PAL.violet, bg: PAL.violetPale, hasPrice: true },
  arrival: { label: '도착', color: PAL.emerald, bg: PAL.emeraldPale, hasPrice: false },
};
const STOP_ORDER: StopType[] = ['departure', 'waypoint', 'sight', 'meal', 'experience', 'arrival'];

// 패키지 유형 한글 라벨 — select가 @media print에서 숨겨지므로 인쇄 견적서에 텍스트로 병기할 때 사용
const PRODUCT_TYPE_LABELS: Record<string, string> = {
  'half-day': '반일 (4시간)',
  'full-day': '1일 풀데이',
  '2d1n': '1박 2일',
  '3d2n': '2박 3일',
  '4d3n': '3박 4일',
  '5d4n': '4박 5일',
  '6d5n': '5박 6일',
  longstay: '롱스테이 (6박+)',
};

// ──────────────── 타입 ────────────────
interface VehicleRow {
  kind: string;
  capacity: number;
  maxBoard: number;
  dailyKrw: number;
  days: number;
}
interface GuideRow {
  language: string;
  dailyKrw: number;
  days: number;
}
interface StopRow {
  stopType: StopType;
  productName: string;
  note: string;
  address: string;
  latitude: number | '';
  longitude: number | '';
  stayMin: number;
  // 이전 카드에서 현재 카드로 오는 이동시간 (분) — 사용자 수동 입력 (빈 값 = 자동 추정)
  travelFromPrevMin: number | '';
  // 이동시간 고정 여부 — true면 카카오 실시간 교통 갱신 대상에서 제외(수동/현재값 유지),
  // false면 좌표 기반 추정 + 카카오 실시간 갱신 반영.
  travelLocked: boolean;
  // 도착시각 고정 (HH:MM) — 값이 있으면 누적 계산을 무시하고 그 시각으로 도착을 못박는다.
  // 이후 카드는 이 시각(+체류)을 기점으로 누적 재시작. 빈 값이면 자동 누적 계산.
  arriveFixed: string;
  // 다년도 패키지의 일자 (1=1일차, 2=2일차, ...). 기본 1.
  dayNumber: number;
  tiered: boolean;
  unifiedPrice: number;
  applyAgeTier: boolean;
  adultPrice: number;
  youthPrice: number;
  childPrice: number;
}
interface ChannelState {
  code: string;
  name: string;
  commission: number;
  cardFee: number;
  enabled: boolean;
}
interface Insight {
  level: 'good' | 'warn' | 'critical' | 'info';
  text: string;
}

const emptyVehicle = (): VehicleRow => ({ kind: '', capacity: 0, maxBoard: 0, dailyKrw: 0, days: 1 });
const emptyGuide = (): GuideRow => ({ language: '', dailyKrw: 0, days: 1 });
const emptyStop = (t: StopType = 'sight', dayNumber = 1): StopRow => ({
  stopType: t,
  productName: '',
  note: '',
  address: '',
  latitude: '',
  longitude: '',
  stayMin: 0,
  travelFromPrevMin: '',
  travelLocked: false,
  arriveFixed: '',
  dayNumber,
  tiered: false,
  unifiedPrice: 0,
  applyAgeTier: true,
  adultPrice: 0,
  youthPrice: 0,
  childPrice: 0,
});

// ── 복원 데이터 정규화 ──
// 공유 URL(외부 조작 가능)·localStorage(확장/수동 조작) 복원 시 NaN·잘못된 타입이 state로 유입돼
// 지도·계산을 깨뜨리는 것을 방지. 배열 요소 형태·숫자 유한성·enum 유효성을 검증한다.
const finiteNum = (v: unknown, d = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};
const finiteOrEmpty = (v: unknown): number | '' => {
  if (v === '' || v === null || v === undefined) return '';
  const n = Number(v);
  return Number.isFinite(n) ? n : '';
};
const safeStr = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');
function sanitizeVehicle(v: unknown): VehicleRow {
  const o = (v ?? {}) as Record<string, unknown>;
  return { kind: safeStr(o.kind, 60), capacity: finiteNum(o.capacity), maxBoard: finiteNum(o.maxBoard), dailyKrw: finiteNum(o.dailyKrw), days: finiteNum(o.days, 1) };
}
function sanitizeGuide(g: unknown): GuideRow {
  const o = (g ?? {}) as Record<string, unknown>;
  return { language: safeStr(o.language, 40), dailyKrw: finiteNum(o.dailyKrw), days: finiteNum(o.days, 1) };
}
function sanitizeStop(s: unknown): StopRow {
  const o = (s ?? {}) as Record<string, unknown>;
  const stopType = (typeof o.stopType === 'string' && o.stopType in STOP_META ? o.stopType : 'sight') as StopType;
  return {
    stopType,
    productName: safeStr(o.productName, 200),
    note: safeStr(o.note, 500),
    address: safeStr(o.address, 200),
    latitude: finiteOrEmpty(o.latitude),
    longitude: finiteOrEmpty(o.longitude),
    stayMin: finiteNum(o.stayMin),
    travelFromPrevMin: finiteOrEmpty(o.travelFromPrevMin),
    travelLocked: o.travelLocked === true,
    arriveFixed: parseHHMM(safeStr(o.arriveFixed, 5)) !== null ? safeStr(o.arriveFixed, 5) : '',
    dayNumber: Math.max(1, finiteNum(o.dayNumber, 1)),
    tiered: o.tiered === true,
    unifiedPrice: finiteNum(o.unifiedPrice),
    applyAgeTier: o.applyAgeTier !== false,
    adultPrice: finiteNum(o.adultPrice),
    youthPrice: finiteNum(o.youthPrice),
    childPrice: finiteNum(o.childPrice),
  };
}
function sanitizeChannel(c: unknown, idx = 0): ChannelState {
  const o = (c ?? {}) as Record<string, unknown>;
  return {
    code: typeof o.code === 'string' && o.code ? o.code.slice(0, 40) : `ch-${idx}`,
    name: safeStr(o.name, 40) || '채널',
    commission: finiteNum(o.commission),
    cardFee: finiteNum(o.cardFee),
    enabled: o.enabled !== false,
  };
}

// 일정 배열을 일자 순으로 안정 정렬 — 화면(일자별 그룹)과 계산(도착시각·이동 구간)의 순서를 일치시킨다.
// 2026-12 실측 결함: 카드를 항상 배열 끝에 붙여 [D1, D2, D1] 처럼 섞이면 도착시각이 중간에 리셋되고
// 이동 구간이 화면상 이웃이 아닌 카드 사이로 계산됐다.
function sortStopsByDay(rs: StopRow[]): StopRow[] {
  return rs
    .map((s, i) => ({ s, i }))
    .sort((a, b) => (a.s.dayNumber ?? 1) - (b.s.dayNumber ?? 1) || a.i - b.i)
    .map((x) => x.s);
}

const DEFAULT_CHANNEL_STATE: ChannelState[] = DEFAULT_CHANNELS.map((c) => ({
  code: c.code,
  name: c.name,
  commission: c.commissionRate,
  cardFee: c.cardFeeRate,
  enabled: true,
}));

// 음수는 "−₩500,000" (회계 표기) — "₩-500,000"은 부호를 놓치기 쉽다
const won = (n: number) => {
  const r = Math.round(n) || 0; // −0 → 0 ("₩-0" 표시 방지 — 재검증 N2)
  return r < 0 ? `−₩${Math.abs(r).toLocaleString('ko-KR')}` : `₩${r.toLocaleString('ko-KR')}`;
};
const pct = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(1)}%`;
// 차종 이름에서 "N인승" 숫자 추출 — 매칭 실패 시 null
// 예: "카니발 9인승" → 9, "45인승 버스" → 45, "그랜버드 40인승" → 40
const parseSeats = (kind: string): number | null => {
  const m = kind.match(/(\d+)\s*인승/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 && n <= 100 ? n : null;
};
const fmtTime = (min: number): string => {
  if (min >= 1440) return `익일 ${fmtTime(min - 1440 * Math.floor(min / 1440))}`;
  const h = Math.floor(min / 60) % 24;
  const m = Math.floor(min % 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};
// "HH:MM" → 하루 기준 분(0~1439). 형식·범위가 유효하지 않으면 null. 도착시각 고정 파싱용.
const parseHHMM = (s: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  return h * 60 + mi;
};
// 원형 숫자 ① ~ ㉚ (1~30). 30 초과 시 일반 숫자.
const CIRCLE_NUMS = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳㉑㉒㉓㉔㉕㉖㉗㉘㉙㉚';
const circleNum = (n: number): string => (n >= 1 && n <= CIRCLE_NUMS.length ? CIRCLE_NUMS[n - 1] : `${n}.`);

const pinFailMsg = (reason: string | undefined, action: '불러올' | '삭제할') =>
  reason === 'rate-limited' ? '⚠ 비밀번호 시도가 많습니다 — 1분 후 다시 시도해 주세요'
    : reason === 'unauthorized' ? '⚠ 로그인이 만료되었습니다 — 새로고침 후 다시 로그인해 주세요'
      : reason === 'server-error' ? '⚠ 서버에 일시적인 문제가 있습니다 — 잠시 후 다시 시도해 주세요'
        : `⚠ 비밀번호가 일치하지 않습니다 — ${action} 수 없습니다`;

// ──────────────── 페이지 ────────────────
export default function BuilderPage() {
  // 도움말(WelcomeGuide) 강제 재오픈 상태 — 헤더 '?' 버튼 클릭 시 토글
  const [forceGuide, setForceGuide] = useState(false);
  // 패키지 상품명 — 견적 전체를 식별하는 최상위 이름
  const [packageName, setPackageName] = useState('');
  // 패키지 유형 + 박수 — 다년도 패키지 지원
  // '' = 미선택(사용자가 직접 선택). calc 경계에서 full-day로 좁힘.
  const [productType, setProductType] = useState<'' | 'half-day' | 'full-day' | '2d1n' | '3d2n' | '4d3n' | '5d4n' | '6d5n' | 'longstay'>('');
  const [nights, setNights] = useState(0);
  // 인원
  const [partyTiered, setPartyTiered] = useState(false);
  const [totalPax, setTotalPax] = useState(0);
  const [adult, setAdult] = useState(0);
  const [youth, setYouth] = useState(0);
  const [child, setChild] = useState(0);
  const [infant, setInfant] = useState(0);
  // 차량·가이드
  const [vehicles, setVehicles] = useState<VehicleRow[]>([]);
  const [guides, setGuides] = useState<GuideRow[]>([]);
  // 일정
  const [stops, setStops] = useState<StopRow[]>([]);
  const [draggingIdx, setDraggingIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);
  // 투어 시작 시각 (HH:MM) — 동선별 도착·출발 시각 누적 계산 기준
  const [startTime, setStartTime] = useState('08:00');
  // 판매가
  const [salePrice, setSalePrice] = useState(0);
  // 채널
  const [channels, setChannels] = useState<ChannelState[]>(DEFAULT_CHANNEL_STATE);
  // 지도 표시 형태 — wide(가로 길게) / square(정사각형). 사용자 토글.
  const [mapShape, setMapShape] = useState<'wide' | 'square'>('wide');
  // 카카오 모빌리티 갱신 상태
  const [kakaoLoading, setKakaoLoading] = useState(false);
  const [kakaoMsg, setKakaoMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // localStorage 자동 저장·복원 상태
  const [storageMsg, setStorageMsg] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  // 브라우저 세션 확인 — sessionStorage 마커가 있어야 빌더를 그린다(창 닫고 다시 열기 시
  // 이전 사용자 견적이 한 프레임 노출되는 것을 막는다). 마커 없으면 로그아웃 후 /login.
  const [sessionChecked, setSessionChecked] = useState(false);
  // 자동 저장 상태 — 'idle' | 'dirty' | 'saved' (헤더 배지 표시용)
  const [saveStatus, setSaveStatus] = useState<'idle' | 'dirty' | 'saved'>('idle');
  // 챗봇 글로벌 토글 신호 (Ctrl+K 단축키에서 사용)
  const [chatbotSignal, setChatbotSignal] = useState(0);
  // 견적 보관함 — 이름 붙여 다수 저장/불러오기 (구 슬롯 3개 대체)
  const [showLibraryModal, setShowLibraryModal] = useState(false);
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);
  // 공유 모달
  const [showShareModal, setShowShareModal] = useState(false);

  // 인쇄용 지도 이미지(html2canvas 캡처 결과) + 캡처 대상 ref
  const [printMapSrc, setPrintMapSrc] = useState<string | null>(null);
  const mapCaptureRef = useRef<HTMLDivElement>(null);

  // PDF·인쇄 — 카카오 지도 타일은 print 캡처가 보장되지 않으므로, html2canvas로 미리
  // 이미지를 떠서 인쇄용 <img>에 넣은 뒤 window.print() 한다 (라이브 지도는 인쇄 시 숨김).
  const handlePrint = useCallback(async () => {
    if (typeof window === 'undefined') return;
    const el = mapCaptureRef.current;
    if (el) {
      try {
        const html2canvas = (await import('html2canvas-pro')).default;
        // 카카오 지도 타일(daumcdn.net)은 CORS 헤더가 없어 직접 캡처 불가. html2canvas의 onclone에서
        // 캡처용 복제 DOM의 타일 img src만 same-origin 프록시(/api/img-proxy)로 교체하면 CORS 없이
        // 캡처된다. 라이브 지도(원본 DOM)는 건드리지 않으므로 화면 영향 없음.
        const canvas = await html2canvas(el, {
          backgroundColor: '#ffffff',
          scale: 2,
          logging: false,
          imageTimeout: 20000,
          onclone: (clonedDoc) => {
            const origin = window.location.origin;
            clonedDoc.querySelectorAll('img').forEach((img) => {
              const s = img.getAttribute('src') || '';
              // 카카오 타일을 same-origin 프록시로 교체(프록시 응답은 same-origin이라 crossorigin 불필요)
              if (/(?:daumcdn\.net|kakao\.com)/.test(s) && !s.startsWith(origin)) {
                img.setAttribute('src', `${origin}/api/img-proxy?url=${encodeURIComponent(s)}`);
              }
            });
          },
        });
        setPrintMapSrc(canvas.toDataURL('image/png'));
        // 인쇄용 <img>가 DOM에 반영될 시간을 준다
        await new Promise((r) => setTimeout(r, 200));
      } catch (err) {
        console.warn('[print] 지도 캡처 실패 — 지도 없이 인쇄:', err);
        setPrintMapSrc(null);
      }
    }
    window.print();
  }, []);

  // 세션 마커 검사 — 빌더를 그리기 전에 실행. 마커가 없으면(창 닫고 다시 열기/새 탭 = 새 브라우저
  // 세션) 로그아웃 후 /login. 마커가 있으면(같은 탭 새로고침 등) 빌더를 그린다.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (sessionStorage.getItem(SESSION_FLAG)) {
      setSessionChecked(true);
    } else {
      fetch('/api/auth/logout', { method: 'POST' }).finally(() => {
        // 공유 링크(#q=…)로 들어온 경우 로그인 후 견적이 복원되도록 해시를 보존한다
        window.location.replace('/login' + (isShareHash(window.location.hash) ? window.location.hash : ''));
      });
    }
  }, []);

  // URL fragment(#q=...) 복원 — 공유 링크 진입 시 우선 적용 (localStorage보다 우선)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const hash = window.location.hash;
    if (!isShareHash(hash)) return;
    void (async () => {
    try {
      // 압축(#z=)·기존(#q=) 공유 링크 모두 해석
      const data = await decodeShare(hash);
      if (typeof data.packageName === 'string') setPackageName(data.packageName);
      if (typeof data.partyTiered === 'boolean') setPartyTiered(data.partyTiered);
      if (typeof data.totalPax === 'number') setTotalPax(finiteNum(data.totalPax));
      if (typeof data.adult === 'number') setAdult(finiteNum(data.adult));
      if (typeof data.youth === 'number') setYouth(finiteNum(data.youth));
      if (typeof data.child === 'number') setChild(finiteNum(data.child));
      if (typeof data.infant === 'number') setInfant(finiteNum(data.infant));
      if (Array.isArray(data.vehicles)) setVehicles(data.vehicles.map(sanitizeVehicle));
      if (Array.isArray(data.guides)) setGuides(data.guides.map(sanitizeGuide));
      if (Array.isArray(data.stops)) setStops(sortStopsByDay(data.stops.map(sanitizeStop)));
      if (typeof data.startTime === 'string') setStartTime(data.startTime);
      if (typeof data.salePrice === 'number') setSalePrice(Math.max(0, finiteNum(data.salePrice)));
      if (Array.isArray(data.channels) && data.channels.length > 0) setChannels(data.channels.map(sanitizeChannel));
      {
        const rawPt = typeof data.productType === 'string' ? data.productType : '';
        const validPt = VALID_PRODUCT_TYPES.has(rawPt) ? rawPt : '';
        setProductType(validPt as typeof productType);
        const rawN = finiteNum(data.nights);
        const clampedN = validPt === 'longstay' ? Math.max(6, rawN) : rawN;
        if (typeof data.nights === 'number') setNights(clampedN);
      }
      setStorageMsg('✓ 공유 링크에서 입력값 복원됨');
      setTimeout(() => setStorageMsg(null), 3000);
      // fragment 클리어 (이중 적용 방지)
      window.history.replaceState(null, '', window.location.pathname);
    } catch (err) {
      console.warn('[share] URL fragment 복원 실패:', err);
      setStorageMsg('⚠ 공유 링크를 열지 못했습니다 — 링크가 잘렸는지 확인해 주세요');
      setTimeout(() => setStorageMsg(null), 4000);
    }
    })();
  }, []);

  // 마운트 시 localStorage 복원 (1회)
  useEffect(() => {
    type PersistedShape = {
      packageName?: string;
      partyTiered?: boolean;
      totalPax?: number;
      adult?: number;
      youth?: number;
      child?: number;
      infant?: number;
      vehicles?: VehicleRow[];
      guides?: GuideRow[];
      stops?: StopRow[];
      startTime?: string;
      salePrice?: number;
      channels?: ChannelState[];
      productType?: string;
      nights?: number;
    };
    const saved = loadState<PersistedShape>();
    if (saved) {
      if (typeof saved.packageName === 'string') setPackageName(saved.packageName);
      if (typeof saved.partyTiered === 'boolean') setPartyTiered(saved.partyTiered);
      if (typeof saved.totalPax === 'number') setTotalPax(finiteNum(saved.totalPax));
      if (typeof saved.adult === 'number') setAdult(finiteNum(saved.adult));
      if (typeof saved.youth === 'number') setYouth(finiteNum(saved.youth));
      if (typeof saved.child === 'number') setChild(finiteNum(saved.child));
      if (typeof saved.infant === 'number') setInfant(finiteNum(saved.infant));
      if (Array.isArray(saved.vehicles)) setVehicles(saved.vehicles.map(sanitizeVehicle));
      if (Array.isArray(saved.guides)) setGuides(saved.guides.map(sanitizeGuide));
      if (Array.isArray(saved.stops)) setStops(sortStopsByDay(saved.stops.map(sanitizeStop)));
      if (typeof saved.startTime === 'string') setStartTime(saved.startTime);
      if (typeof saved.salePrice === 'number') setSalePrice(Math.max(0, finiteNum(saved.salePrice)));
      if (Array.isArray(saved.channels) && saved.channels.length > 0) setChannels(saved.channels.map(sanitizeChannel));
      {
        const rawPt = typeof saved.productType === 'string' ? saved.productType : '';
        const validPt = VALID_PRODUCT_TYPES.has(rawPt) ? rawPt : '';
        setProductType(validPt as typeof productType);
        const rawN = finiteNum(saved.nights);
        const clampedN = validPt === 'longstay' ? Math.max(6, rawN) : rawN;
        if (typeof saved.nights === 'number') setNights(clampedN);
      }
      setStorageMsg('✓ 이전 입력값 복원됨');
      // 3초 후 메시지 자동 해제
      const t = setTimeout(() => setStorageMsg(null), 3000);
      return () => clearTimeout(t);
    }
    setHydrated(true);
  }, []);

  // hydrate 완료 표시 (복원 분기 후)
  useEffect(() => {
    if (!hydrated) setHydrated(true);
  }, [hydrated]);

  // 구 슬롯(slot-0/1/2) → 보관함 1회 마이그레이션. 잔존 데이터 손실 없이 이전.
  useEffect(() => {
    const n = migrateSlotsToLibrary();
    if (n > 0) {
      setLibraryItems(loadLibrary());
      setStorageMsg(`✓ 이전 슬롯 ${n}건을 보관함으로 옮겼습니다 (헤더 ⋯ 메뉴 → 투어패키지 상품 보관함)`);
      const t = setTimeout(() => setStorageMsg(null), 4000);
      return () => clearTimeout(t);
    }
  }, []);

  // 파생
  const partyTotal = partyTiered ? adult + youth + child + infant : totalPax;
  const totalSeats = vehicles.reduce((s, v) => s + v.maxBoard, 0);
  const seatGap = totalSeats - partyTotal;
  const vehicleTotal = vehicles.reduce((s, v) => s + v.dailyKrw * v.days, 0);
  const guideTotal = guides.reduce((s, g) => s + g.dailyKrw * g.days, 0);

  // tiers는 useMemo로 안정화 — 매 렌더 새 객체면 아래 input useMemo가 무효화돼
  // cost·channelAnalysis·insights가 입력 한 글자마다 전부 재계산된다(체감 렉의 핵심).
  // 원시값 deps로 참조를 고정해 메모이제이션을 실제로 작동시킨다.
  const tiers = useMemo(
    () =>
      partyTiered
        ? {
            adult: { count: adult, multiplier: 1.0 },
            youth: { count: youth, multiplier: 0.7 },
            child: { count: child, multiplier: 0.5 },
            infant: { count: infant, multiplier: 0.0 },
          }
        : { adult: { count: totalPax, multiplier: 1.0 } },
    [partyTiered, adult, youth, child, infant, totalPax],
  );

  const input: CalculationInput = useMemo(
    () => ({
      productType: productType === '' ? 'full-day' : productType, // 미선택('')이면 계산은 full-day로 진행(표시는 미선택 유지)
      nights: nights > 0 ? nights : undefined,
      productName: packageName || '단가 빌더',
      party: { mode: partyTiered ? 'detailed' : 'simple', tiers },
      days: [
        {
          dayNumber: 1,
          items: stops.map((s, i) => ({
            categorySlug: `item-${i}`,
            stopType: s.stopType,
            productName: s.productName,
            address: s.address || undefined,
            latitude: typeof s.latitude === 'number' ? s.latitude : undefined,
            longitude: typeof s.longitude === 'number' ? s.longitude : undefined,
            recommendedStayMin: s.stayMin,
            priceMode: (s.tiered ? 'tiered' : 'unified') as PriceMode,
            unitPriceKrw: s.unifiedPrice,
            pricesByTier: s.tiered
              ? { adult: s.adultPrice, youth: s.youthPrice, child: s.childPrice, infant: 0 }
              : undefined,
            applyAgeTier: s.applyAgeTier,
            paymentType: (STOP_META[s.stopType].hasPrice ? 'included' : 'free') as PaymentType,
          })),
        },
      ],
      partyShared: [
        { categorySlug: 'vehicle', totalKrw: vehicleTotal },
        { categorySlug: 'guide', totalKrw: guideTotal },
      ],
      season: { multiplier: 1.0, appliesTo: [] },
      margin: { net: 0.12, retail: 0.35 },
      // 모든 입력 금액은 VAT 포함 기준 — 별도 VAT 곱셈 안 함
      vatRate: 0,
      exchangeRate: { krwToUsd: 0.00072 },
    }),
    [partyTiered, tiers, stops, vehicleTotal, guideTotal, productType, nights, packageName],
  );

  const cost = useMemo(() => computeCost(input), [input]);

  // 현재 폼 → 저장 payload (자동저장·보관함 저장 공통). productType·nights 포함(미선택 보존).
  const buildPayload = useCallback(() => ({
    packageName, productType, nights,
    partyTiered, totalPax, adult, youth, child, infant,
    vehicles, guides, stops, startTime, salePrice, channels,
  }), [packageName, productType, nights, partyTiered, totalPax, adult, youth, child, infant, vehicles, guides, stops, startTime, salePrice, channels]);

  // 자동 저장 — hydrate 완료 후 상태 변경마다 디바운스 호출 + saveStatus 가시화 (현재 작업본 1개)
  useEffect(() => {
    if (!hydrated) return;
    setSaveStatus('dirty');
    const payload = buildPayload();
    // 디바운스 저장만 사용 — 과거의 즉시 동기 saveState()는 입력 한 글자마다
    // JSON.stringify + localStorage.setItem을 실행해 타이핑을 막았다(체감 렉).
    // 800ms 디바운스로 일원화한다(저장 유실 윈도우 최대 800ms).
    // 저장은 아래 디바운스 타이머에서 1회만 수행한다.
    // 디바운스 800ms + 약간의 여유 — 저장 완료 추정 후 'saved'로 전환
    const t = setTimeout(() => setSaveStatus(saveState(payload) ? 'saved' : 'dirty'), 800);
    return () => clearTimeout(t);
  }, [hydrated, buildPayload]);

  // 저장 payload → 폼 setter 일괄 적용 (보관함 불러오기 공통). sanitize 경유로 손상 데이터 방어.
  const applyPayload = (d: Record<string, unknown>) => {
    setPackageName(typeof d.packageName === 'string' ? d.packageName : '');
    const rawPt = typeof d.productType === 'string' ? d.productType : '';
    const validPt = VALID_PRODUCT_TYPES.has(rawPt) ? rawPt : '';
    setProductType(validPt as typeof productType);
    const rawN = typeof d.nights === 'number' ? finiteNum(d.nights) : 0;
    setNights(validPt === 'longstay' ? Math.max(6, rawN) : rawN);
    setPartyTiered(typeof d.partyTiered === 'boolean' ? d.partyTiered : false);
    setTotalPax(typeof d.totalPax === 'number' ? finiteNum(d.totalPax) : 0);
    setAdult(typeof d.adult === 'number' ? finiteNum(d.adult) : 0);
    setYouth(typeof d.youth === 'number' ? finiteNum(d.youth) : 0);
    setChild(typeof d.child === 'number' ? finiteNum(d.child) : 0);
    setInfant(typeof d.infant === 'number' ? finiteNum(d.infant) : 0);
    setVehicles(Array.isArray(d.vehicles) ? d.vehicles.map(sanitizeVehicle) : []);
    setGuides(Array.isArray(d.guides) ? d.guides.map(sanitizeGuide) : []);
    setStops(Array.isArray(d.stops) ? sortStopsByDay(d.stops.map(sanitizeStop)) : []);
    setStartTime(typeof d.startTime === 'string' ? d.startTime : '08:00');
    setSalePrice(typeof d.salePrice === 'number' ? Math.max(0, finiteNum(d.salePrice)) : 0);
    setChannels(Array.isArray(d.channels) && d.channels.length > 0 ? d.channels.map(sanitizeChannel) : DEFAULT_CHANNEL_STATE);
  };

  // 보관함 — 현재 견적을 이름 + 작성자명 + 4자리 PIN 붙여 저장 (PIN은 삭제 보호용)
  const handleSaveToLibrary = async (name: string, pin: string, author: string) => {
    if (!/^\d{4}$/.test(pin)) {
      setStorageMsg('⚠ 비밀번호는 숫자 4자리로 설정하세요');
      setTimeout(() => setStorageMsg(null), 3000);
      return;
    }
    const { item: saved, items, mode } = await saveToLibrarySmart(name, buildPayload(), pin, author);
    if (saved) {
      setLibraryItems(items);
      setStorageMsg(`✓ "${saved.name}" 보관함 저장됨 — ${mode === 'server' ? '서버 공유(모든 기기)' : '이 기기에만 (DB 미설정)'}`);
    } else {
      setStorageMsg(`⚠ 저장 실패 — 상품 보관함이 가득 찼습니다 (최대 ${LIBRARY_MAX}건). 불필요한 상품을 삭제하세요.`);
    }
    setTimeout(() => setStorageMsg(null), 3000);
  };

  // 보관함 — 불러오기 (PIN 설정 항목은 비밀번호 일치 시에만 불러옴. 현재 작업은 덮어쓰여진다)
  const handleLoadFromLibrary = async (item: LibraryItem, pin: string) => {
    const v = await verifyLibraryPin(item, pin);
    if (!v.ok) {
      setStorageMsg(v.mode === 'offline'
        ? '⚠ 서버에 연결할 수 없어 비밀번호를 확인하지 못했습니다 — 잠시 후 다시 시도해 주세요'
        : pinFailMsg(v.reason, '불러올'));
      setTimeout(() => setStorageMsg(null), 3500);
      return;
    }
    // 본문이 없으면(다른 사용자가 방금 삭제 등) 빈 양식으로 덮어쓰지 않는다(적대 검증 M7)
    const loaded = v.data ?? item.data;
    if (loaded == null) {
      setStorageMsg('⚠ 상품 내용을 불러오지 못했습니다 — 보관함을 다시 열어 목록을 새로고침해 주세요');
      setTimeout(() => setStorageMsg(null), 3500);
      return;
    }
    if (typeof window !== 'undefined' && !window.confirm('현재 작업 중인 견적을 보관함 항목으로 교체합니다. 저장하지 않은 변경은 사라집니다. 계속할까요?')) return;
    applyPayload(loaded as Record<string, unknown>);
    setShowLibraryModal(false);
    setStorageMsg(`✓ "${item.name}" 불러옴 (현재 작업을 대체함)`);
    setTimeout(() => setStorageMsg(null), 3000);
  };

  // 보관함 — 삭제 (PIN 설정된 항목은 4자리 비밀번호 일치 시에만 삭제)
  const handleDeleteFromLibrary = async (id: string, pin: string) => {
    const item = libraryItems.find((i) => i.id === id);
    if (item) {
      const v = await verifyLibraryPin(item, pin);
      if (!v.ok) {
        setStorageMsg(pinFailMsg(v.reason, '삭제할'));
        setTimeout(() => setStorageMsg(null), 3500);
        return;
      }
    }
    const { items, error } = await deleteFromLibrarySmart(id, pin);
    setLibraryItems(items);
    if (error) {
      setStorageMsg(
        error === 'pin-mismatch' || error === 'rate-limited' || error === 'unauthorized' ? pinFailMsg(error, '삭제할')
          : error === 'network' ? '⚠ 서버에 연결할 수 없어 이 기기에서만 삭제했습니다 — 다음에 보관함을 열면 다시 보일 수 있습니다'
            : '⚠ 서버 삭제에 실패했습니다 — 잠시 후 다시 시도하세요',
      );
      setTimeout(() => setStorageMsg(null), 4000);
    }
  };

  // 보관함 열기 (목록 새로고침 후 모달 오픈)
  const openLibrary = () => {
    setLibraryItems(loadLibrary()); // 즉시 로컬 표시
    void loadLibrarySmart().then(({ items }) => setLibraryItems(items)); // 서버 우선 갱신(설정 시)
    setShowLibraryModal(true);
  };

  // 새 견적 — 폼을 빈 양식으로 초기화 (보관함 불러오기 전 새로 작성). applyPayload({}) = 모든 기본값.
  const handleNewQuote = () => {
    if (typeof window !== 'undefined' && !window.confirm('현재 작업을 비우고 새 견적을 빈 양식으로 시작할까요? (저장하지 않은 변경은 사라집니다)')) return;
    applyPayload({});
    setShowLibraryModal(false);
    setStorageMsg('✓ 새 견적 — 빈 양식으로 시작합니다');
    setTimeout(() => setStorageMsg(null), 3000);
  };

  // 글로벌 키보드 단축키 — Ctrl+K 챗봇 토글 · Ctrl+/ 저장 알림 · ? 도움말 · Esc 모달 닫기
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // 입력 중인 input/textarea에서는 단축키 무시
      const tag = (e.target as HTMLElement | null)?.tagName;
      const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (e.ctrlKey && e.key === 'k') {
        e.preventDefault();
        setChatbotSignal((s) => s + 1);
      } else if (e.ctrlKey && e.key === '/') {
        e.preventDefault();
        setStorageMsg('✓ 자동 저장은 항상 활성 — 800ms 후 자동 반영');
        setTimeout(() => setStorageMsg(null), 2500);
      } else if (!isTyping && e.key === '?') {
        e.preventDefault();
        setForceGuide((s) => !s);
      } else if (e.key === 'Escape') {
        if (showShareModal) setShowShareModal(false);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [showShareModal]);

  const activeChannels: SalesChannel[] = useMemo(
    () =>
      channels
        .filter((c) => c.enabled)
        .map((c) => ({
          code: c.code,
          name: c.name,
          commissionRate: c.commission,
          cardFeeRate: c.cardFee,
          fixedFeeKrw: 0,
        })),
    [channels],
  );

  const channelAnalysis = useMemo(
    () =>
      analyzeChannels({
        perPersonItems: cost.byTier.adult?.perPersonItems ?? 0,
        partySharedTotal: cost.partySharedTotal,
        salePrice,
        channels: activeChannels, // 켜진 채널만 — 0개면 기본 채널로 몰래 대체하지 않는다(감사 F10)
        includeBepRows: true, // 채널별 BEP 인원을 수익표에 별도 행으로 자동 삽입·강조
      }),
    [cost, salePrice, activeChannels],
  );

  const noChannels = activeChannels.length === 0;
  // 정밀 그룹 원가 = Σ(연령별 1인 개별비 × 인원) + 공통비 — 반올림 전 값(감사 F2·F8·F9).
  // 통합 모드는 성인 1구간이라 개별비 × 인원 + 공통비와 같다.
  const groupCostExact = useMemo(
    () => Object.values(cost.byTier).reduce((sum, t) => sum + (t ? t.count * t.perPersonItems : 0), 0) + cost.partySharedTotal,
    [cost],
  );
  // 평균 1인 원가(정밀) — 인원이 0이면 공통비를 나눌 수 없어 계산하지 않는다(감사 F6)
  const avgCostExact = partyTotal > 0 ? groupCostExact / partyTotal : null;
  // 현재 인원으로 수수료율 rate 채널에서 원가를 회수하는 최소 판매가(원, 올림·부동소수 잔차 보정)
  const minSaleFor = (rate: number): number | null => {
    if (avgCostExact === null || rate >= 1) return null;
    const x = avgCostExact / (1 - rate);
    return Math.abs(x - Math.round(x)) < 1e-6 ? Math.round(x) : Math.ceil(x);
  };
  // 켜진 채널 중 수수료(판매+카드)가 가장 높은 채널
  const worstChannel = activeChannels.length > 0
    ? channels.filter((c) => c.enabled).reduce((w, c) => (c.commission + c.cardFee > w.commission + w.cardFee ? c : w))
    : null;

  // 각 채널별 "첫 흑자 도달 인원" — 수익표 cell 강조용 (BEP와 동일하지만 표시 위치 명확)
  const firstProfitablePaxByChannel = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of channelAnalysis.matrix) {
      for (const cell of row.cells) {
        if (cell.profitable && !map.has(cell.channelCode)) {
          map.set(cell.channelCode, row.pax);
        }
      }
    }
    return map;
  }, [channelAnalysis]);

  const itinerary = useMemo(
    () =>
      computeItinerary(
        stops.map((s) => ({
          productName: s.productName,
          latitude: typeof s.latitude === 'number' ? s.latitude : undefined,
          longitude: typeof s.longitude === 'number' ? s.longitude : undefined,
          recommendedStayMin: s.stayMin,
          travelFromPrevMin: typeof s.travelFromPrevMin === 'number' ? s.travelFromPrevMin : undefined,
          dayNumber: s.dayNumber ?? 1,
        })),
      ),
    [stops],
  );

  // 지도 props 안정화 — KakaoMap effect 의존성(onDragEnd·좌표)이 매 렌더 새 참조면
  // 지도를 통째로 재생성해 "나왔다 안 나왔다" 깜빡임 + 렉이 난다. 좌표·이름만 추출해 메모이즈한다.
  const mapStops = useMemo(
    () =>
      stops.map((s) => ({
        productName: s.productName,
        latitude: typeof s.latitude === 'number' ? s.latitude : undefined,
        longitude: typeof s.longitude === 'number' ? s.longitude : undefined,
      })),
    [stops],
  );

  // 총 일자 수 — 박수(nights) + 1, 최소 1
  const totalDays = useMemo(() => Math.max(1, nights + 1), [nights]);

  // 일수보다 큰 일자의 카드는 마지막 날로 옮긴다 — 롱스테이 박수를 줄이고 저장된 경우 등 숨은 카드가 원가에 남지 않게(재검증 잔여)
  useEffect(() => {
    // 롱스테이 박수를 타이핑하는 도중(6박 미만 순간)에는 건드리지 않는다 — R2 재발 방지
    if (productType === 'longstay' && nights < 6) return;
    if (stops.some((st) => (st.dayNumber ?? 1) > totalDays)) {
      setStops((rs) => sortStopsByDay(rs.map((st) => ({ ...st, dayNumber: Math.min(st.dayNumber ?? 1, totalDays) }))));
    }
  }, [totalDays, stops, productType, nights]);

  // 일자별 도착·출발 시각 누적 계산. 일자 바뀔 때 startTime으로 reset, 이동시간 0.
  // 도착시각 고정(arriveFixed)이 있는 카드는 그 시각으로 못박고, 이후 카드는 거기서 누적 재시작.
  const scheduleTimes = useMemo(() => {
    if (stops.length === 0) return [];
    const [hh, mm] = startTime.split(':').map((s) => Number(s) || 0);
    const dayStartMin = (hh % 24) * 60 + (mm % 60);
    let cursor = dayStartMin;
    let prevDay = 0;
    return stops.map((s, i) => {
      const curDay = s.dayNumber ?? 1;
      const dayChanged = curDay !== prevDay;
      if (dayChanged) {
        cursor = dayStartMin; // 일자가 바뀌면 시각 reset
      }
      const moveMin = dayChanged || i === 0 ? 0 : itinerary.legs[i - 1]?.minutes ?? 0;
      // 도착시각 고정 우선 — 유효한 HH:MM이면 누적값을 무시하고 그 시각으로 도착 확정.
      const fixedArrive = parseHHMM(s.arriveFixed);
      const fixed = fixedArrive !== null;
      // 앞 일정 기준 자연 도착 시각 — cursor 갱신 전에 계산(재검증 R1: 갱신 후 계산해 모든 고정 카드에 거짓 경고)
      const natural = cursor + moveMin;
      const arrive = fixed ? fixedArrive : natural;
      const depart = arrive + (s.stayMin || 0);
      // 도착 고정이 앞 일정 기준 도착보다 이르면 일정이 맞지 않음 — 그날 첫 카드는 비교 대상 없음
      const early = fixed && !dayChanged && i > 0 && fixedArrive < natural ? natural : null;
      cursor = depart;
      prevDay = curDay;
      return { arrive, depart, day: curDay, fixed, early };
    });
  }, [stops, startTime, itinerary]);

  // 일자별 실제 소요 = 그날 마지막 출발 − 첫 도착(도착 고정으로 생긴 대기 포함)
  const dayDurations = useMemo(() => {
    const m = new Map<number, { first: number; last: number }>();
    for (const t of scheduleTimes) {
      const e = m.get(t.day);
      if (!e) m.set(t.day, { first: t.arrive, last: t.depart });
      else { e.first = Math.min(e.first, t.arrive); e.last = Math.max(e.last, t.depart); }
    }
    return [...m.values()].map((v) => Math.max(0, v.last - v.first));
  }, [scheduleTimes]);
  const spanTotalMin = dayDurations.reduce((a, b) => a + b, 0);
  const longestDayMin = dayDurations.length > 0 ? Math.max(...dayDurations) : 0;
  const waitTotalMin = Math.max(0, spanTotalMin - itinerary.totalStayMin - itinerary.totalTravelMin);

  // AI 인사이트 (룰 기반)
  const insights = useMemo<Insight[]>(() => {
    const out: Insight[] = [];
    if (partyTotal === 0) {
      out.push({ level: 'info', text: '인원을 입력하시면 몇 명부터 남는지(손익분기)를 바로 계산해 드립니다.' });
    }
    if (stops.length === 0) {
      out.push({ level: 'info', text: '관광 일정을 추가하시면 이동시간과 전체 소요시간을 자동으로 계산해 드립니다.' });
    }
    if (vehicles.length > 0 && partyTotal > 0) {
      if (totalSeats < partyTotal) {
        out.push({
          level: 'critical',
          text: `좌석이 ${partyTotal - totalSeats}석 부족합니다 — 차량을 추가하시거나 인원을 줄여 주세요.`,
        });
      } else {
        out.push({
          level: 'good',
          text: `좌석 충분 — ${totalSeats}석에 ${partyTotal}명, ${seatGap}석 여유가 있습니다.`,
        });
      }
    }
    if (noChannels) {
      // 채널 0개 — 손해 판정 대신 설정 안내(재검증 R4)
      out.push({ level: 'info', text: '켜진 판매 채널이 없습니다 — 판매 채널을 1개 이상 체크하시면 손익을 판정해 드립니다.' });
    } else if (salePrice > 0 && cost.costPerAdult > 0) {
      const bep = channelAnalysis.bep.bestMin;
      // 현재 인원 판정은 실제 예상 이익(정밀 그룹 원가 기준)의 부호로 — 결론 카드와 같은 기준(재검증 F2)
      const bestProfit = partyTotal > 0
        ? Math.max(...channels.filter((c) => c.enabled).map((c) => salePrice * (1 - c.commission - c.cardFee) * partyTotal - groupCostExact))
        : null;
      const adultNote = partyTiered ? '성인 요금 기준 ' : '';
      if (bep === null && (bestProfit === null || bestProfit < -0.5)) {
        out.push({
          level: 'critical',
          text: '지금 가격으로는 몇 명을 모아도 손해입니다 — 판매가를 올리시거나 원가를 줄여 주세요.',
        });
      } else if (bestProfit !== null) {
        if (bestProfit >= -0.5) {
          out.push({
            level: 'good',
            text: `현재 ${partyTotal}명으로 이익이 납니다 — 가장 유리한 채널 기준 예상 이익 ${won(bestProfit)}입니다.`,
          });
        } else if (bep !== null) {
          out.push({
            level: 'warn',
            text: `아직 손해 구간입니다 — ${adultNote}${Math.max(1, bep - partyTotal)}명을 더 모으시면(총 ${Math.max(bep, partyTotal + 1)}명) 흑자가 됩니다.`,
          });
        }
      }
    }
    if (cost.zeroHeadcount && cost.partySharedTotal > 0) {
      out.push({
        level: 'warn',
        text: '인원이 0명이라 차량·가이드 비용이 1인 원가에 아직 나뉘지 않았습니다.',
      });
    }
    if (spanTotalMin > 0) {
      if (longestDayMin > 12 * 60)
        out.push({ level: 'warn', text: `가장 긴 날의 일정이 ${formatMin(longestDayMin)} — 하루 일정으로는 깁니다. 일정을 나누거나 1박 추가를 검토해 주세요.` });
      else if (partyTotal > 0)
        out.push({ level: 'info', text: `전체 일정 ${formatMin(spanTotalMin)} (머무는 시간 ${formatMin(itinerary.totalStayMin)} + 이동 ${formatMin(itinerary.totalTravelMin)}${waitTotalMin > 0 ? ` + 대기 ${formatMin(waitTotalMin)}` : ''})` });
    }
    const reached = channelAnalysis.bep.byChannel.filter((b) => b.breakEvenN !== null);
    if (reached.length >= 2 && salePrice > 0) {
      const best = reached.reduce((a, b) => (a.breakEvenN! < b.breakEvenN! ? a : b));
      const worst = reached.reduce((a, b) => (a.breakEvenN! > b.breakEvenN! ? a : b));
      const bn = channels.find((c) => c.code === best.channelCode)?.name ?? best.channelCode;
      const wn = channels.find((c) => c.code === worst.channelCode)?.name ?? worst.channelCode;
      out.push({
        level: 'info',
        text: `${bn}로 팔면 ${best.breakEvenN}명, ${wn}로 팔면 ${worst.breakEvenN}명부터 흑자입니다(${worst.breakEvenN! - best.breakEvenN!}명 차이).`,
      });
    }
    return out;
  }, [partyTotal, stops.length, vehicles.length, totalSeats, seatGap, salePrice, cost.costPerAdult, cost.zeroHeadcount, cost.partySharedTotal, channelAnalysis, channels, itinerary, noChannels, groupCostExact, partyTiered, spanTotalMin, longestDayMin, waitTotalMin]);

  // ──────────────── 핸들러 ────────────────
  // useCallback으로 안정 참조 고정 — StopCard React.memo와 함께 불필요 재렌더 차단.
  // setStops 함수형 업데이트만 사용하므로 deps 빈 배열([])이 항상 최신 stops를 참조한다.
  const patchStop = useCallback((i: number, p: Partial<StopRow>) =>
    setStops((rs) => rs.map((r, j) => (j === i ? { ...r, ...p } : r))), []);
  // 지도 마커 드래그 종료 — 안정 참조(useCallback)로 KakaoMap 불필요 재생성을 차단한다.
  // setStops 함수형 업데이트만 쓰므로 deps 비워도 항상 최신 stops를 갱신한다.
  const handleMapDragEnd = useCallback((idx: number, lat: number, lng: number) => {
    setStops((rs) =>
      rs.map((r, j) =>
        j === idx ? { ...r, latitude: Number(lat.toFixed(6)), longitude: Number(lng.toFixed(6)) } : r,
      ),
    );
  }, []);
  // 인원 통합↔구분 모드 전환 — 반대 모드 값을 동기화해 partyTotal 오염을 막는다.
  // 통합→구분: 총원을 성인으로 이관(개별값이 모두 0일 때만 덮어쓰기). 구분→통합: 4tier 합을 총원으로.
  const handlePartyModeToggle = (toTiered: boolean) => {
    if (toTiered) {
      if (adult === 0 && youth === 0 && child === 0 && infant === 0) setAdult(totalPax);
      setTotalPax(0);
    } else {
      setTotalPax(adult + youth + child + infant);
      setAdult(0);
      setYouth(0);
      setChild(0);
      setInfant(0);
    }
    setPartyTiered(toTiered);
  };
  const removeStop = useCallback((i: number) => setStops((rs) => rs.filter((_, j) => j !== i)), []);
  const addStop = (t: StopType = 'sight', dayNumber = 1) =>
    setStops((rs) => (rs.length >= MAX_STOPS ? rs : sortStopsByDay([...rs, emptyStop(t, dayNumber)])));
  const resetStops = () => {
    if (stops.length === 0) return;
    if (confirm(`일정 ${stops.length}개를 모두 비우시겠습니까?`)) setStops([]);
  };
  const reorderStops = (from: number, to: number) => {
    if (from === to) return;
    setStops((rs) => {
      if (from < 0 || from >= rs.length || to < 0 || to >= rs.length) return rs;
      const cp = [...rs];
      const targetDay = cp[to].dayNumber ?? 1;
      const [removed] = cp.splice(from, 1);
      // 다른 일자 카드 위에 놓으면 그 일자로 옮긴다(일자 순 정렬과 화면 그룹을 일치)
      cp.splice(to, 0, { ...removed, dayNumber: targetDay });
      return sortStopsByDay(cp);
    });
  };
  const moveStop = useCallback((i: number, dir: -1 | 1) =>
    setStops((rs) => {
      const j = i + dir;
      if (j < 0 || j >= rs.length) return rs;
      // ←→ 이동은 같은 일자 안에서만 — 다른 일자로는 카드를 끌어서 옮긴다
      if ((rs[i].dayNumber ?? 1) !== (rs[j].dayNumber ?? 1)) return rs;
      const cp = [...rs];
      [cp[i], cp[j]] = [cp[j], cp[i]];
      return cp;
    }), []);
  // 차량 패치 — invariant: 실 탑승 최대 인원(maxBoard) ≤ 최대 탑승 인원(capacity)
  // 사용자가 maxBoard 를 capacity 초과로 입력하거나, capacity 를 maxBoard 미만으로 줄이면 자동 클램프
  const patchVehicle = (i: number, p: Partial<VehicleRow>) =>
    setVehicles((rs) =>
      rs.map((r, j) => {
        if (j !== i) return r;
        const next = { ...r, ...p };
        next.maxBoard = Math.max(0, next.maxBoard);
        if (next.capacity > 0 && next.maxBoard > next.capacity) {
          next.maxBoard = next.capacity;
        }
        return next;
      }),
    );
  const patchGuide = (i: number, p: Partial<GuideRow>) =>
    setGuides((rs) => rs.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const patchChannel = (code: string, p: Partial<ChannelState>) =>
    setChannels((rs) => rs.map((c) => (c.code === code ? { ...c, ...p } : c)));
  // 신규 채널 추가 — 사용자 정의 이름·수수료·카드%로 수익표 확장
  const addChannel = () => {
    if (channels.length >= 10) return; // 상한
    const code = `custom-${Date.now()}`;
    setChannels((cs) => [
      ...cs,
      { code, name: `신규 채널 ${cs.length + 1}`, commission: 0, cardFee: 0, enabled: true },
    ]);
  };
  // 채널 삭제 — 최소 1개 유지
  const removeChannel = (code: string) => {
    if (channels.length <= 1) return;
    setChannels((cs) => cs.filter((c) => c.code !== code));
  };

  // Excel/CSV 내보내기 — 일정 요약을 SUBTOTAL 수식 포함해 다운로드.
  // NO 열: =SUBTOTAL(103,$B$2:B2) (필터링 시에도 연번 자동), 합계 행: =SUBTOTAL(9,H2:H{lastRow})
  const exportToExcel = () => {
    if (stops.length === 0) {
      alert('일정 카드를 먼저 추가하세요.');
      return;
    }
    // CSV (Excel 호환). UTF-8 BOM + 따옴표 escape + Formula Injection 방어.
    const escape = (v: string | number) => {
      let s = String(v);
      // CSV Formula Injection 방어 — 사용자 자유입력 문자열이 수식 트리거(= + - @ \t \r)로 시작하면
      // 앞에 작은따옴표를 붙여 텍스트로 강제. 단, 우리가 의도적으로 생성한 =SUBTOTAL 수식과 숫자(number)는 제외.
      if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s) && !s.startsWith('=SUBTOTAL(')) {
        s = `'${s}`;
      }
      s = s.replace(/"/g, '""');
      return /[",\n\r]/.test(s) ? `"${s}"` : s;
    };
    const headers = ['NO', 'Day', '유형', '상품명', '비고', '주소', '도착', '체류시간(분)', '출발', '이동(km)', '이동시간(분)', '1인 가격'];
    const rows: (string | number)[][] = stops.map((s, i) => {
      const meta = STOP_META[s.stopType];
      const time = scheduleTimes[i];
      const leg = i > 0 ? itinerary.legs[i - 1] : null;
      const priceVal = !meta.hasPrice ? 0 : s.tiered ? (s.adultPrice || 0) : (s.unifiedPrice || 0);
      const excelRow = i + 2; // 1-based + 헤더
      return [
        `=SUBTOTAL(103,$B$2:B${excelRow})`,
        s.dayNumber ?? 1,
        meta.label,
        s.productName || '',
        s.note || '',
        s.address || '',
        time ? fmtTime(time.arrive) : '',
        s.stayMin || 0,
        time && s.stayMin > 0 ? fmtTime(time.depart) : '',
        leg && leg.km !== null ? Number(leg.km.toFixed(1)) : 0,
        leg && leg.minutes !== null ? Math.round(leg.minutes) : 0,
        priceVal,
      ];
    });
    const lastRow = stops.length + 1; // 1-based 헤더 포함
    const sumRow: (string | number)[] = [
      '합계',
      '',
      '',
      packageName || '(상품명 미입력)',
      '',
      '',
      '',
      `=SUBTOTAL(9,H2:H${lastRow})`,
      '',
      `=SUBTOTAL(9,J2:J${lastRow})`,
      `=SUBTOTAL(9,K2:K${lastRow})`,
      `=SUBTOTAL(9,L2:L${lastRow})`,
    ];

    const allRows = [headers, ...rows, sumRow];
    const csv = '﻿' + allRows.map((r) => r.map((c) => escape(c)).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeName = (packageName || '투어패키지').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);
    a.href = url;
    a.download = `${safeName}-일정.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // 카카오 모빌리티 API로 실시간 차량 이동시간을 가져와 좌표 있는 미고정 leg.travelFromPrevMin 갱신.
  // auto=true: 좌표 변경 시 자동 호출(백그라운드) — 로딩 표시 없이 간단 토스트만, 대상 없으면 조용히 종료.
  const updateTravelFromKakao = async (auto = false) => {
    if (!auto) { setKakaoLoading(true); setKakaoMsg(null); }
    try {
      // 좌표가 있는 인접 leg만 호출 대상. 단, 고정(travelLocked) 또는 도착시각 고정(arriveFixed) 카드는 제외.
      const targets: { idx: number; payload: { originLat: number; originLng: number; destLat: number; destLng: number } }[] = [];
      let lockedSkipped = 0;
      for (let i = 1; i < stops.length; i++) {
        const a = stops[i - 1];
        const b = stops[i];
        // 일자가 바뀌는 구간(숙박)은 이동이 아니므로 실시간 교통 조회 대상에서 제외
        if ((a.dayNumber ?? 1) !== (b.dayNumber ?? 1)) continue;
        if (
          typeof a.latitude === 'number' && typeof a.longitude === 'number' &&
          typeof b.latitude === 'number' && typeof b.longitude === 'number'
        ) {
          // 고정된 이동시간·도착시각은 실시간 교통 갱신에서 보호 (덮어쓰지 않음)
          if (b.travelLocked || parseHHMM(b.arriveFixed) !== null) {
            lockedSkipped++;
            continue;
          }
          targets.push({
            idx: i,
            payload: {
              originLat: a.latitude,
              originLng: a.longitude,
              destLat: b.latitude,
              destLng: b.longitude,
            },
          });
        }
      }
      if (targets.length === 0) {
        if (!auto) {
          setKakaoMsg({
            ok: false,
            text: lockedSkipped > 0
              ? `실시간 갱신 대상이 없습니다 — 좌표 있는 카드 ${lockedSkipped}건이 모두 고정 상태입니다 (고정 해제 후 시도)`
              : '좌표가 있는 인접 카드가 없습니다 — 일정에 위도·경도 입력 후 시도',
          });
          setKakaoLoading(false);
        }
        return;
      }
      const res = await fetch('/api/route-time', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ legs: targets.map((t) => t.payload) }),
      });
      const json = await res.json();
      if (!json.ok) {
        if (!auto) { setKakaoMsg({ ok: false, text: json.error || `HTTP ${res.status}` }); setKakaoLoading(false); }
        return;
      }
      // 응답을 stops 에 일괄 적용
      setStops((rs) => {
        const cp = [...rs];
        targets.forEach((t, i) => {
          const r = json.results[i];
          if (r && typeof r === 'object' && 'minutes' in r) {
            cp[t.idx] = { ...cp[t.idx], travelFromPrevMin: r.minutes };
          }
        });
        return cp;
      });
      const s = json.summary ?? { succeeded: 0, failed: 0, total: targets.length };
      if (auto) {
        // 자동 반영 — 성공한 구간이 있을 때만 짧은 토스트 (실패·대상없음은 조용히)
        if (s.succeeded > 0) {
          setKakaoMsg({
            ok: s.failed === 0,
            text: `실시간 교통 자동 반영 — ${s.total}개 구간 중 ${s.succeeded}개 갱신${s.failed > 0 ? ` (${s.failed}개 구간은 예상 시간 유지)` : ''}${lockedSkipped > 0 ? ` · 고정 ${lockedSkipped}개 제외` : ''}`,
          });
          setTimeout(() => setKakaoMsg(null), 2800);
        }
      } else {
        setKakaoMsg({
          ok: s.failed === 0,
          text: `실시간 교통 반영 — ${s.total}개 구간 중 ${s.succeeded}개 갱신${s.failed > 0 ? ` (${s.failed}개 구간은 조회되지 않아 예상 시간 유지)` : ''}${lockedSkipped > 0 ? ` · 고정한 ${lockedSkipped}개 구간 제외` : ''}`,
        });
      }
    } catch (e) {
      if (!auto) setKakaoMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    }
    if (!auto) setKakaoLoading(false);
  };

  // 좌표(또는 고정 상태) 변경 시 카카오 실시간 교통 이동시간을 자동 반영 (디바운스 1.5초).
  // travelFromPrevMin 값 변경은 키에 미포함 → 자동 호출 결과가 다시 트리거하지 않아 무한 호출 없음.
  // 고정(🔒)·도착시각 고정 leg는 updateTravelFromKakao 내부에서 제외된다.
  const autoTravelKey = useMemo(
    () => stops.map((s) => `${s.latitude},${s.longitude},${s.travelLocked ? 1 : 0},${s.arriveFixed}`).join('|'),
    [stops],
  );
  useEffect(() => {
    if (!hydrated || stops.length < 2) return;
    const t = setTimeout(() => { void updateTravelFromKakao(true); }, 1500);
    return () => clearTimeout(t);
    // autoTravelKey(좌표·고정) 변경 시에만 자동 호출 — updateTravelFromKakao는 의도적으로 deps 제외
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoTravelKey, hydrated]);

  // 세션 마커 확인 전에는 빌더를 렌더하지 않는다 — 창 닫고 다시 열 때 이전 견적이 노출되는 것 방지.
  if (!sessionChecked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-white text-sm" style={{ color: '#5A6478' }}>
        불러오는 중…
      </div>
    );
  }

  return (
    <div className="min-h-screen" style={{ backgroundColor: PAL.bg, color: PAL.ink }}>
      {/* backdrop-blur 제거 — filter가 자식 fixed 요소(도우미 패널)의 기준(containing block)을
          헤더로 가둬 위치가 깨졌다. 배경은 반투명(rgba 0.95)로 유지해 가독성 확보. */}
      <header className="sticky top-0 z-10 border-b" style={{ borderColor: PAL.line, backgroundColor: PAL.surface }}>
        <div className="mx-auto flex max-w-[1920px] items-center justify-between gap-2 px-3 py-2 sm:gap-4 sm:px-4 sm:py-3 lg:px-6">
          <div className="min-w-0 flex-1">
            <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10px] font-bold tracking-wider" style={{ backgroundColor: PAL.emeraldPale, color: PAL.emerald }}>
              한국 인바운드 · 의사결정 빌더
            </span>
            <h1 className="truncate text-base font-bold tracking-tight sm:mt-1 sm:text-xl">
              투어 <span style={{ color: PAL.rose }}>단가 빌더</span>
              <span className="ml-2 hidden text-xs font-medium sm:inline" style={{ color: PAL.mute }}>
                원가 · 손익분기 · 채널 수익을 한 화면에서
              </span>
            </h1>
          </div>
          <div className="relative flex shrink-0 items-center gap-1.5 text-xs sm:gap-2" style={{ color: PAL.inkSoft }}>
            {/* 미니 통계 — xl 이상에서만 (1280px+) */}
            <div className="hidden xl:flex items-center gap-2">
              <Stat mini label="인원" value={`${partyTotal}명`} />
              <Stat mini label="일정" value={`${stops.length}/${MAX_STOPS}`} />
              <Stat mini label="좌석" value={`${totalSeats}석`} />
            </div>
            {/* 자동 저장 상태 배지 — lg 이상 (1024px+) */}
            <span
              className="hidden lg:inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold tracking-wider no-print"
              style={{
                backgroundColor: saveStatus === 'saved' ? PAL.emeraldPale : saveStatus === 'dirty' ? PAL.amberPale : PAL.line,
                color: saveStatus === 'saved' ? PAL.emerald : saveStatus === 'dirty' ? PAL.amber : PAL.mute,
              }}
              title={
                saveStatus === 'saved'
                  ? '모든 변경이 이 브라우저에 자동 저장됨'
                  : saveStatus === 'dirty'
                  ? '변경 중 — 입력을 멈추면 1초 안에 자동 저장'
                  : '저장 상태 대기'
              }
              aria-live="polite"
            >
              {saveStatus === 'saved' ? '✓ 저장됨' : saveStatus === 'dirty' ? '● 변경 중' : '○ 대기'}
            </span>
            {/* 견적 보관함 빠른 열기 — md 이상 (모바일은 ⋯ 메뉴에서 접근) */}
            <button
              type="button"
              onClick={openLibrary}
              className="hidden md:inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border bg-white px-2.5 text-xs font-bold no-print"
              style={{ borderColor: PAL.line, color: PAL.violet }}
              title="투어패키지 상품 보관함 — 이름 붙여 저장하고 목록에서 불러오기"
              aria-label="투어패키지 상품 보관함 열기"
            >
              📚 상품 보관함
            </button>
            {/* 유휴 1시간·창 닫음 자동 로그아웃 + 슬라이딩 세션 (렌더 없음) */}
            <AuthKeepAlive />
            {/* AI 도우미 — 항상 표시 (자주 사용) */}
            <Chatbot
              openSignal={chatbotSignal}
              context={{
                packageName,
                productType,
                nights,
                partyTotal,
                adult,
                youth,
                child,
                infant,
                partyTiered,
                vehiclesCount: vehicles.length,
                vehicleKinds: vehicles.map((v) => v.kind).filter(Boolean),
                totalSeats,
                guidesCount: guides.length,
                guideLanguages: guides.map((g) => g.language).filter(Boolean),
                stopsCount: stops.length,
                stopTypes: stops.map((s) => s.stopType),
                startTime,
                salePrice,
                channelsActive: channels.filter((c) => c.enabled).length,
                channelNames: channels.filter((c) => c.enabled).map((c) => c.name),
              }}
            />
            {/* 작업 메뉴 (⋯) — 공유·도움말·설치·PDF·Excel·초기화·로그아웃 7종 통합 */}
            <HeaderMenu
              items={[
                {
                  id: 'help',
                  label: '사용법 가이드',
                  icon: '❓',
                  color: PAL.violet,
                  onClick: () => setForceGuide((s) => !s),
                  description: '5단계 빠른 시작 가이드 다시 보기 (단축키 ?)',
                },
                {
                  id: 'share',
                  label: '공유 (URL · QR)',
                  icon: '🔗',
                  color: PAL.teal,
                  onClick: () => setShowShareModal(true),
                  description: '현재 견적을 URL·QR로 공유',
                },
                {
                  id: 'library',
                  label: '투어패키지 상품 보관함',
                  icon: '📚',
                  color: PAL.violet,
                  emphasized: true,
                  onClick: openLibrary,
                  description: '견적을 이름 붙여 저장하고 목록에서 불러오기·삭제 (여러 상품 보관)',
                },
                {
                  id: 'pdf',
                  label: 'PDF · 인쇄',
                  icon: '📄',
                  color: PAL.violet,
                  emphasized: true,
                  onClick: handlePrint,
                  description: '견적서 PDF 저장·인쇄 (지도 포함, A4 세로)',
                },
                {
                  id: 'excel',
                  label: 'Excel · CSV 내보내기',
                  icon: '📊',
                  color: PAL.emerald,
                  emphasized: true,
                  onClick: exportToExcel,
                  description: '일정표 Excel/CSV (NO·합계 SUBTOTAL 수식 포함)',
                },
                {
                  id: 'reset',
                  label: '전체 초기화',
                  icon: '🗑',
                  color: PAL.mute,
                  onClick: () => {
                    if (confirm('저장된 모든 입력값을 삭제하고 빈 패키지로 시작하시겠습니까?')) {
                      clearState();
                      if (typeof window !== 'undefined') window.location.reload();
                    }
                  },
                  description: '저장된 데이터 초기화 + 새로고침',
                },
                {
                  id: 'logout',
                  label: '로그아웃',
                  icon: '🔒',
                  color: PAL.rose,
                  emphasized: true,
                  onClick: async () => {
                    if (!confirm('로그아웃하시겠습니까? 다시 로그인하면 작업 중이던 입력은 비워집니다. 보관이 필요한 견적은 먼저 상품 보관함에 저장해 주세요.')) return;
                    try {
                      await fetch('/api/auth/logout', { method: 'POST' });
                    } catch (err) {
                      // 서버 로그아웃 실패여도 세션 마커를 지워 이 탭은 로그인 화면으로 보낸다(쿠키는 1시간 후 자동 만료)
                      console.warn('[logout] 서버 로그아웃 요청 실패:', err);
                    }
                    if (typeof window !== 'undefined') window.location.href = '/login';
                  },
                  description: '현재 세션 종료 — 로그인 화면으로 이동',
                },
              ]}
              extras={
                <>
                  {/* 메뉴 안에 PWA 설치 통합 (구 PWAInstallPrompt 인라인 대신) */}
                  <div className="mb-1">
                    <PWAInstallPrompt />
                  </div>
                  {/* 모바일에서는 메뉴 안에 미니 통계도 표시 */}
                  <div className="xl:hidden mb-1 grid grid-cols-3 gap-1 text-[10px]" style={{ color: PAL.mute }}>
                    <div className="rounded bg-neutral-50 px-1 py-0.5 dark:bg-neutral-800"><b>{partyTotal}</b>명</div>
                    <div className="rounded bg-neutral-50 px-1 py-0.5 dark:bg-neutral-800">일정 <b>{stops.length}</b></div>
                    <div className="rounded bg-neutral-50 px-1 py-0.5 dark:bg-neutral-800"><b>{totalSeats}</b>석</div>
                  </div>
                </>
              }
            />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1920px] space-y-3 px-3 py-4 sm:space-y-4 sm:px-4 sm:py-5 lg:px-6">
        {/* 첫 진입 친절 가이드 — 5스텝 사용법 + BEP 의미. 닫음 영속 + 헤더 '도움말' 버튼으로 재오픈 */}
        <WelcomeGuide forceOpen={forceGuide} onClose={() => setForceGuide(false)} />
        {/* 입력 유효성 배지 — 누락·이상치 점검 (PDF·Excel·공유 전 사용자 실수 방지) */}
        <ValidationBanner
          ctx={{
            packageName,
            partyTotal,
            vehiclesCount: vehicles.length,
            totalSeats,
            guidesCount: guides.length,
            stopsCount: stops.length,
            salePrice,
          }}
        />

        {/* 공유 모달 — URL + QR */}
        {showShareModal && <ShareModal
          open={showShareModal}
          onClose={() => setShowShareModal(false)}
          payload={{
            packageName, productType, nights, partyTiered, totalPax, adult, youth, child, infant,
            vehicles, guides, stops, startTime, salePrice, channels,
          }}
        />}

        {/* 견적 보관함 — 이름 붙여 저장 + 목록 불러오기·삭제 (구 슬롯 대체) */}
        {showLibraryModal && <LibraryModal
          open={showLibraryModal}
          onClose={() => setShowLibraryModal(false)}
          items={libraryItems}
          currentName={packageName}
          onSave={handleSaveToLibrary}
          onLoad={handleLoadFromLibrary}
          onDelete={handleDeleteFromLibrary}
          onNew={handleNewQuote}
        />}

        {storageMsg && (
          <div
            className="rounded-lg border-l-4 px-3 py-2 text-sm font-semibold"
            style={{ backgroundColor: PAL.emeraldPale, color: PAL.emerald, borderColor: PAL.emerald }}
          >
            {storageMsg} <span className="ml-1 text-xs font-normal" style={{ color: PAL.inkSoft }}>— 자동 저장이 활성화되어 있어 입력 변경 시 즉시 보존됩니다</span>
          </div>
        )}
        {/* 패키지 상품명 */}
        <div className="grid gap-3">
          <div className="rounded-2xl border-2 bg-white p-4" style={{ borderColor: PAL.rose }}>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <SecIcon icon={Package} tone="rose" />
              <label htmlFor="package-name" className="text-base font-bold" style={{ color: PAL.ink }}>
                패키지 상품명
              </label>
              <InfoTip label="패키지 상품명" text="고객과 내부에서 부르는 상품 이름을 입력해 주세요. 견적서(PDF·Excel)와 수익 보고 문장에 그대로 표시됩니다. 예: 서울 시티투어 1일 (경복궁·남산·인사동)" />
              <span className="text-xs font-medium" style={{ color: PAL.mute }}>견적서와 보고서에 표시됩니다</span>
            </div>
            <input
              id="package-name"
              type="text"
              value={packageName}
              onChange={(e) => setPackageName(e.target.value)}
              placeholder="예: 서울 시티투어 1일 풀데이 (경복궁·남산·인사동) — 2026 봄 시즌"
              className="h-12 w-full rounded-lg border bg-white px-3 text-lg font-bold focus:outline-none focus:ring-2"
              style={{ borderColor: PAL.line, color: PAL.ink }}
            />
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Label htmlFor="product-type" className="text-xs font-bold" style={{ color: PAL.inkSoft }}>상품 유형</Label>
              <InfoTip label="상품 유형" text="당일·숙박 여부를 선택해 주세요. 박수가 정해지면 일정이 일자(Day)별로 나뉘어 표시됩니다." />
              <select
                id="product-type"
                aria-label="상품 유형"
                value={productType}
                onChange={(e) => {
                  const v = e.target.value as typeof productType;
                  setProductType(v);
                  // 박수 자동 추론
                  const nightsMap: Record<typeof productType, number> = {
                    '': 0, 'half-day': 0, 'full-day': 0,
                    '2d1n': 1, '3d2n': 2, '4d3n': 3, '5d4n': 4, '6d5n': 5,
                    'longstay': 6,
                  };
                  setNights(nightsMap[v]);
                  // 일자가 줄어들면 기존 stops의 dayNumber 클램프
                  const newTotalDays = Math.max(1, nightsMap[v] + 1);
                  setStops((rs) =>
                    rs.map((s) => ({
                      ...s,
                      dayNumber: Math.min(Math.max(1, s.dayNumber ?? 1), newTotalDays),
                    })),
                  );
                }}
                className="h-9 rounded-full border px-3 text-xs font-bold"
                style={{ borderColor: PAL.line, backgroundColor: PAL.rosePale, color: PAL.rose }}
              >
                <option value="">유형 선택</option>
                <option value="half-day">반일 (4시간)</option>
                <option value="full-day">1일 풀데이</option>
                <option value="2d1n">1박 2일</option>
                <option value="3d2n">2박 3일</option>
                <option value="4d3n">3박 4일</option>
                <option value="5d4n">4박 5일</option>
                <option value="6d5n">5박 6일</option>
                <option value="longstay">롱스테이 (6박+)</option>
              </select>
              {/* 인쇄용 — select는 @media print에서 숨겨지므로 선택된 유형을 텍스트로 병기 (견적서 유형 누락 방지) */}
              <span
                className="hidden print:inline-block rounded-full px-2.5 py-1 text-xs font-black"
                style={{ backgroundColor: PAL.rosePale, color: PAL.rose }}
              >
                {productType ? (PRODUCT_TYPE_LABELS[productType] ?? productType) : ''}
              </span>
              {nights > 0 && (
                <span className="rounded-full px-2.5 py-1 text-xs font-black tabular-nums" style={{ backgroundColor: PAL.violetPale, color: PAL.violet }}>
                  🌙 {nights}박
                </span>
              )}
              {productType === 'longstay' && (
                <input
                  type="number"
                  value={nights}
                  onChange={(e) => setNights(Math.max(0, Math.min(365, Number(e.target.value) || 0)))}
                  onBlur={(e) => {
                    // 입력을 마친 뒤에만 일자 축소 — 타이핑 도중("12"를 치다 "1") 카드 일자가 뭉개지던 문제(재검증 R2)
                    const n = Math.max(6, Math.min(365, Number(e.target.value) || 6));
                    setNights(n);
                    setStops((rs) => sortStopsByDay(rs.map((s) => ({ ...s, dayNumber: Math.min(Math.max(1, s.dayNumber ?? 1), n + 1) }))));
                  }}
                  min={6}
                  max={365}
                  className="h-8 w-20 rounded border bg-white px-2 text-right text-sm font-bold tabular-nums"
                  style={{ borderColor: PAL.line }}
                  aria-label="롱스테이 박수 6~365"
                  title="롱스테이 박수 직접 입력"
                />
              )}
            </div>
          </div>
        </div>

        {/* 큰 stat 5 */}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <BigStat
            label="1인 원가 (성인 기준)"
            value={cost.costPerAdult > 0 ? won(cost.costPerAdult) : '—'}
            tone="ink"
            tooltip="성인 1명에게 드는 비용입니다. 관광·식사·체험 가격 합계에 차량·가이드 비용을 인원으로 나눈 몫을 더한 값이며, 모든 금액은 부가세 포함 기준입니다."
            secondary={
              cost.costPerAdult > 0
                ? `항목 ${won(cost.byTier.adult?.perPersonItems ?? 0)} + 공통 ${won(cost.perPersonShared)} (VAT 포함)`
                : partyTotal === 0
                  ? '인원 입력 시 공통비 자동 분배'
                  : undefined
            }
          />
          {(() => {
            // 켜진 모든 채널이 흑자가 되는 최소 인원 = 채널별 손익분기 중 최댓값(감사 F4 — OTA 코드 고정 제거)
            const beps = channelAnalysis.bep.byChannel.map((b) => b.breakEvenN);
            const allReach = beps.length > 0 && beps.every((n) => n !== null);
            const safe = allReach ? Math.max(...(beps as number[])) : null;
            const unreach = beps.filter((n) => n === null).length;
            return (
              <BigStat
                label="안전 출발 인원"
                value={safe !== null ? `${safe}명` : '—'}
                tone={safe !== null && partyTotal >= safe ? 'emerald' : 'ink'}
                secondary={
                  noChannels
                    ? '판매 채널을 1개 이상 켜 주세요'
                    : salePrice === 0
                      ? '판매가를 입력하시면 자동으로 계산됩니다'
                      : safe !== null
                        ? `켜진 채널 ${beps.length}개 모두 흑자가 되는 인원${partyTotal > 0 ? (partyTotal >= safe ? ` · 현재 ${partyTotal}명 충족` : ` · 현재 ${partyTotal}명, ${safe - partyTotal}명 부족`) : ''}`
                        : `${unreach}개 채널은 지금 판매가로는 인원과 관계없이 적자입니다`
                }
                tooltip="켜진 모든 판매 채널에서 흑자가 되는 최소 인원(채널별 손익분기 인원 중 가장 큰 값)입니다. 이 인원 이상이면 어느 채널로 팔아도 손해가 나지 않습니다."
              />
            );
          })()}
          <BigStat
            label="그룹 공통 원가"
            value={cost.partySharedTotal > 0 ? won(cost.partySharedTotal) : '—'}
            tone="ink"
            tooltip="차량비와 가이드비의 합계(부가세 포함)입니다. 인원과 관계없이 그룹 전체에 한 번 발생하며, 인원으로 나눠 1인 원가에 반영됩니다."
            secondary={
              cost.partySharedTotal > 0 && partyTotal > 0
                ? `÷ ${partyTotal}명 = ${won(cost.partySharedTotal / partyTotal)} / 1인 공통 단가 (VAT 포함)`
                : cost.partySharedTotal > 0
                  ? '※ 인원 입력 후 1인당 공통 단가 산출'
                  : '※ 차량·가이드 입력 시 자동 산출'
            }
          />
          <BigStat
            label="판매가 (1인)"
            value={salePrice > 0 ? won(salePrice) : '—'}
            tone="ink"
            tooltip="고객에게 받는 1인 가격(부가세 포함)입니다. 채널 수수료를 빼기 전 금액이며, 수익표와 손익분기 계산의 기준이 됩니다."
            secondary={
              salePrice > 0 && partyTotal > 0
                ? `× ${partyTotal}명 = ${won(salePrice * partyTotal)} / 판매가 합계 (VAT 포함, 수수료 차감 전)`
                : salePrice > 0
                  ? '※ 인원 입력 후 판매가 합계 자동 산출'
                  : '※ 1인 판매가 입력 시 자동 산출'
            }
          />
          <BigStat
            label="전체 일정 소요"
            value={spanTotalMin > 0 ? formatMin(spanTotalMin) : '—'}
            tone="ink"
            secondary={spanTotalMin > 0 ? `체류 ${formatMin(itinerary.totalStayMin)} + 이동 ${formatMin(itinerary.totalTravelMin)}${waitTotalMin > 0 ? ` + 대기 ${formatMin(waitTotalMin)}` : ''}${dayDurations.length > 1 ? ` · ${dayDurations.length}일 합계` : ''}` : '일정 카드에 체류시간과 장소를 입력하시면 자동 계산됩니다'}
            tooltip="체류시간 + 이동시간 합계. 이동시간은 좌표가 바뀌면 카카오 실시간 교통으로 자동 갱신되고, 조회가 안 되는 구간은 직선거리 기반 추정값을 씁니다."
          />
        </div>

        {/* AI 인사이트 */}
        {insights.length > 0 && (
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                <SecIcon icon={Lightbulb} tone="violet" />
                자동 점검 — 지금 견적에서 확인할 점
                <InfoTip label="자동 분석" text="입력하신 값을 규칙에 따라 점검해 좌석 부족·손익분기 미달·일정 불균형 등 판단에 필요한 신호를 알려 드립니다. 입력을 바꾸시면 즉시 갱신됩니다." />
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="grid gap-1.5 sm:grid-cols-2">
                {insights.map((it, i) => (
                  <li
                    key={i}
                    className="flex items-start gap-2 rounded-md px-3 py-2 text-sm font-medium"
                    style={{
                      backgroundColor:
                        it.level === 'good'
                          ? PAL.emeraldPale
                          : it.level === 'critical'
                            ? PAL.rosePale
                            : it.level === 'warn'
                              ? PAL.amberPale
                              : '#F3F4F6',
                      color:
                        it.level === 'good'
                          ? PAL.emerald
                          : it.level === 'critical'
                            ? PAL.rose
                            : it.level === 'warn'
                              ? PAL.amber
                              : PAL.inkSoft,
                    }}
                  >
                    <span className="font-bold">●</span>
                    <span>{it.text}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}

        {/* 입력 4카드 */}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-12">
          {/* 인원 */}
          <Card className="sm:col-span-1 lg:col-span-3">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                <SecIcon icon={Users} tone="rose" />
                인원
                <InfoTip label="인원" text="'통합'은 전원을 성인 요금으로, '구분'은 성인·청소년·어린이·유아로 나눠 계산합니다(가중치 1.0·0.7·0.5·0)." />
              </CardTitle>
              <ModeToggle off="통합" on="구분" checked={partyTiered} onChange={handlePartyModeToggle} />
            </CardHeader>
            <CardContent>
              {partyTiered ? (
                <div className="grid grid-cols-4 gap-2">
                  <NumField label="성인" value={adult} onChange={setAdult} tooltip="성인(만 19세 이상) 인원입니다. 관광·식사·체험 가격은 성인 요금 그대로(가중치 1.0) 반영됩니다." />
                  <NumField label="청소년" value={youth} onChange={setYouth} tooltip="청소년(만 13~18세) 인원입니다. '연령가중'이 켜진 가격 카드에서는 성인 요금의 70%(가중치 0.7)로 계산됩니다." />
                  <NumField label="어린이" value={child} onChange={setChild} tooltip="어린이(만 4~12세) 인원입니다. '연령가중'이 켜진 가격 카드에서는 성인 요금의 50%(가중치 0.5)로 계산됩니다." />
                  <NumField label="유아" value={infant} onChange={setInfant} tooltip="유아(만 0~3세) 인원입니다. '연령가중'이 켜진 가격 카드에서는 0원으로 계산됩니다." />
                </div>
              ) : (
                <NumField
                  label="총원 (성인 통합)"
                  value={totalPax}
                  onChange={setTotalPax}
                  tooltip="투어에 참가하는 전체 인원을 입력해 주세요. 모두 성인 요금으로 계산되며, 연령별로 나누시려면 오른쪽 위 '구분'을 선택해 주세요."
                />
              )}
            </CardContent>
          </Card>

          {/* 차량 */}
          <Card className="sm:col-span-2 lg:col-span-4">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                <SecIcon icon={Bus} tone="sky" />
                차량 <span className="text-xs font-normal" style={{ color: PAL.mute }}>({vehicles.length}/{MAX_VEHICLES})</span>
                <InfoTip label="차량" text="투어에 투입할 차량을 추가해 주세요. 차량비는 인원과 관계없이 그룹 전체에 한 번 발생하는 공통 비용이며, 인원으로 나눠 1인 원가에 반영됩니다." />
              </CardTitle>
              <AddBtn
                disabled={vehicles.length >= MAX_VEHICLES}
                onClick={() => setVehicles((rs) => [...rs, emptyVehicle()])}
              >
                + 차량
              </AddBtn>
            </CardHeader>
            <CardContent className="space-y-2">
              {vehicles.length === 0 && <Empty>차량을 추가하세요</Empty>}
              {vehicles.map((v, i) => (
                <div key={i} className="rounded-lg border bg-white p-2.5 space-y-1.5" style={{ borderColor: PAL.line }}>
                  <div className="flex gap-1.5">
                    <select
                      value={VEHICLE_KINDS.includes(v.kind) ? v.kind : ''}
                      onChange={(e) => {
                        const kind = e.target.value;
                        // 차종 이름에서 "N인승" 패턴 파싱 → capacity·maxBoard 자동 채움
                        // (예: "카니발 9인승" → 9, "45인승 버스" → 45)
                        const parsed = parseSeats(kind);
                        const patch: Partial<VehicleRow> = { kind };
                        if (parsed !== null) {
                          patch.capacity = parsed;
                          // maxBoard 가 비어있거나(0) 사용자가 미입력 상태면 같이 채움.
                          // 이미 사용자가 직접 값을 넣어둔 경우엔 보존.
                          if (!v.maxBoard || v.maxBoard === 0) {
                            patch.maxBoard = parsed;
                          }
                        }
                        patchVehicle(i, patch);
                      }}
                      className="h-9 flex-1 rounded border bg-white px-2 text-sm font-semibold"
                      style={{ borderColor: PAL.line }}
                      title="차종 선택 시 차종명의 인승 표기를 분석해 '최대 탑승 인원'·'실 탑승 최대 인원'이 자동 채워집니다 (수동 변경 가능)."
                    >
                      <option value="">차종 선택…</option>
                      {VEHICLE_KINDS.map((k) => (
                        <option key={k}>{k}</option>
                      ))}
                    </select>
                    <DeleteBtn label={`차량 ${i + 1}`} onClick={() => setVehicles((rs) => rs.filter((_, j) => j !== i))} />
                  </div>
                  <Input
                    type="text"
                    value={v.kind && !VEHICLE_KINDS.includes(v.kind) ? v.kind : ''}
                    placeholder="또는 직접 입력 (예: 코나 4인승)"
                    onChange={(e) => {
                      const kind = e.target.value;
                      const parsed = parseSeats(kind);
                      const patch: Partial<VehicleRow> = { kind };
                      if (parsed !== null) {
                        patch.capacity = parsed;
                        if (!v.maxBoard || v.maxBoard === 0) {
                          patch.maxBoard = parsed;
                        }
                      }
                      patchVehicle(i, patch);
                    }}
                    className="h-9 text-sm"
                    title="직접 입력한 차종명에 'N인승'이 들어있으면 인원이 자동 채워집니다 (예: '코나 4인승' → 4명)."
                  />
                  <div className="grid grid-cols-2 gap-1.5">
                    <NumField label="좌석 수" value={v.capacity} onChange={(n) => patchVehicle(i, { capacity: n })} small tooltip="차량의 좌석 수입니다(예: 45인승 → 45). 위에서 차종을 선택하시면 자동으로 입력됩니다." />
                    <NumField
                      label="실제 탑승 한도"
                      value={v.maxBoard}
                      onChange={(n) => patchVehicle(i, { maxBoard: Math.min(n, v.capacity > 0 ? v.capacity : n) })}
                      small
                      tooltip={`짐과 안전 여유를 고려한 실제 탑승 한도입니다(예: 45인승 → 40명). 좌석 수(${v.capacity || '?'}명)보다 크게 입력하시면 좌석 수로 자동 조정되며, 좌석 부족 안내에 활용됩니다.`}
                    />
                    <NumField label="1일 차량비" value={v.dailyKrw} onChange={(n) => patchVehicle(i, { dailyKrw: n })} step={50000} small currency tooltip="차량 1대의 하루 비용(기사 팁 포함)을 원 단위로 입력해 주세요. 예: 50만원 → 500000. 차량비 × 운영 일수가 그룹 공통 원가로 반영됩니다." />
                    <NumField label="운영 일수" value={v.days} onChange={(n) => patchVehicle(i, { days: n })} small tooltip="이 차량을 운행하는 일수입니다. 당일 투어는 1로 입력해 주세요." />
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>

          {/* 가이드 */}
          <Card className="sm:col-span-1 lg:col-span-3">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                <SecIcon icon={Languages} tone="violet" />
                가이드 <span className="text-xs font-normal" style={{ color: PAL.mute }}>({guides.length}/{MAX_GUIDES})</span>
                <InfoTip label="가이드" text="동행 가이드를 추가해 주세요. 가이드비도 차량비와 함께 그룹 공통 비용으로 인원에 나눠 반영됩니다." />
              </CardTitle>
              <AddBtn
                disabled={guides.length >= MAX_GUIDES}
                onClick={() => setGuides((rs) => [...rs, emptyGuide()])}
              >
                + 가이드
              </AddBtn>
            </CardHeader>
            <CardContent className="space-y-2">
              {guides.length === 0 && <Empty>가이드를 추가하세요</Empty>}
              {guides.map((g, i) => (
                <div key={i} className="rounded-lg border bg-white p-2.5 space-y-1.5" style={{ borderColor: PAL.line }}>
                  <div className="flex gap-1.5">
                    <select
                      value={LANGUAGES.includes(g.language) ? g.language : ''}
                      onChange={(e) => patchGuide(i, { language: e.target.value })}
                      className="h-9 flex-1 rounded border bg-white px-2 text-sm font-semibold"
                      style={{ borderColor: PAL.line }}
                    >
                      <option value="">언어 선택…</option>
                      {LANGUAGES.map((k) => (
                        <option key={k}>{k}</option>
                      ))}
                    </select>
                    <DeleteBtn label={`가이드 ${i + 1}`} onClick={() => setGuides((rs) => rs.filter((_, j) => j !== i))} />
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <NumField label="1일 가이드비" value={g.dailyKrw} onChange={(n) => patchGuide(i, { dailyKrw: n })} step={10000} small currency tooltip="가이드 1명의 하루 인건비를 원 단위로 입력해 주세요. 예: 20만원 → 200000. 가이드비 × 운영 일수가 그룹 공통 원가로 반영됩니다." />
                    <NumField label="운영 일수" value={g.days} onChange={(n) => patchGuide(i, { days: n })} small tooltip="가이드가 동행하는 일수입니다. 당일 투어는 1로 입력해 주세요." />
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>

          {/* 판매가 */}
          <Card className="sm:col-span-2 lg:col-span-2">
            <CardHeader className="pb-2">
              <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                <SecIcon icon={Tag} tone="rose" />
                패키지 판매가
                <InfoTip label="패키지 판매가" text="고객에게 받는 1인 최종 가격(부가세 포함)입니다. 채널별 수수료는 이 금액에서 자동 차감됩니다." />
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-1.5">
              <NumField
                label="1인 판매가 (VAT 포함)"
                value={salePrice}
                onChange={setSalePrice}
                step={5000}
                tooltip="고객 1명에게 받는 최종 판매가(부가세 포함)를 원 단위로 입력해 주세요. 예: 12만 9천원 → 129000. 채널 수수료는 아래 '판매 채널' 설정에 따라 자동 차감됩니다."
              />
              <p className="text-[10px] leading-relaxed" style={{ color: PAL.mute }}>
                수익표·BEP·수익률 산출의 기준
              </p>
            </CardContent>
          </Card>
        </div>

        {/* 채널 */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                <SecIcon icon={Store} tone="emerald" />
              판매 채널
              <span className="ml-2 text-xs font-normal" style={{ color: PAL.mute }}>
                ({channels.length}/10) · 체크한 채널만 분석에 포함됩니다
              </span>
                <InfoTip label="판매 채널" text="판매 채널과 수수료를 설정합니다. 체크된 채널만 수익표·손익분기 분석에 포함되며, 체크를 해제하면 데이터는 보존된 채 분석에서만 제외됩니다. ×는 채널을 삭제합니다." />
              </CardTitle>
            <AddBtn disabled={channels.length >= 10} onClick={addChannel}>
              + 채널 추가
            </AddBtn>
          </CardHeader>
          <CardContent>
            <div className="grid gap-2 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
              {channels.map((c) => (
                <div
                  key={c.code}
                  className="relative min-w-0 rounded-xl border-2 p-2.5 transition"
                  style={{
                    borderColor: c.enabled ? PAL.emerald : PAL.line,
                    backgroundColor: c.enabled ? PAL.surface : PAL.bg,
                  }}
                >
                  <div className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={c.enabled}
                      onChange={(e) => patchChannel(c.code, { enabled: e.target.checked })}
                      className="h-4 w-4 shrink-0 cursor-pointer"
                      title={c.enabled
                        ? '활성 — 수익표·BEP에 포함됩니다. 체크 해제 시 즉시 분석에서 제외 (데이터는 보존).'
                        : '비활성 — 현재 수익표에서 제외 중. 체크 시 다시 포함됩니다.'}
                      aria-label={`${c.name} 채널 활성화 토글`}
                    />
                    <input
                      type="text"
                      value={c.name}
                      onChange={(e) => patchChannel(c.code, { name: e.target.value })}
                      placeholder="채널명"
                      className="h-9 flex-1 min-w-0 rounded-lg border bg-white px-2 text-base font-bold focus:outline-none focus:ring-1"
                      style={{
                        borderColor: PAL.line,
                        color: c.enabled ? PAL.ink : PAL.mute,
                      }}
                      onFocus={(e) => { e.currentTarget.style.borderColor = PAL.line; }}
                      onBlur={(e) => { e.currentTarget.style.borderColor = 'transparent'; }}
                      title="채널 이름을 직접 편집할 수 있습니다 (예: '자체 모객 (오프라인)' → '국내 여행사 B2B'). 변경 사항은 즉시 수익표·BEP 라벨에 반영됩니다."
                      aria-label="채널 이름"
                    />
                    {channels.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeChannel(c.code)}
                        className="shrink-0 px-1.5 text-base font-black"
                        style={{ color: PAL.rose }}
                        title="이 채널을 영구 삭제 — 수익표·BEP에서 제외됩니다. 잠시 빼두려면 체크박스 해제 사용 권장."
                        aria-label={`${c.name} 채널 삭제`}
                      >
                        ×
                      </button>
                    )}
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1"><Label className="text-xs font-bold" style={{ color: PAL.inkSoft }}>판매수수료 %</Label><InfoTip label="판매수수료" text="채널(여행사·OTA)이 판매가에서 가져가는 비율입니다. 예: 30% → 30. 소수점도 입력하실 수 있습니다." /></div>
                      <PercentInput
                        value={c.commission}
                        onChange={(v) => patchChannel(c.code, { commission: v })}
                        step={1}
                        ariaLabel={`${c.name} 판매수수료 %`}
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1"><Label className="text-xs font-bold" style={{ color: PAL.inkSoft }}>카드 수수료 %</Label><InfoTip label="카드 수수료" text="고객이 카드로 결제할 때 결제대행사가 가져가는 비율입니다. 예: 4.5% → 4.5. 현금 판매 채널은 0으로 두세요." /></div>
                      <PercentInput
                        value={c.cardFee}
                        onChange={(v) => patchChannel(c.code, { cardFee: v })}
                        step={1}
                        ariaLabel={`${c.name} 카드 수수료 %`}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* 관광 일정 (가로) */}
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
            <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                <SecIcon icon={Route} tone="rose" />
              관광 일정
              <span className="ml-2 text-xs font-normal" style={{ color: PAL.mute }}>
                ({stops.length}/{MAX_STOPS}) {totalDays > 1 ? `· ${totalDays}일 패키지 · 일자별 그룹` : '· 색상 버튼으로 유형 추가'}
              </span>
                <InfoTip label="관광 일정" text="출발부터 도착까지 일정을 카드로 추가해 주세요. 카드를 끌어 순서를 바꿀 수 있고, 장소를 검색해 넣으시면 이동시간이 자동 계산됩니다. 2일 이상 상품은 일자별로 묶어 보여 드립니다." />
              </CardTitle>
            <div className="flex flex-wrap items-center gap-1.5">
              <label className="flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs" style={{ borderColor: PAL.line, backgroundColor: PAL.bg }} title="시작 시각 — 각 일자 시작 시각 (일자 바뀔 때 자동 reset)">
                <Clock className="size-3.5" style={{ color: PAL.inkSoft }} strokeWidth={2.4} aria-hidden="true" />
                <span className="font-bold whitespace-nowrap" style={{ color: PAL.inkSoft }}>투어 시작</span>
                <input
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value || '08:00')}
                  className="h-6 w-32 bg-transparent text-sm font-semibold tabular-nums focus:outline-none"
                  style={{ color: PAL.ink }}
                />
              </label>
              {totalDays === 1 && STOP_ORDER.map((t) => (
                <button
                  key={t}
                  type="button"
                  disabled={stops.length >= MAX_STOPS}
                  onClick={() => addStop(t, 1)}
                  className="inline-flex h-8 items-center gap-1 rounded-full px-3 text-xs font-bold disabled:opacity-40"
                  style={{ color: STOP_META[t].color, backgroundColor: STOP_META[t].bg }}
                  title={`${STOP_META[t].label} 카드를 일정 끝에 추가합니다`}
                >
                  {(() => { const I = STOP_ICON[t]; return <I className="size-3.5" strokeWidth={2.4} aria-hidden="true" />; })()}
                  {STOP_META[t].label}
                </button>
              ))}
              <button
                type="button"
                disabled={stops.length < 2 || kakaoLoading}
                onClick={() => void updateTravelFromKakao(false)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border bg-white px-3 text-xs font-bold disabled:opacity-40"
                style={{ borderColor: PAL.violet, color: PAL.violet }}
                title="장소 입력을 마치신 뒤 눌러 주세요. 카카오 모빌리티 실시간 교통 정보로 모든 구간의 이동시간을 다시 계산합니다(좌표 변경 시에는 자동 갱신)."
                aria-busy={kakaoLoading}
              >
                <Bus className={`size-3.5 ${kakaoLoading ? 'animate-pulse' : ''}`} strokeWidth={2.4} aria-hidden="true" />
                {kakaoLoading ? '이동시간 갱신 중…' : '실시간 교통 반영'}
              </button>
              <button
                type="button"
                disabled={stops.length === 0}
                onClick={resetStops}
                className="ml-1 inline-flex h-8 items-center rounded-lg border bg-white px-3 text-xs font-bold disabled:opacity-30"
                style={{ borderColor: '#F5C2C0', color: PAL.red }}
                title="일정 카드를 모두 삭제합니다(삭제 전 확인 창이 열립니다)"
              >
                일정 전체 비우기
              </button>
            </div>
            {kakaoMsg && (
              <div
                className="mt-2 w-full rounded-lg px-3 py-2 text-xs font-semibold"
                style={{
                  backgroundColor: kakaoMsg.ok ? PAL.emeraldPale : PAL.amberPale,
                  color: kakaoMsg.ok ? PAL.emerald : PAL.amber,
                }}
              >
                {kakaoMsg.ok ? '✓ ' : '⚠ '}
                {kakaoMsg.text}
              </div>
            )}
            <p className="mt-2 w-full rounded-xl px-3.5 py-2.5 text-xs leading-relaxed" style={{ backgroundColor: PAL.bg, color: PAL.inkSoft }}>
              <strong style={{ color: PAL.ink }}>시간 계산 안내</strong> — 투어 시작 <strong>{startTime}</strong>부터 카드 순서대로 이동시간과 머무는 시간을 더해 도착·출발 시각을 계산합니다.
              장소를 넣으시면 실시간 교통으로 이동시간이 자동 갱신되며, 카드 사이의 분 칸에 직접 입력하시거나 🔒로 고정하실 수도 있습니다.
            </p>
          </CardHeader>
          <CardContent>
            {totalDays === 1 && stops.length === 0 ? (
              <Empty>위 색상 버튼으로 출발·경유·관광·식사·체험·도착 카드를 추가하세요</Empty>
            ) : (
              <>
              {Array.from({ length: totalDays }, (_, dayIdx) => {
                const day = dayIdx + 1;
                const dayStopsRaw = stops
                  .map((stop, originalIdx) => ({ stop, originalIdx }))
                  .filter((x) => (x.stop.dayNumber ?? 1) === day);
                const dayStops = dayStopsRaw;
                // 일자별 누적 — 첫 도착, 마지막 출발, 이동시간 합, 체류시간 합
                const firstIdx = dayStops[0]?.originalIdx ?? -1;
                const lastIdx = dayStops[dayStops.length - 1]?.originalIdx ?? -1;
                const dayTimes = dayStops.map((x) => scheduleTimes[x.originalIdx]).filter(Boolean);
                // 시간 역행(도착 고정) 상태에서도 상단 합계와 같은 값이 되도록 그날 최소 도착·최대 출발 사용
                const firstArrive = firstIdx >= 0 && dayTimes.length > 0 ? Math.min(...dayTimes.map((t) => t.arrive)) : null;
                const lastDepart = lastIdx >= 0 && dayTimes.length > 0 ? Math.max(...dayTimes.map((t) => t.depart)) : null;
                const dayStayMin = dayStops.reduce((sum, x) => sum + (x.stop.stayMin || 0), 0);
                const dayTravelMin = dayStops.reduce((sum, x, di) => {
                  if (di === 0) return sum; // 일자 첫 stop은 이동 없음
                  const m = itinerary.legs[x.originalIdx - 1]?.minutes;
                  return sum + (typeof m === 'number' ? m : 0);
                }, 0);
                // 그날 실제 소요 = 마지막 출발 − 첫 도착(도착 고정 대기 포함) — 상단 전체 일정과 같은 기준
                const dayTotalMin = firstArrive !== null && lastDepart !== null ? Math.max(0, lastDepart - firstArrive) : dayStayMin + dayTravelMin;
                return (
                  <div key={`day-${day}`} className="mb-4 print-avoid-break">
                    {(totalDays > 1 || dayStops.length > 0) && totalDays > 1 && (
                      <div className="mb-2 rounded-lg px-3 py-2.5" style={{ backgroundColor: PAL.bg, borderLeft: `4px solid ${PAL.rose}` }}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center rounded-full px-3 py-1 text-sm font-black tracking-wide" style={{ backgroundColor: PAL.rose, color: 'white' }}>
                            🗓 Day {day}
                          </span>
                          <span className="text-xs font-bold tabular-nums" style={{ color: PAL.inkSoft }}>
                            {dayStops.length}건 · 시작 {startTime}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1 no-print">
                          {STOP_ORDER.map((t) => (
                            <button
                              key={t}
                              type="button"
                              disabled={stops.length >= MAX_STOPS}
                              onClick={() => addStop(t, day)}
                              className="inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-xs font-bold disabled:opacity-40"
                              style={{ color: STOP_META[t].color, backgroundColor: STOP_META[t].bg }}
                              title={`Day ${day}에 ${STOP_META[t].label} 카드를 추가합니다`}
                            >
                              {(() => { const I = STOP_ICON[t]; return <I className="size-3.5" strokeWidth={2.4} aria-hidden="true" />; })()}
                              {STOP_META[t].label}
                            </button>
                          ))}
                        </div>
                        </div>
                        {/* 일자별 예상시간 — 실제 카카오 실시간 교통 반영분 + 체류시간 누적 */}
                        {dayStops.length > 0 && (
                          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums" style={{ color: PAL.inkSoft }}>
                            <span className="font-bold" style={{ color: PAL.amber }}>
                              ▶ 출발 {firstArrive !== null ? fmtTime(firstArrive) : startTime}
                            </span>
                            <span className="font-semibold" style={{ color: PAL.violet }}>
                              ↻ 이동 누계 {formatMin(dayTravelMin)}
                            </span>
                            <span className="font-semibold" style={{ color: PAL.teal }}>
                              ⏱ 체류 누계 {formatMin(dayStayMin)}
                            </span>
                            <span className="font-bold" style={{ color: PAL.emerald }}>
                              ◀ 예상 종료 {lastDepart !== null ? fmtTime(lastDepart) : '—'}
                            </span>
                            <span className="rounded-full px-2 py-0.5 text-[11px] font-black" style={{ backgroundColor: PAL.rosePale, color: PAL.rose }}>
                              Day {day} 총 {formatMin(dayTotalMin)}
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                    {dayStops.length === 0 ? (
                      <Empty>Day {day}의 일정 — 위 색상 버튼으로 카드를 추가하세요</Empty>
                    ) : (
                    <div className="relative flex gap-3 overflow-x-auto pb-2">
                      {dayStops.map(({ stop: s, originalIdx: i }, idxInDay) => {
                        const leg = idxInDay > 0 ? itinerary.legs[i - 1] : null;
                        const time = scheduleTimes[i] ?? null;
                        return (
                          <div
                            key={i}
                            className="flex items-stretch transition-all"
                            draggable
                            onDragStart={(e) => {
                              const tag = (e.target as HTMLElement).tagName;
                              if (['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(tag)) {
                                e.preventDefault();
                                return;
                              }
                              setDraggingIdx(i);
                              e.dataTransfer.effectAllowed = 'move';
                            }}
                            onDragEnter={() => draggingIdx !== null && draggingIdx !== i && setDragOverIdx(i)}
                            onDragOver={(e) => {
                              if (draggingIdx === null) return;
                              e.preventDefault();
                              e.dataTransfer.dropEffect = 'move';
                            }}
                            onDrop={(e) => {
                              e.preventDefault();
                              if (draggingIdx !== null && draggingIdx !== i) reorderStops(draggingIdx, i);
                              setDraggingIdx(null);
                              setDragOverIdx(null);
                            }}
                            onDragEnd={() => {
                              setDraggingIdx(null);
                              setDragOverIdx(null);
                            }}
                            style={{
                              opacity: draggingIdx === i ? 0.35 : 1,
                              outline: dragOverIdx === i && draggingIdx !== null && draggingIdx !== i ? `3px solid ${PAL.rose}` : undefined,
                              outlineOffset: dragOverIdx === i && draggingIdx !== null && draggingIdx !== i ? '3px' : undefined,
                              borderRadius: dragOverIdx === i ? '1rem' : undefined,
                              cursor: 'grab',
                            }}>
                            {leg && (
                        <div className="flex items-center px-2 text-center text-xs" style={{ color: PAL.mute }}>
                          <div className="flex flex-col items-center gap-1">
                            {/* 이동 구간 — 버스가 화살표 위를 좌→우로 달리는 모션 (reduce 시 자동 정지·인쇄 시 숨김) */}
                            <div className="bus-track no-print" aria-hidden>
                              <span className="bus" style={{ animationDelay: `${(idxInDay % 5) * 0.45}s` }}>🚌</span>
                            </div>
                            <div className="text-2xl font-black" style={{ color: PAL.rose }}>→</div>
                            <div className="text-sm font-bold" style={{ color: PAL.inkSoft }}>
                              {leg.km !== null ? `${leg.km.toFixed(1)}km` : '좌표'}
                            </div>
                            {/* 이동시간 수동 입력 (override) — 빈 값이면 자동 추정 사용. 🔒 고정 시 카카오 실시간 갱신 제외 */}
                            <div className="flex items-center gap-0.5">
                              <input
                                type="number"
                                min={0}
                                step={1}
                                value={typeof s.travelFromPrevMin === 'number' ? s.travelFromPrevMin : ''}
                                placeholder={leg.minutes !== null && typeof s.travelFromPrevMin !== 'number'
                                  ? `${Math.round(leg.minutes)}`
                                  : '?'}
                                onChange={(e) => {
                                  const v = e.target.value;
                                  patchStop(i, { travelFromPrevMin: v === '' ? '' : Math.max(0, Number(v) || 0) });
                                }}
                                className="h-7 w-12 rounded border bg-white text-center text-sm font-bold tabular-nums"
                                style={{
                                  borderColor: s.travelLocked ? PAL.amber : (typeof s.travelFromPrevMin === 'number' ? PAL.rose : PAL.line),
                                  color: s.travelLocked ? PAL.amber : (typeof s.travelFromPrevMin === 'number' ? PAL.rose : PAL.inkSoft),
                                }}
                                aria-label="이동시간 분 직접 입력 — 비우면 자동 추정으로 복귀"
                                title={typeof s.travelFromPrevMin === 'number'
                                  ? '수동 입력값 (직접 입력) — 비우면 자동 추정으로 복귀'
                                  : `자동 추정값: ${leg.minutes !== null ? Math.round(leg.minutes) + '분' : '좌표 필요'}. 실제 차량 시간을 직접 입력하면 우선 적용`}
                              />
                              <span className="text-xs font-semibold">분</span>
                              <button
                                type="button"
                                onClick={() => {
                                  if (!s.travelLocked) {
                                    // 고정 켜기 — 빈 값이면 현재 자동 추정값을 수동값으로 박아 "보이는 값"을 고정
                                    const patch: Partial<StopRow> = { travelLocked: true };
                                    if (typeof s.travelFromPrevMin !== 'number' && leg.minutes !== null) {
                                      patch.travelFromPrevMin = Math.round(leg.minutes);
                                    }
                                    patchStop(i, patch);
                                  } else {
                                    patchStop(i, { travelLocked: false });
                                  }
                                }}
                                className="ml-0.5 flex h-7 w-7 items-center justify-center rounded border text-xs leading-none"
                                style={{
                                  borderColor: s.travelLocked ? PAL.amber : PAL.line,
                                  backgroundColor: s.travelLocked ? PAL.amberPale : 'white',
                                  color: s.travelLocked ? PAL.amber : PAL.mute,
                                }}
                                title={s.travelLocked
                                  ? '이동시간 고정됨 — 카카오 실시간 교통 갱신에서 제외. 클릭하면 실시간 반영으로 전환'
                                  : parseHHMM(s.arriveFixed) !== null
                                    ? '도착시각 고정 — 이 카드는 도착시각이 고정되어 있어 카카오 갱신 제외 대상입니다. 클릭하면 이동시간도 고정'
                                    : '실시간 — 카카오 교통 갱신 대상. 클릭하면 현재 값으로 고정'}
                                aria-label={s.travelLocked ? '이동시간 고정 해제' : '이동시간 고정'}
                                aria-pressed={s.travelLocked}
                              >
                                {s.travelLocked ? '🔒' : '⟳'}
                              </button>
                            </div>
                            {time && (
                              <div
                                className="text-sm font-black tabular-nums"
                                style={{ color: time.fixed ? PAL.amber : PAL.rose }}
                                title={time.fixed ? '도착시각 고정됨 (누적 계산 무시)' : undefined}
                              >
                                {time.fixed && '🔒'}{fmtTime(time.arrive)}
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                      <StopCard
                        idx={i}
                        total={stops.length}
                        stop={s}
                        schedule={time}
                        onPatch={patchStop}
                        onMove={moveStop}
                        onRemove={removeStop}
                      />
                    </div>
                  );
                })}
              </div>
                    )}
                  </div>
                );
              })}
              <div
                className="mt-3 rounded-xl border-2 border-dashed p-3"
                style={{ borderColor: PAL.rose, backgroundColor: 'rgba(183, 53, 100, 0.04)' }}
              >
                <div className="flex flex-wrap items-baseline justify-between gap-3 text-sm">
                  <div className="flex items-baseline gap-2">
                    <span className="font-bold" style={{ color: PAL.inkSoft }}>
                      관광·식사·체험 1인 개별 합계
                    </span>
                    <span className="text-2xl font-black tabular-nums" style={{ color: PAL.rose }}>
                      {won(cost.byTier.adult?.perPersonItems ?? 0)}
                    </span>
                    <span className="text-xs font-semibold" style={{ color: PAL.mute }}>
                      ({stops.filter((s) => STOP_META[s.stopType].hasPrice).length}개 항목 합산)
                    </span>
                  </div>
                  <div className="text-sm font-semibold tabular-nums" style={{ color: PAL.inkSoft }}>
                    개별 {won(cost.byTier.adult?.perPersonItems ?? 0)}
                    <span className="mx-1.5 font-bold" style={{ color: PAL.mute }}>+</span>
                    공통 (차량+가이드 ÷ {cost.nTotal || '인원'}명) {won(cost.perPersonShared)}
                    <span className="mx-1.5 font-bold" style={{ color: PAL.mute }}>=</span>
                    <span className="font-black text-lg" style={{ color: PAL.ink }}>
                      1인 원가 {won(cost.costPerAdult)}
                    </span>
                  </div>
                </div>
                {salePrice > 0 && cost.costPerAdult > 0 && channelAnalysis.bep.bestMin && (
                  <div
                    className="mt-3 border-t pt-2.5 text-sm font-semibold tabular-nums"
                    style={{ borderColor: PAL.line, color: PAL.inkSoft }}
                  >
                    판매가 <span className="font-black text-base" style={{ color: PAL.violet }}>{won(salePrice)}</span> 기준 —
                    <span className="mx-1 font-black text-base" style={{ color: PAL.emerald }}>
                      {channelAnalysis.bep.bestMin}명부터 수익 발생 (최선 채널)
                    </span>
                  </div>
                )}
              </div>

              {/* 일정 결과보고 — 카드별 번호·시각·체류·이동·가격 요약표 */}
              <div className="mt-3 rounded-xl border bg-white p-4" style={{ borderColor: PAL.line }}>
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-black tracking-wider" style={{ backgroundColor: PAL.rosePale, color: PAL.rose }}>
                    📋 일정 결과보고
                  </span>
                  <span className="text-xs font-semibold" style={{ color: PAL.mute }}>
                    — 카드별 도착·체류·출발·이동·가격 요약 (시작 {startTime} 기준)
                  </span>
                </div>
                {/* 모바일(<sm): 표 대신 카드 목록 — 390px 폭에서 표 오른쪽(시각·이동·가격)이 잘리던 문제(2026-12 실측) */}
                <ol className="space-y-2 sm:hidden">
                  {stops.map((s, i) => {
                    const meta = STOP_META[s.stopType];
                    const time = scheduleTimes[i];
                    const leg = i > 0 ? itinerary.legs[i - 1] : null;
                    const price = !meta.hasPrice ? null : s.tiered ? s.adultPrice || 0 : s.unifiedPrice || 0;
                    return (
                      <li key={i} className="rounded-xl border p-3" style={{ borderColor: PAL.line }}>
                        <div className="flex items-center gap-2">
                          <span className="text-lg font-black" style={{ color: meta.color }}>{circleNum(i + 1)}</span>
                          <span className="rounded-full px-2 py-0.5 text-xs font-black" style={{ backgroundColor: meta.bg, color: meta.color }}>{meta.label}</span>
                          <span className="min-w-0 flex-1 truncate text-sm font-bold" style={{ color: PAL.ink }}>{s.productName || '(이름 미입력)'}</span>
                          {price !== null && <span className="text-sm font-bold tabular-nums" style={{ color: PAL.ink }}>{won(price)}</span>}
                        </div>
                        <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs tabular-nums" style={{ color: PAL.inkSoft }}>
                          {time && <span><strong style={{ color: PAL.ink }}>{fmtTime(time.arrive)}</strong> 도착{s.stayMin > 0 && <> → {fmtTime(time.depart)} 출발</>}</span>}
                          {s.stayMin > 0 && <span>체류 {s.stayMin}분</span>}
                          {i === 0 ? <span>시작</span> : leg?.overnight ? <span style={{ color: PAL.sky }}>Day {s.dayNumber ?? 1} 시작</span> : leg && leg.minutes !== null ? <span>이동 {leg.km !== null ? `${leg.km.toFixed(1)}km · ` : ''}{formatMin(leg.minutes)}</span> : null}
                        </div>
                      </li>
                    );
                  })}
                  <li className="rounded-xl p-3 text-sm font-bold tabular-nums" style={{ backgroundColor: PAL.bg, color: PAL.ink }}>
                    합계 — 체류 {formatMin(itinerary.totalStayMin)} · 이동 {formatMin(itinerary.totalTravelMin)} · 1인 개별 {won(cost.byTier.adult?.perPersonItems ?? 0)}
                  </li>
                </ol>
                <div className="hidden overflow-x-auto sm:block">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b-2 text-left text-xs font-black tracking-wide" style={{ borderColor: PAL.rose, color: PAL.inkSoft }}>
                        <th className="py-2 pr-2 text-center">#</th>
                        <th className="py-2 pr-2">유형</th>
                        <th className="py-2 pr-2">상품명 / 비고</th>
                        <th className="py-2 pr-2 text-right">도착</th>
                        <th className="py-2 pr-2 text-right" style={{ color: PAL.teal }}>⏱ 체류시간</th>
                        <th className="py-2 pr-2 text-right">출발</th>
                        <th className="py-2 pr-2 text-right">이동 (직전 → 현재)</th>
                        <th className="py-2 pr-2 text-right">1인 가격</th>
                      </tr>
                    </thead>
                    <tbody>
                      {stops.map((s, i) => {
                        const meta = STOP_META[s.stopType];
                        const time = scheduleTimes[i];
                        const leg = i > 0 ? itinerary.legs[i - 1] : null;
                        const priceDisplay = !meta.hasPrice
                          ? '—'
                          : s.tiered
                            ? `₩${(s.adultPrice || 0).toLocaleString('ko-KR')}`
                            : `₩${(s.unifiedPrice || 0).toLocaleString('ko-KR')}`;
                        return (
                          <tr key={i} className="border-b" style={{ borderColor: '#EEF0F5' }}>
                            <td className="py-2 pr-2 text-center">
                              <span className="text-xl font-black" style={{ color: meta.color }}>
                                {circleNum(i + 1)}
                              </span>
                            </td>
                            <td className="py-2 pr-2">
                              <span className="inline-flex items-center rounded-full px-2 py-0.5 text-xs font-black" style={{ backgroundColor: meta.bg, color: meta.color }}>
                                {meta.label}
                              </span>
                            </td>
                            <td className="py-2 pr-2 text-sm font-bold" style={{ color: PAL.ink }}>
                              {s.productName || <span className="font-normal" style={{ color: PAL.mute }}>(상품명 미입력)</span>}
                              {s.note && (
                                <span className="ml-1.5 text-xs font-normal" style={{ color: PAL.mute }}>· {s.note}</span>
                              )}
                              {s.address && (
                                <div className="mt-0.5 truncate text-xs font-normal" style={{ color: PAL.mute, maxWidth: '24em' }}>
                                  📍 {s.address}
                                </div>
                              )}
                            </td>
                            <td className="py-2 pr-2 text-right text-sm font-black tabular-nums" style={{ color: PAL.rose }}>
                              {time ? fmtTime(time.arrive) : '—'}
                            </td>
                            <td className="py-2 pr-2 text-right text-sm font-black tabular-nums" style={{ color: PAL.teal, backgroundColor: s.stayMin > 0 ? PAL.tealPale : undefined }}>
                              {s.stayMin > 0 ? `${s.stayMin}분` : '—'}
                            </td>
                            <td className="py-2 pr-2 text-right text-sm font-black tabular-nums" style={{ color: PAL.violet }}>
                              {time && s.stayMin > 0 ? fmtTime(time.depart) : '—'}
                            </td>
                            <td className="py-2 pr-2 text-right text-xs tabular-nums font-semibold" style={{ color: PAL.mute }}>
                              {i === 0
                                ? <span style={{ color: PAL.amber }}>🏁 시작</span>
                                : leg?.overnight
                                  ? <span style={{ color: PAL.sky }}>Day {s.dayNumber ?? 1} 시작 (숙박 후)</span>
                                : leg && leg.km !== null && leg.minutes !== null
                                  ? <>
                                      {leg.km.toFixed(1)}km · {formatMin(leg.minutes)}
                                      {typeof s.travelFromPrevMin === 'number' && (
                                        <span className="ml-1 inline-block rounded px-1 py-0.5 text-[10px] font-black" style={{ backgroundColor: PAL.violetPale, color: PAL.violet }} title="직접 입력하셨거나 실시간 교통으로 갱신된 값입니다(비우면 거리 기준 예상값으로 돌아갑니다)">
                                          확정값
                                        </span>
                                      )}
                                    </>
                                  : '좌표 입력 시'}
                            </td>
                            <td className="py-2 pr-2 text-right text-sm tabular-nums font-bold" style={{ color: meta.hasPrice ? PAL.ink : PAL.mute }}>
                              {priceDisplay}
                            </td>
                          </tr>
                        );
                      })}
                      <tr className="border-t-2 bg-rose-50/30" style={{ borderColor: PAL.rose }}>
                        <td colSpan={3} className="py-2.5 pr-2 text-right text-sm font-black" style={{ color: PAL.inkSoft }}>
                          합계
                        </td>
                        <td className="py-2.5 pr-2 text-right text-xs font-bold" style={{ color: PAL.mute }}>
                          {stops.length > 0 && scheduleTimes[0] ? fmtTime(scheduleTimes[0].arrive) : '—'}
                        </td>
                        <td className="py-2.5 pr-2 text-right text-sm font-black tabular-nums" style={{ color: PAL.teal, backgroundColor: PAL.tealPale }}>
                          {formatMin(itinerary.totalStayMin)}
                        </td>
                        <td className="py-2.5 pr-2 text-right text-xs font-bold" style={{ color: PAL.mute }}>
                          {stops.length > 0 && scheduleTimes[stops.length - 1] ? fmtTime(scheduleTimes[stops.length - 1].depart) : '—'}
                        </td>
                        <td className="py-2.5 pr-2 text-right text-sm font-black tabular-nums" style={{ color: PAL.violet }}>
                          {formatMin(itinerary.totalTravelMin)}
                        </td>
                        <td className="py-2.5 pr-2 text-right text-sm font-black tabular-nums" style={{ color: PAL.rose }}>
                          {won(cost.byTier.adult?.perPersonItems ?? 0)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs font-semibold tabular-nums" style={{ color: PAL.inkSoft }}>
                  <span>📍 좌표 입력 카드 {stops.filter((s) => typeof s.latitude === 'number' && typeof s.longitude === 'number').length}/{stops.length}건</span>
                  <span>💰 유료 카드 {stops.filter((s) => STOP_META[s.stopType].hasPrice).length}건</span>
                  <span>⏱ 총 소요 <strong style={{ color: PAL.rose }}>{formatMin(spanTotalMin)}</strong> (체류시간 <strong style={{ color: PAL.teal }}>{formatMin(itinerary.totalStayMin)}</strong> + 이동시간 <strong style={{ color: PAL.violet }}>{formatMin(itinerary.totalTravelMin)}</strong>{waitTotalMin > 0 && <> + 대기 <strong>{formatMin(waitTotalMin)}</strong></>})</span>
                </div>
              </div>
              </>
            )}
          </CardContent>
        </Card>

        {/* 지도 — 인쇄 시 카카오 타일은 print 캡처가 안 되므로, html2canvas로 뜬 이미지(printMapSrc)를 대신 출력 */}
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
            <CardTitle className="flex flex-wrap items-center gap-2 text-base">
              <SecIcon icon={MapIcon} tone="sky" />
              <span>지도</span>
              <InfoTip label="지도" text="장소가 입력된 일정을 순서 번호 마커로 표시합니다. 마커를 끌어 놓으시면 위치가 정밀하게 조정되어 자동 저장됩니다. 가로형은 동선 확인에, 정사각형은 남북으로 긴 일정 확인에 적합합니다." />
              <span className="text-xs font-medium" style={{ color: PAL.mute }}>장소가 입력된 일정만 순서대로 표시됩니다</span>
            </CardTitle>
            <div className="no-print inline-flex items-center overflow-hidden rounded-full border" style={{ borderColor: PAL.line }} role="group" aria-label="지도 크기 선택">
              <button
                type="button"
                onClick={() => setMapShape('wide')}
                className="px-3 py-1 text-xs font-black transition"
                style={{
                  backgroundColor: mapShape === 'wide' ? PAL.rose : 'white',
                  color: mapShape === 'wide' ? 'white' : PAL.mute,
                }}
                title="가로 길게 — 동선·경로 한눈에 보기"
              >
                ▭ 가로형
              </button>
              <button
                type="button"
                onClick={() => setMapShape('square')}
                className="px-3 py-1 text-xs font-black transition"
                style={{
                  backgroundColor: mapShape === 'square' ? PAL.rose : 'white',
                  color: mapShape === 'square' ? 'white' : PAL.mute,
                  borderLeft: `1px solid ${PAL.line}`,
                }}
                title="정사각형 — 남북 거리 큰 일정 보기"
              >
                ▢ 정사각형
              </button>
            </div>
          </CardHeader>
          <CardContent>
            {/* 드래그 안내 — 마커를 직접 이동해 좌표를 정밀 조정 */}
            <div
              className="no-print mb-2 flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-xs"
              style={{ backgroundColor: PAL.bg, color: PAL.inkSoft }}
            >
              <span className="font-bold" style={{ color: PAL.ink }}>위치 조정</span>
              <span className="font-medium">
                — 번호 마커를 끌어 원하는 곳에 놓으시면 위치가 바로 저장되고 이동시간도 다시 계산됩니다.
              </span>
            </div>
            {/* 라이브 지도 — 화면 전용(인쇄 시 숨김), html2canvas 캡처 대상 */}
            {/* overflow-hidden — 카카오 지도 타일·경로 SVG가 지도 밖으로 그려져 문서 폭이 2,168px로 늘던 문제 차단(2026-12 실측) */}
            <div ref={mapCaptureRef} className="relative overflow-hidden rounded-2xl print:hidden">
              <KakaoMap shape={mapShape} stops={mapStops} onDragEnd={handleMapDragEnd} />
            </div>
            {/* 인쇄용 지도 이미지 — 화면 숨김, 인쇄 시 표시 (html2canvas 캡처 결과) */}
            {printMapSrc && (
              <img
                src={printMapSrc}
                alt="일정 지도 (인쇄용)"
                className="hidden w-full rounded-2xl border print:block"
                style={{ borderColor: PAL.line }}
              />
            )}
          </CardContent>
        </Card>

        {/* 손익 결과 — 결론 → 채널별 흑자 인원 → 수익표 → 상세 분석 */}
        <div className="grid gap-3 md:grid-cols-12">
          <Card className="md:col-span-12">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="inline-flex items-center gap-2">
                    <SecIcon icon={Grid3x3} tone="violet" />
                    손익 결과 · 인원별 채널 수익표
                    <InfoTip label="수익표" text="행은 인원(5명 단위), 열은 켜진 판매 채널입니다. 각 칸에는 그 인원으로 운영할 때의 총 수익과 1인 순수익이 표시됩니다. 초록은 흑자, 빨강은 손실이며, 🎯 행은 손익분기 인원, ⭐ 칸은 채널별 첫 흑자 지점입니다." />
                  </span>
                  <span className="inline-flex items-center gap-2 rounded-full bg-white px-2.5 py-0.5 text-xs font-bold ring-1 tabular-nums" style={{ color: PAL.violet, boxShadow: `inset 0 0 0 1px ${PAL.line}` }}>
                    판매가 {won(salePrice)} 기준
                  </span>
                  <span className="inline-flex items-center gap-2 rounded-full bg-white px-2.5 py-0.5 text-xs font-bold ring-1" style={{ color: PAL.emerald, boxShadow: `inset 0 0 0 1px ${PAL.line}` }}>
                    각 셀 = N명 총 수익 · 1인 순수익
                  </span>
                </div>
              </CardTitle>
            </CardHeader>
            <CardContent>
              {/* 켜진 채널 0개 — 기본 채널로 대체하지 않고 안내만(감사 F10) */}
              {noChannels ? (
                <Empty>켜진 판매 채널이 없습니다. 위 ‘판매 채널’에서 1개 이상 체크해 주시면 손익 결과를 계산해 드립니다.</Empty>
              ) : (
              <>
              {/* 산식 안내 — 사용자가 셀 수치를 직접 검증 가능하도록 산출 과정 명시 */}
              {salePrice > 0 && cost.costPerAdult > 0 && (
                <div className="mb-5 space-y-3">
                  <VerdictSummary
                    salePrice={salePrice}
                    groupCost={groupCostExact}
                    avgCost={avgCostExact}
                    partyTotal={partyTotal}
                    channels={channels.filter((c) => c.enabled)}
                    bepByChannel={channelAnalysis.bep.byChannel}
                    tiered={partyTiered}
                  />
                  <div className="flex items-center gap-1 pt-1 text-sm font-bold" style={{ color: PAL.ink }}>
                    채널별 흑자 시작 인원
                    <InfoTip label="채널별 흑자 시작 인원" text="채널마다 수수료가 달라 흑자가 시작되는 인원도 다릅니다. 계산식은 차량·가이드 공통비 ÷ (수수료 차감 후 1인 수령액 − 1인 개별 원가)를 올림한 값입니다." />
                  </div>
                  <div className="grid gap-2 sm:grid-cols-3">
                    {channelAnalysis.bep.byChannel.map((b) => {
                      const ch = channels.find((c) => c.code === b.channelCode);
                      // 현재 인원 판정 = 이 채널의 실제 예상 이익(정밀 그룹 원가) 부호 — 결론 카드와 같은 기준(재검증 F2 잔여)
                      const nowProfit = ch && partyTotal > 0 ? salePrice * (1 - ch.commission - ch.cardFee) * partyTotal - groupCostExact : null;
                      const reachable = nowProfit !== null && nowProfit >= -0.5;
                      return (
                        <div
                          key={b.channelCode}
                          className="rounded-xl border-2 bg-white p-3"
                          style={{ borderColor: b.breakEvenN === null ? PAL.redPale : reachable ? PAL.emerald : PAL.line }}
                        >
                          <div className="text-sm font-bold" style={{ color: PAL.inkSoft }}>
                            {ch?.name}
                          </div>
                          <div className="text-xs tabular-nums" style={{ color: PAL.mute }}>
                            수수료 {((ch?.commission ?? 0) * 100).toFixed(1).replace(/\.0$/, '')}%{(ch?.cardFee ?? 0) > 0 ? ` · 카드 ${((ch?.cardFee ?? 0) * 100).toFixed(1).replace(/\.0$/, '')}%` : ''}
                          </div>
                          <div className="mt-2 flex items-baseline gap-1.5">
                            <span
                              className="text-4xl font-black tabular-nums"
                              style={{ color: b.breakEvenN !== null ? PAL.ink : PAL.red }}
                            >
                              {b.breakEvenN ?? '—'}
                            </span>
                            <span
                              className="text-base font-bold"
                              style={{ color: b.breakEvenN !== null ? PAL.inkSoft : PAL.red }}
                            >
                              {b.breakEvenN !== null ? '명부터 흑자' : '이 가격으로는 흑자 불가'}{partyTiered && <span className="ml-1 text-xs font-medium" style={{ color: PAL.mute }}>(성인 요금 기준)</span>}
                            </span>
                          </div>
                          {nowProfit !== null && (
                            <div className="mt-2 text-sm font-bold tabular-nums" style={{ color: reachable ? PAL.emerald : PAL.amber }}>
                              {reachable
                                ? `✓ 현재 ${partyTotal}명 — 흑자 (예상 ${won(nowProfit)})`
                                : `현재 ${partyTotal}명 — 손해 (예상 ${won(nowProfit)})${b.breakEvenN !== null && b.breakEvenN > partyTotal ? ` · ${b.breakEvenN - partyTotal}명 더 필요` : ''}`}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
              <p className="mb-2 rounded-xl px-4 py-3 text-sm leading-relaxed" style={{ backgroundColor: PAL.bg, color: PAL.inkSoft }}>
                <strong style={{ color: PAL.ink }}>표 읽는 법</strong> — 왼쪽 인원으로 각 채널에서 팔았을 때 <strong style={{ color: PAL.emerald }}>초록은 남는 돈</strong>, <strong style={{ color: PAL.red }}>빨강은 손해</strong>입니다. 칸 아래 작은 숫자는 1명당 남는 돈이고, <strong>🎯</strong> 줄이 손해를 벗어나는 인원입니다.{partyTiered && ' 구분 인원 모드에서도 이 표와 손익분기 인원은 전원 성인 요금 기준(보수적)으로 계산합니다. 현재 인원의 실제 이익은 위 결론 카드를 확인해 주세요.'}
              </p>
              <details className="mb-3 rounded-xl border px-4 py-2" style={{ borderColor: PAL.line }}>
                <summary className="cursor-pointer py-1 text-xs font-bold" style={{ color: PAL.violet }}>
                  계산 방식 자세히 보기
                </summary>
                <div className="grid gap-2 text-xs leading-relaxed sm:grid-cols-2" style={{ color: PAL.inkSoft }}>
                  <div className="space-y-1 rounded-lg bg-white p-2.5 border" style={{ borderColor: PAL.line }}>
                    <div className="font-black" style={{ color: PAL.emerald }}>① 수수료 뺀 판매가 합계 (매출)</div>
                    <div className="tabular-nums">
                      판매가 <strong>{won(salePrice)}</strong> × (1 − 수수료 − 카드%) = 채널 수령가 / 1인
                    </div>
                    <div className="tabular-nums" style={{ color: PAL.mute }}>
                      예: 판매가 ₩200,000 × (1 − 30%) = 수령가 ₩140,000 → N명 × ₩140,000
                    </div>
                  </div>
                  <div className="space-y-1 rounded-lg bg-white p-2.5 border" style={{ borderColor: PAL.line }}>
                    <div className="font-black" style={{ color: PAL.rose }}>② 총 원가 합계</div>
                    <div className="tabular-nums">
                      N × 1인 단가 <strong>{won(cost.byTier.adult?.perPersonItems ?? 0)}</strong> + 차량·가이드 <strong>{won(cost.partySharedTotal)}</strong>
                    </div>
                    <div className="tabular-nums" style={{ color: PAL.mute }}>
                      개인 비용은 각자 × N + 그룹 공통은 1회만
                    </div>
                  </div>
                  <div className="sm:col-span-2 rounded-lg p-2.5 border-2 tabular-nums text-sm" style={{ borderColor: PAL.violet, backgroundColor: 'white' }}>
                    <span className="font-black" style={{ color: PAL.violet }}>③ 채널 총 수익 = ① − ②</span>
                    <span className="ml-2 font-bold" style={{ color: PAL.inkSoft }}>
                      = N × [채널 수령가 − 1인 단가] − (차량+가이드)
                    </span>
                    <span className="ml-2 text-xs font-semibold" style={{ color: PAL.mute }}>
                      → 수익표 각 셀에 채널별 N명 총 수익(₩) + 1인 순수익(₩) 표시. 0 이상 첫 행 = <strong style={{ color: PAL.rose }}>BEP</strong> 🎯
                    </span>
                  </div>
                </div>
              </details>
              {(salePrice <= 0 || cost.costPerAdult <= 0) && (
                <Empty>
                  {salePrice <= 0 ? '1인 판매가' : '일정 카드 가격 또는 차량·가이드 비용'}을 입력하면 인원별·채널별 수익표가 여기에 나타납니다.
                </Empty>
              )}
              {/* 모바일 (< lg): 카드 적층 뷰 */}
              <div className={`lg:hidden space-y-2 ${salePrice <= 0 || cost.costPerAdult <= 0 ? 'hidden' : ''}`}>
                {channelAnalysis.matrix.map((row) => {
                  const isBepRow = (row.bepFor?.length ?? 0) > 0;
                  return (
                    <div
                      key={`m-${row.pax}`}
                      className="rounded-xl border-2 p-3"
                      style={{
                        borderColor: isBepRow ? PAL.rose : PAL.line,
                        backgroundColor: isBepRow ? PAL.bg : 'white',
                      }}
                    >
                      <div className="mb-2 flex items-baseline justify-between">
                        <div className="flex items-baseline gap-1.5">
                          <span className="text-2xl font-black tabular-nums">{row.pax}명</span>
                          {isBepRow && (
                            <span className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-black tracking-wide" style={{ backgroundColor: PAL.ink, color: 'white' }}>
                              🎯 손익분기
                            </span>
                          )}
                        </div>
                        <span className="text-sm font-bold tabular-nums" style={{ color: PAL.inkSoft }}>
                          1인 원가 {won(row.costPerAdult)}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 md:grid-cols-4">
                        {row.cells.map((cell) => {
                          const ch = channels.find((c) => c.code === cell.channelCode);
                          const isFirstProfit =
                            cell.profitable && firstProfitablePaxByChannel.get(cell.channelCode) === row.pax;
                          // 1인 순수익(₩) = 채널 수령가 − 1인 원가 (반올림 전 정밀값 — 총액 오차 증폭 방지)
                          const profitPerHead = ch
                            ? salePrice * (1 - ch.commission - ch.cardFee) - row.costPerAdultExact
                            : 0;
                          // N명 채널 총 수익 = 1인 순수익 × 인원
                          const channelTotal = profitPerHead * row.pax;
                          const positive = cell.profitable;
                          return (
                            <div
                              key={cell.channelCode}
                              className="rounded-md border px-1.5 py-1 leading-tight"
                              style={{
                                borderColor: isFirstProfit ? PAL.emerald : PAL.line,
                                backgroundColor: isFirstProfit ? PAL.emeraldPale : 'white',
                              }}
                              title={`${ch?.name ?? cell.channelCode} — 1인 순수익 ${won(profitPerHead)} (= 수령가 ${won(salePrice * (1 - (ch?.commission ?? 0) - (ch?.cardFee ?? 0)))} − 1인 원가 ${won(row.costPerAdult)}). ${row.pax}명 운영 시 채널 총 수익 ${won(channelTotal)}.`}
                            >
                              <div className="truncate text-[10px] font-bold" style={{ color: PAL.mute }}>
                                {ch?.name ?? cell.channelCode}
                              </div>
                              <div className="text-sm font-black tabular-nums" style={{ color: positive ? PAL.emerald : PAL.red }}>
                                {salePrice > 0 ? won(channelTotal) : '—'}
                                {isFirstProfit && <span className="ml-1 text-[10px]">⭐</span>}
                              </div>
                              <div className="text-[10px] font-semibold tabular-nums" style={{ color: positive ? PAL.emerald : PAL.red, opacity: 0.85 }}>
                                1인 {salePrice > 0 ? won(profitPerHead) : '—'}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* 데스크톱 (≥ lg): 표 뷰 */}
              <div className={`hidden overflow-x-auto ${salePrice > 0 && cost.costPerAdult > 0 ? 'lg:block' : ''}`}>
              <table className="w-full text-base">
                <thead>
                  <tr className="border-b-2 text-left text-sm font-bold" style={{ borderColor: PAL.rose, color: PAL.inkSoft }}>
                    <th className="py-3 pr-3" title="총 인원수">인원</th>
                    <th className="py-3 pr-3" title="개별(관광·식사·체험 1인 합) + 공통(차량+가이드) ÷ 인원">
                      1인 원가
                      <span className="ml-1 text-xs font-normal" style={{ color: PAL.mute }}>(개별 + 공통/N)</span>
                    </th>
                    {channelAnalysis.matrix[0]?.cells.map((cell) => {
                      const ch = channels.find((c) => c.code === cell.channelCode);
                      return (
                        <th key={cell.channelCode} className="py-3 pr-3 text-right" title={`${ch?.name ?? cell.channelCode} — 그 인원에서 이 채널로 운영했을 때 N명 채널 총 수익(₩) + 1인 순수익(₩)`}>
                          {ch?.name ?? cell.channelCode}
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {channelAnalysis.matrix.map((row) => {
                    const isBepRow = (row.bepFor?.length ?? 0) > 0;
                    return (
                      <tr
                        key={row.pax}
                        className="border-b"
                        style={{
                          borderColor: '#EEF0F5',
                          backgroundColor: isBepRow ? PAL.bg : undefined,
                        }}
                        title={isBepRow ? `BEP 인원 — ${row.bepFor!.map((c) => channels.find((ch) => ch.code === c)?.name ?? c).join(' / ')} 채널 손익분기` : undefined}
                      >
                        <td className="py-2.5 pr-3 text-base font-bold tabular-nums">
                          {row.pax}명
                          {isBepRow && (
                            <span className="ml-1.5 inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-black tracking-wide" style={{ backgroundColor: PAL.ink, color: 'white' }}>
                              🎯 손익분기
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 pr-3 text-sm font-semibold tabular-nums" style={{ color: PAL.inkSoft }}>{won(row.costPerAdult)}</td>
                        {row.cells.map((cell) => {
                          const isFirstProfit =
                            cell.profitable && firstProfitablePaxByChannel.get(cell.channelCode) === row.pax;
                          const ch = channels.find((c) => c.code === cell.channelCode);
                          // 1인 순수익 = 채널 수령가 − 1인 원가 (반올림 전 정밀값 — 총액 오차 증폭 방지)
                          const profitPerHead = ch
                            ? salePrice * (1 - ch.commission - ch.cardFee) - row.costPerAdultExact
                            : 0;
                          // N명 채널 총 수익 = 1인 순수익 × 인원
                          const channelTotal = profitPerHead * row.pax;
                          const positive = cell.profitable;
                          return (
                            <td
                              key={cell.channelCode}
                              className="px-2 py-1.5 text-right tabular-nums leading-tight"
                              style={{
                                color: positive ? PAL.emerald : PAL.red,
                                backgroundColor: isFirstProfit ? PAL.emeraldPale : undefined,
                                outline: isFirstProfit ? `2px solid ${PAL.emerald}` : undefined,
                                outlineOffset: isFirstProfit ? '-3px' : undefined,
                                borderRadius: isFirstProfit ? '6px' : undefined,
                              }}
                              title={`${ch?.name ?? cell.channelCode} — ${row.pax}명 운영 시 채널 총 수익 ${won(channelTotal)} (= 1인 순수익 ${won(profitPerHead)} × ${row.pax}명). 1인 순수익 = 채널 수령가 ${won(salePrice * (1 - (ch?.commission ?? 0) - (ch?.cardFee ?? 0)))} − 1인 원가 ${won(row.costPerAdult)}.${isFirstProfit ? ' ⭐ 이 채널 첫 흑자 진입 셀.' : ''}`}
                            >
                              <div className="text-base font-black">
                                {salePrice > 0 ? won(channelTotal) : '—'}
                                {isFirstProfit && <span className="ml-1 text-[10px]">⭐</span>}
                              </div>
                              <div className="text-[10px] font-semibold" style={{ opacity: 0.8 }}>
                                1인 {salePrice > 0 ? won(profitPerHead) : '—'}
                              </div>
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>

              {/* 채널별 흑자 전환 인원 + 의사결정 보고문 */}
              {salePrice > 0 && cost.costPerAdult > 0 && (
                <div className="mt-5 space-y-3">
                  {/* 종합 의사결정 보고문 */}
                  <div
                    className="rounded-xl border-l-4 p-4 text-sm leading-relaxed"
                    style={{ borderColor: PAL.rose, backgroundColor: 'rgba(183, 53, 100, 0.05)', color: PAL.ink }}
                  >
                    <div className="mb-2 text-xs font-bold tracking-wider" style={{ color: PAL.rose }}>
                      📑 상세 분석 — 채널별로 보면
                    </div>
                    <p>
                      <strong className="text-base" style={{ color: PAL.rose }}>『{packageName || '(상품명 미입력)'}』</strong>의{' '}
                      <strong className="text-base">1인 원가 {won(cost.costPerAdult)}</strong> (개별 {won(cost.byTier.adult?.perPersonItems ?? 0)} + 공통 {won(cost.perPersonShared)}) 이며,
                      판매가 <strong className="text-base" style={{ color: PAL.violet }}>{won(salePrice)}</strong> 책정 시
                      최선 채널 기준 <strong className="text-base" style={{ color: PAL.rose }}>{channelAnalysis.bep.bestMin ?? '—'}명 이상</strong> 모객해야 수익이 발생합니다.
                      {channelAnalysis.bep.worstMax !== null && channelAnalysis.bep.worstMax !== channelAnalysis.bep.bestMin && (
                        <> 최열위 채널은 <strong style={{ color: PAL.rose }}>{channelAnalysis.bep.worstMax}명 이상</strong> 필요.</>
                      )}
                    </p>
                    {partyTotal > 0 && channelAnalysis.bep.bestMin !== null && (
                      <p className="mt-2 font-semibold">
                        현재 인원 <strong>{partyTotal}명</strong> 기준 —{' '}
                        {partyTotal >= channelAnalysis.bep.bestMin ? (
                          <span style={{ color: PAL.emerald }}>✅ 수익 발생 구간 진입 (최선 채널 BEP {channelAnalysis.bep.bestMin}명 충족)</span>
                        ) : (
                          <span style={{ color: PAL.rose }}>⚠ 최소 {channelAnalysis.bep.bestMin - partyTotal}명 추가 모객 필요</span>
                        )}
                      </p>
                    )}
                    {partyTotal === 0 && (
                      <p className="mt-2 text-xs" style={{ color: PAL.mute }}>
                        ※ 상단 인원 입력 시 수익 발생 여부가 자동 판정됩니다.
                      </p>
                    )}
                    {/* 글로벌 OTA 등록 판매 기준 상세 — 가장 보수적 채널(수수료 최고)을 별도 정밀 분석 */}
                    {(() => {
                      const otaCh = channels.find((c) => c.code === 'global-ota' && c.enabled);
                      if (!otaCh) return null;
                      const otaRate = otaCh.commission + otaCh.cardFee;
                      const otaNetExact = salePrice * (1 - otaRate);
                      const otaNet = Math.round(otaNetExact);
                      const otaMargin = otaNet - cost.costPerAdult;
                      const otaIsMax = !worstChannel || worstChannel.commission + worstChannel.cardFee <= otaRate;
                      const otaBepN = channelAnalysis.bep.byChannel.find((b) => b.channelCode === 'global-ota')?.breakEvenN ?? null;
                      const otaReachable = otaBepN !== null && partyTotal > 0 && partyTotal >= otaBepN;
                      // 현재 인원 총이익 = 수령액 × 인원 − 정밀 그룹 원가(수익표·결론 카드와 같은 기준)
                      const otaTotal = partyTotal > 0 ? Math.round(otaNetExact * partyTotal - groupCostExact) : null;
                      return (
                        <div className="mt-3 rounded-lg p-3" style={{ backgroundColor: 'rgba(183, 53, 100, 0.07)', border: `1px solid rgba(183, 53, 100,0.18)` }}>
                          <div className="mb-1.5 text-xs font-black tracking-wide" style={{ color: PAL.rose }}>
                            🌐 글로벌 OTA 등록 판매 기준 — 정밀 분석 ({otaIsMax ? '가장 보수적 · ' : ''}수수료 {(otaRate * 100).toFixed(1).replace(/\.0$/, '')}%)
                          </div>
                          <ul className="space-y-1.5 text-xs leading-relaxed" style={{ color: PAL.ink }}>
                            <li>
                              ① <strong>실수령액</strong> — 판매가 {won(salePrice)} 중 OTA 수수료·카드 {(otaRate * 100).toFixed(1)}% 차감 시{' '}
                              <strong style={{ color: PAL.rose }}>{won(otaNet)}</strong> 수령 (차감 {won(salePrice - otaNet)})
                            </li>
                            <li>
                              ② <strong>1인 순이익</strong> — 실수령 {won(otaNet)} − 1인 원가 {won(cost.costPerAdult)} ={' '}
                              <strong style={{ color: otaMargin >= 0 ? PAL.emerald : PAL.red }}>{won(otaMargin)}</strong>
                              {otaMargin < 0 && <span style={{ color: PAL.red }}> (적자 — 판매가 인상이 필요합니다)</span>}
                            </li>
                            <li>
                              ③ <strong>손익분기 인원</strong> —{' '}
                              {otaBepN !== null ? (
                                <>
                                  <strong style={{ color: PAL.rose }}>{otaBepN}명</strong>부터 흑자 전환
                                  {partyTotal > 0 && (otaReachable
                                    ? <span style={{ color: PAL.emerald }}> · 현재 {partyTotal}명 충족 ✓</span>
                                    : <span style={{ color: PAL.amber }}> · 현재 {partyTotal}명, {otaBepN - partyTotal}명 부족</span>)}
                                </>
                              ) : (
                                <strong style={{ color: PAL.rose }}>도달 불가 (현재 판매가로는 수수료 차감 후 적자 구조)</strong>
                              )}
                            </li>
                            {otaTotal !== null && otaReachable && (
                              <li>
                                ④ <strong>현재 인원 예상 총이익</strong> — {partyTotal}명 출발 확정 시{' '}
                                <strong style={{ color: PAL.emerald }}>{won(otaTotal)}</strong> (그룹 원가 기준 · {partyTotal}명)
                              </li>
                            )}
                          </ul>
                          <p className="mt-2 text-[11px] leading-relaxed" style={{ color: PAL.mute }}>
                            {channels.filter((c) => c.enabled).every((c) => c.commission + c.cardFee <= otaRate)
                              ? <>💡 지금 켜진 채널 중 글로벌 OTA 수수료가 가장 높아 <strong style={{ color: PAL.rose }}>이 기준만 넘기면 다른 모든 채널에서도 흑자</strong>입니다. 즉 OTA BEP가 “안전 출발 기준선”입니다.</>
                              : <>💡 글로벌 OTA보다 수수료가 높은 채널이 있습니다 — 안전 출발 기준은 위 “채널별 최소 탑승 인원”의 가장 큰 값으로 잡으세요.</>}
                          </p>
                        </div>
                      );
                    })()}
                  </div>

                  {/* 채널별 최소 판매가 + 최소 탑승 + 종합 권장 운영 텍스트 */}
                  <div
                    className="rounded-xl border-l-4 p-4"
                    style={{ borderColor: PAL.violet, backgroundColor: 'rgba(114, 82, 195, 0.05)' }}
                  >
                    <div className="mb-3 text-xs font-black tracking-wider" style={{ color: PAL.violet }}>
                      📌 운영 기준 — 최소 이 가격, 최소 이 인원
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      {/* 채널별 최소 판매가 (현재 인원 기준) */}
                      <div>
                        <div className="mb-1.5 text-xs font-bold" style={{ color: PAL.inkSoft }}>
                          💵 채널별 최소 판매가
                          <span className="ml-1 text-[10px] font-normal" style={{ color: PAL.mute }}>
                            {partyTotal > 0 ? `(현재 ${partyTotal}명 · 평균 1인 원가 ${won(avgCostExact ?? 0)} 회수)` : '(인원을 입력하시면 계산됩니다)'}
                          </span>
                        </div>
                        <ul className="space-y-1 text-sm tabular-nums">
                          {channels.filter((c) => c.enabled).map((c) => {
                            const rate = c.commission + c.cardFee;
                            const minSale = minSaleFor(rate);
                            return (
                              <li key={c.code} className="flex items-baseline justify-between border-b pb-1" style={{ borderColor: '#EFECFF' }}>
                                <span className="text-xs font-semibold" style={{ color: PAL.mute }}>{c.name}</span>
                                <span className="font-black" style={{ color: minSale !== null ? PAL.ink : rate >= 1 ? PAL.red : PAL.mute }}>
                                  {minSale !== null ? `${won(minSale)} 이상` : rate >= 1 ? '판매 불가(수수료 100% 이상)' : '—'}
                                </span>
                              </li>
                            );
                          })}
                        </ul>
                      </div>

                      {/* 채널별 최소 탑승 (현재 판매가 기준) */}
                      <div>
                        <div className="mb-1.5 text-xs font-bold" style={{ color: PAL.inkSoft }}>
                          👥 채널별 최소 탑승 인원
                          <span className="ml-1 text-[10px] font-normal" style={{ color: PAL.mute }}>
                            (판매가 {won(salePrice)} 기준 BEP)
                          </span>
                        </div>
                        <ul className="space-y-1 text-sm tabular-nums">
                          {channelAnalysis.bep.byChannel.map((b) => {
                            const ch = channels.find((c) => c.code === b.channelCode);
                            if (!ch) return null;
                            return (
                              <li key={b.channelCode} className="flex items-baseline justify-between border-b pb-1" style={{ borderColor: '#EFECFF' }}>
                                <span className="text-xs font-semibold" style={{ color: PAL.mute }}>{ch.name}</span>
                                <span className="font-black" style={{ color: b.breakEvenN !== null ? PAL.ink : PAL.rose }}>
                                  {b.breakEvenN !== null ? `${b.breakEvenN}명 이상` : '도달 불가'}
                                </span>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    </div>

                    {/* 종합 권장 — 자연어 문장 */}
                    <div className="mt-3 border-t pt-3" style={{ borderColor: PAL.violet }}>
                      <div className="mb-1 text-xs font-black tracking-wider" style={{ color: PAL.violet }}>
                        ⭐ 이렇게 운영하시길 권장합니다
                      </div>
                      {(() => {
                        const otaBep = channelAnalysis.bep.byChannel.find((b) => b.channelCode === 'global-ota')?.breakEvenN ?? null;
                        if (channelAnalysis.bep.byChannel.every((b) => b.breakEvenN === null)) {
                          return (
                            <p className="text-sm font-bold" style={{ color: PAL.rose }}>
                              ⚠ 현재 판매가 {won(salePrice)} 기준 전 채널 수익 발생 불가 — 판매가 인상 또는 1인 원가 절감 필요
                            </p>
                          );
                        }
                        return (
                          <>
                          {(() => {
                            // 둘 중 하나 조건 — ① 현재 판매가 유지 시 필요 인원 ② 현재 인원으로 출발 시 필요 판매가.
                            // (2026-12 수정: 두 값을 동시에 요구해 가격을 과도하게 올리게 만들던 문장 정정)
                            const reached = channelAnalysis.bep.byChannel.filter((b) => b.breakEvenN !== null);
                            const safePax = reached.length > 0 ? Math.max(...reached.map((b) => b.breakEvenN as number)) : null;
                            const worstCh = worstChannel;
                            const worstRate = worstCh ? worstCh.commission + worstCh.cardFee : 0;
                            const avgCost = avgCostExact ?? 0;
                            const minSaleNow = minSaleFor(worstRate);
                            const name = (code: string) => channels.find((c) => c.code === code)?.name ?? code;
                            return (
                              <div className="space-y-2 text-sm leading-relaxed" style={{ color: PAL.ink }}>
                                <p>
                                  <strong style={{ color: PAL.rose }}>『{packageName || '(상품명 미입력)'}』</strong> — 판매가 <strong style={{ color: PAL.violet }}>{won(salePrice)}</strong> 기준 흑자 시작 인원:{' '}
                                  {channelAnalysis.bep.byChannel.map((b, k) => (
                                    <span key={b.channelCode}>
                                      {k > 0 && ' · '}
                                      {name(b.channelCode)} <strong style={{ color: b.breakEvenN !== null ? PAL.emerald : PAL.red }}>{b.breakEvenN !== null ? `${b.breakEvenN}명` : '흑자 불가'}</strong>
                                    </span>
                                  ))}
                                </p>
                                <p className="font-semibold">흑자가 가능한 모든 채널에서 수익을 내시려면 아래 <u>둘 중 하나</u>를 충족하시면 됩니다.</p>
                                <ul className="space-y-1 pl-1">
                                  {safePax !== null && (
                                    <li>① 판매가 <strong>{won(salePrice)}</strong>을 유지하시면 → <strong style={{ color: PAL.emerald }}>{safePax}명 이상</strong> 모객{partyTotal > 0 && (partyTotal >= safePax ? <span style={{ color: PAL.emerald }}> (현재 {partyTotal}명 — 충족)</span> : <span style={{ color: PAL.amber }}> (현재 {partyTotal}명 — {safePax - partyTotal}명 더 필요)</span>)}</li>
                                  )}
                                  {minSaleNow !== null && worstCh && (
                                    <li>② 현재 <strong>{partyTotal}명</strong>으로 출발하시려면 → 판매가 <strong style={{ color: PAL.violet }}>{won(minSaleNow)} 이상</strong> <span style={{ color: PAL.mute }}>(수수료가 가장 높은 {worstCh.name} 기준 · 평균 1인 원가 {won(avgCost)})</span></li>
                                  )}
                                </ul>
                                {reached.length < channelAnalysis.bep.byChannel.length && (
                                  <p style={{ color: PAL.red }}>※ 흑자가 불가능한 채널은 판매가를 올리거나 원가를 줄여야 수익이 납니다.</p>
                                )}
                              </div>
                            );
                          })()}
                          {otaBep !== null && (() => {
                            const otaCh2 = channels.find((c) => c.code === 'global-ota');
                            const otaRate2 = otaCh2 ? otaCh2.commission + otaCh2.cardFee : 0.3;
                            const otaMinSale2 = minSaleFor(otaRate2);
                            const otaIsMax2 = !worstChannel || worstChannel.commission + worstChannel.cardFee <= otaRate2;
                            const otaTargetSale2 = otaMinSale2 ? Math.ceil((otaMinSale2 * 1.2) / 1000) * 1000 : null;
                            if (otaMinSale2 === null || otaTargetSale2 === null) return null;
                            return (
                              <p className="mt-3 rounded-lg p-3 text-sm leading-relaxed" style={{ backgroundColor: 'rgba(183, 53, 100, 0.06)', color: PAL.ink }}>
                                🌐 <strong style={{ color: PAL.rose }}>글로벌 OTA 등록 판매 전략</strong> — 글로벌 OTA는 수수료 {(otaRate2 * 100).toFixed(1).replace(/\.0$/, '')}%로{' '}
                                {channels.filter((c) => c.enabled).every((c) => c.commission + c.cardFee <= otaRate2)
                                  ? '켜진 채널 중 가장 보수적이므로, OTA 기준으로 판매가·인원을 설계하면 전 채널에서 흑자가 보장됩니다.'
                                  : '수수료가 더 높은 채널이 따로 있으니, 그 채널 기준도 함께 확인하세요.'}{' '}
                                현재 {partyTotal}명 기준 평균 1인 원가 {won(avgCostExact ?? 0)}을 OTA 수수료를 뺀 뒤에도 회수하려면 <strong>판매가 {won(otaMinSale2)} 이상</strong>이 필요합니다. 출발 취소·환불·환율·현장 변동비에 대비해 20% 여유를 두시면 <strong style={{ color: PAL.violet }}>{won(otaTargetSale2)} 내외</strong>(최소가 × 1.2, 천 원 올림)를 권장합니다.{' '}
                                출발 확정 인원은 OTA 손익분기 <strong style={{ color: PAL.rose }}>{otaBep}명</strong>을 안전 기준선으로 삼아,{' '}
                                {partyTotal >= otaBep
                                  ? <>현재 <strong style={{ color: PAL.emerald }}>{partyTotal}명</strong>은 OTA 기준을 충족합니다{otaIsMax2 ? <> — OTA를 포함한 켜진 모든 채널에서 흑자 출발이 가능합니다.</> : <>. 다만 수수료가 더 높은 {worstChannel?.name} 채널은 따로 확인이 필요합니다.</>}</>
                                  : <>현재 {partyTotal}명에서 <strong style={{ color: PAL.rose }}>{otaBep - partyTotal}명</strong> 추가 모객하시면 OTA 기준 흑자가 됩니다{otaIsMax2 ? ' (켜진 모든 채널 흑자).' : '.'}</>}
                              </p>
                            );
                          })()}
                          </>
                        );
                      })()}
                    </div>
                  </div>
                </div>
              )}
              </>
              )}
            </CardContent>
          </Card>
        </div>

        {/* 2단계 캠페인 시뮬레이션 */}
        <CampaignSimulator
          perPersonItems={cost.byTier.adult?.perPersonItems ?? 0}
          partySharedTotal={cost.partySharedTotal}
          salePrice={salePrice}
        />

        {/* 일정 요약 */}
        {stops.length > 0 && (
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                <SecIcon icon={Clock} tone="sky" />
                전체 일정 · 동선 요약
                <InfoTip label="일정 요약" text="일정 전체의 체류시간·이동시간·총 소요시간과, 거리 계산이 된 이동 구간 수를 요약합니다." />
              </CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <SummaryBox label="⏱ 총 체류시간" value={formatMin(itinerary.totalStayMin)} tone="teal" />
              <SummaryBox label="총 이동" value={formatMin(itinerary.totalTravelMin)} tone="violet" />
              <SummaryBox label={waitTotalMin > 0 ? `전체 (대기 ${formatMin(waitTotalMin)} 포함)` : '전체'} value={formatMin(spanTotalMin)} tone="rose" />
              <SummaryBox
                label="거리 계산된 이동 구간"
                value={`${itinerary.legs.filter((l) => l.km !== null).length}/${itinerary.legs.filter((l) => !l.overnight).length}`}
                tone="emerald"
              />
            </CardContent>
          </Card>
        )}

        {/* 매뉴얼 */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                <SecIcon icon={BookOpen} tone="violet" />
              사용 매뉴얼 · 도메인 용어
                <InfoTip label="사용 매뉴얼" text="계산 방식과 주요 용어를 정리했습니다. 처음 사용하실 때 한 번 훑어보시면 수익표를 빠르게 이해하실 수 있습니다." />
              </CardTitle>
          </CardHeader>
          <CardContent>
            <ol className="grid gap-2.5 text-sm sm:grid-cols-2 lg:grid-cols-3" style={{ color: PAL.inkSoft }}>
              <Manual num={1} title="패키지 상품명">맨 위 칸에 상품 이름을 입력해 주세요. 견적서와 보고 문장에 그대로 쓰입니다.</Manual>
              <Manual num={2} title="인원">‘통합’은 전원을 성인으로, ‘구분’은 성인·청소년·어린이·유아로 나눠 계산합니다. 차량·가이드 비용은 인원 수로 나눠 1인 원가에 들어갑니다.</Manual>
              <Manual num={3} title="차량 · 가이드">차종·언어를 고르고 하루 비용과 운영 일수를 입력해 주세요. 좌석이 인원보다 적으면 자동으로 알려 드립니다.</Manual>
              <Manual num={4} title="일정 카드">색깔 버튼으로 출발·경유·관광·식사·체험·도착 카드를 추가합니다. 카드 빈 곳을 끌어 순서를 바꿀 수 있습니다.</Manual>
              <Manual num={5} title="장소 검색">카드의 장소 칸에 “명동역”처럼 입력하고 Enter를 눌러 주세요. 결과를 고르면 주소와 위치가 자동으로 들어가고, 지도 마커를 끌어 미세 조정할 수 있습니다.</Manual>
              <Manual num={6} title="가격 입력">관광·식사·체험 카드에만 가격이 있습니다. ‘통합’은 성인 가격 하나로 연령 할인을 자동 적용하고, ‘구분’은 연령별 가격을 직접 입력합니다.</Manual>
              <Manual num={7} title="판매 채널">기본으로 자체 모객(수수료 0%)·자체 온라인(카드 4.5%)·글로벌 OTA(수수료 30%)가 들어 있습니다. 이름과 수수료는 직접 고치실 수 있고, 최대 10개까지 추가됩니다.</Manual>
              <Manual num={8} title="결과 보는 법">먼저 ‘한눈에 보는 결론’을 확인해 주세요. 수익표에서 초록은 남는 돈, 빨강은 손해이며, 🎯 줄이 손해를 벗어나는 인원입니다.</Manual>
              <Manual num={9} title="이동시간">장소를 입력하면 실시간 교통으로 이동시간이 자동 계산됩니다. 조회가 안 되는 구간은 거리 기준 예상값을 쓰며, 분 칸에 직접 입력하거나 🔒로 고정할 수도 있습니다.</Manual>
            </ol>
          </CardContent>
        </Card>

        {/* 플랫폼 소개 카피 — 모바일은 하단(lg 미만에서만 표시) */}
        <PlatformPitch placement="bottom" />
      </main>
    </div>
  );
}

// ──────────────── 장소 검색 (카카오 Places) ────────────────
function PlaceSearch({ onSelect }: { onSelect: (p: PlaceResult) => void }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<PlaceResult[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sdkReady, setSdkReady] = useState(false);

  // 마운트 시 SDK 사전 로드 — 사용자가 검색 누르기 전에 미리 준비
  useEffect(() => {
    let mounted = true;
    ensureKakaoSdk().then((ok) => {
      if (mounted) setSdkReady(ok);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const doSearch = async () => {
    const term = q.trim();
    if (term.length < 2) {
      setErr('검색어를 2글자 이상 입력해 주세요');
      return;
    }
    setErr(null);
    setLoading(true);
    setOpen(true);
    // SDK 재보장 — sdkReady false여도 다시 시도
    const ok = await ensureKakaoSdk();
    setSdkReady(ok);
    if (!ok) {
      setLoading(false);
      setErr('지도 서비스에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.');
      return;
    }
    const r = await kakaoPlacesSearch(term);
    setResults(r);
    setLoading(false);
    if (r.length === 0) setErr('검색 결과가 없습니다. 다른 이름이나 주소로 검색해 주세요.');
  };

  return (
    <div className="relative">
      <div className="flex gap-1">
        <input
          type="text"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setErr(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              doSearch();
            }
          }}
          onFocus={() => results.length > 0 && setOpen(true)}
          placeholder="🔍 장소·주소 검색 (예: 명동역)"
          className="h-9 flex-1 rounded-md border bg-white px-2.5 text-sm font-medium focus:outline-none"
          style={{ borderColor: PAL.line }}
        />
        <button
          type="button"
          onClick={doSearch}
          disabled={loading || !sdkReady}
          className="h-9 shrink-0 rounded-lg border bg-white px-3 text-sm font-bold disabled:opacity-50"
          style={{ borderColor: PAL.line, color: PAL.ink }}
          title={sdkReady ? '카카오 장소·주소 검색' : '지도 서비스를 준비하고 있습니다'}
          aria-busy={loading || !sdkReady}
        >
          {loading ? '검색 중…' : !sdkReady ? '준비 중…' : '검색'}
        </button>
      </div>
      {err && (
        <div className="mt-1 text-xs font-semibold" style={{ color: PAL.rose }}>
          {err}
        </div>
      )}
      {!err && !sdkReady && q.trim().length >= 2 && (
        <div className="mt-1 text-xs font-semibold" style={{ color: PAL.amber }}>
          지도 서비스를 준비하고 있습니다. 잠시 후 검색하실 수 있습니다.
        </div>
      )}
      {open && results.length > 0 && (
        <div
          className="absolute left-0 right-0 top-full z-50 mt-0.5 max-h-56 overflow-y-auto rounded-md border bg-white shadow-lg"
          style={{ borderColor: PAL.line }}
        >
          <div className="border-b px-3 py-2 text-xs font-bold" style={{ borderColor: PAL.line, color: PAL.mute }}>
            검색 결과 {results.length}건 — 장소를 선택해 주세요
          </div>
          {results.map((r, i) => (
            <button
              key={i}
              type="button"
              onClick={() => {
                onSelect(r);
                setQ('');
                setResults([]);
                setOpen(false);
                setErr(null);
              }}
              className="block w-full border-b px-3 py-2.5 text-left text-sm hover:bg-[#F7F8FB] last:border-b-0"
              style={{ borderColor: PAL.line }}
            >
              <div className="truncate font-bold" style={{ color: PAL.ink }}>
                {r.name}
              </div>
              <div className="truncate text-xs font-medium mt-0.5" style={{ color: PAL.mute }}>
                {r.address || r.category || '주소 미상'}
              </div>
            </button>
          ))}
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="block w-full px-2 py-1.5 text-center text-xs font-semibold hover:bg-gray-50"
            style={{ color: PAL.mute }}
          >
            닫기
          </button>
        </div>
      )}
    </div>
  );
}

// ──────────────── 일정 카드 ────────────────
// React.memo + idx 기반 안정 핸들러 — stops 배열 변경 시 해당 카드만 재렌더
const StopCard = memo(function StopCard({
  idx,
  total,
  stop,
  schedule,
  onPatch,
  onMove,
  onRemove,
}: {
  idx: number;
  total: number;
  stop: StopRow;
  schedule: { arrive: number; depart: number; fixed?: boolean; early?: number | null } | null;
  onPatch: (idx: number, p: Partial<StopRow>) => void;
  onMove: (idx: number, dir: -1 | 1) => void;
  onRemove: (idx: number) => void;
}) {
  const meta = STOP_META[stop.stopType];
  return (
    <div
      className="flex w-[340px] shrink-0 flex-col gap-2 rounded-2xl border-2 bg-white p-3"
      style={{ borderColor: meta.color }}
    >
      <div className="flex items-center justify-between gap-1">
        <div className="flex items-center gap-1.5">
          <span className="text-xl font-black leading-none" style={{ color: meta.color }} title={`일정 순서 ${idx + 1}`}>
            {circleNum(idx + 1)}
          </span>
          {(() => { const I = STOP_ICON[stop.stopType]; return <I className="size-4" style={{ color: meta.color }} strokeWidth={2.4} aria-hidden="true" />; })()}
          <select
            value={stop.stopType}
            onChange={(e) => onPatch(idx, { stopType: e.target.value as StopType })}
            className="h-7 rounded-full px-2.5 text-xs font-bold"
            style={{ color: meta.color, backgroundColor: meta.bg, border: 'none' }}
            title="이 카드의 유형 (출발·경유·관광·식사·체험·도착). 색상이 함께 바뀝니다. 출발·경유·도착은 가격이 없고, 관광·식사·체험만 가격 입력이 활성됩니다."
            aria-label="일정 유형"
          >
            {STOP_ORDER.map((t) => (
              <option key={t} value={t}>
                {STOP_META[t].label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-0.5 text-xs" style={{ color: PAL.mute }}>
          <button type="button" disabled={idx === 0} onClick={() => onMove(idx, -1)} className="inline-flex size-8 items-center justify-center rounded-lg text-base disabled:opacity-30" title="한 칸 앞으로 이동합니다(카드를 끌어서도 옮기실 수 있습니다)" aria-label={`${idx + 1}번 일정 앞으로 이동`}>←</button>
          <button type="button" disabled={idx === total - 1} onClick={() => onMove(idx, 1)} className="inline-flex size-8 items-center justify-center rounded-lg text-base disabled:opacity-30" title="한 칸 뒤로 이동합니다(카드를 끌어서도 옮기실 수 있습니다)" aria-label={`${idx + 1}번 일정 뒤로 이동`}>→</button>
          <button type="button" onClick={() => { if ((stop.productName || stop.address || stop.note) && typeof window !== 'undefined' && !window.confirm(`${idx + 1}번 일정 "${stop.productName || '이름 없음'}"을(를) 삭제할까요? 삭제 후에는 되돌릴 수 없습니다.`)) return; onRemove(idx); }} className="inline-flex size-8 items-center justify-center rounded-lg text-lg font-bold" style={{ color: PAL.red }} title="이 일정 카드를 삭제합니다" aria-label={`${idx + 1}번 일정 삭제`}>×</button>
        </div>
      </div>

      {schedule && (
        <div className="flex flex-col gap-1">
          <div
            className="rounded-md text-center text-sm font-black tabular-nums"
            style={{
              color: schedule.fixed ? PAL.amber : meta.color,
              backgroundColor: schedule.fixed ? PAL.amberPale : meta.bg,
              padding: '6px 8px',
            }}
          >
            {schedule.fixed && '🔒 '}{fmtTime(schedule.arrive)} 도착
            {stop.stayMin > 0 && (
              <>
                {' '}→ {fmtTime(schedule.depart)} 출발
                <span
                  className="ml-1.5 inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-black"
                  style={{ backgroundColor: PAL.tealPale, color: PAL.teal }}
                >
                  ⏱ 체류시간 {stop.stayMin}분
                </span>
              </>
            )}
          </div>
          {schedule.early != null && (
            <div className="rounded-md px-2 py-1 text-center text-xs font-bold" style={{ backgroundColor: PAL.amberPale, color: PAL.amber }} role="alert">
              ⚠ 앞 일정 기준 도착 가능 시각은 {fmtTime(schedule.early)}입니다 — 고정한 도착 시각보다 늦어 일정이 맞지 않습니다
            </div>
          )}
          {/* 도착시각 고정 — 값이 있으면 누적 계산을 무시하고 이 시각으로 도착을 못박는다 (공연 시작·식당 예약 등). 이후 카드는 이 시각(+체류)부터 누적 재시작. */}
          <div className="flex items-center justify-center gap-1 text-[11px]">
            {stop.arriveFixed ? (
              <>
                <span className="font-bold" style={{ color: PAL.amber }}>🔒 도착 고정</span>
                <input
                  type="time"
                  value={stop.arriveFixed}
                  onChange={(e) => onPatch(idx, { arriveFixed: e.target.value })}
                  className="h-6 rounded border px-1 text-[11px] font-bold tabular-nums"
                  style={{ borderColor: PAL.amber, color: PAL.amber }}
                  aria-label="고정 도착시각"
                  title="이 시각으로 도착을 고정합니다. 이후 카드는 이 시각(+체류)부터 누적 재계산됩니다."
                />
                <button
                  type="button"
                  onClick={() => onPatch(idx, { arriveFixed: '' })}
                  className="rounded border px-1.5 py-0.5 font-bold"
                  style={{ borderColor: PAL.line, color: PAL.mute }}
                  title="도착시각 고정 해제 — 자동 누적 계산으로 복귀"
                >
                  해제
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => onPatch(idx, { arriveFixed: fmtTime(schedule.arrive % 1440) })}
                className="rounded border px-1.5 py-0.5 font-semibold"
                style={{ borderColor: PAL.line, color: PAL.mute }}
                title="현재 도착시각을 고정값으로 못박습니다 (공연 시작·식당 예약 등 시간 제약). 이후 카드는 이 시각부터 누적 재계산됩니다."
                aria-label="도착시각 고정"
              >
                🕐 도착시각 고정
              </button>
            )}
          </div>
        </div>
      )}

      <FieldLabel text="일정 이름" tip="고객에게 보여 드릴 일정 이름입니다. 견적서와 일정표에 그대로 표시됩니다. 예: 경복궁 오전 관람" />
      <Input
        type="text"
        value={stop.productName}
        onChange={(e) => onPatch(idx, { productName: e.target.value })}
        placeholder="예: 경복궁 오전 관람"
        aria-label={`${idx + 1}번 일정 이름`}
        className="h-9 text-base font-bold"
      />
      <Input
        type="text"
        value={stop.note}
        onChange={(e) => onPatch(idx, { note: e.target.value })}
        placeholder="비고 (선택) — 예: 한복 체험 선택"
        aria-label={`${idx + 1}번 일정 비고`}
        className="h-9 text-sm"
      />
      <FieldLabel text="장소" tip="장소명이나 주소를 입력하고 Enter 또는 '검색'을 눌러 주세요. 결과를 선택하시면 주소·위도·경도가 자동 입력되고 지도와 이동시간에 반영됩니다." />
      <PlaceSearch
        onSelect={(p) =>
          onPatch(idx, {
            address: p.address,
            latitude: Number(p.lat.toFixed(6)),
            longitude: Number(p.lng.toFixed(6)),
          })
        }
      />
      <Input
        type="text"
        value={stop.address}
        onChange={(e) => onPatch(idx, { address: e.target.value })}
        placeholder="주소 (검색 시 자동 입력 · 직접 입력 가능)"
        aria-label={`${idx + 1}번 일정 주소`}
        className="h-9 text-sm"
      />
      <div className="grid grid-cols-3 gap-1.5">
        <NumField label="위도" value={stop.latitude === '' ? 0 : stop.latitude} onChange={(n) => onPatch(idx, { latitude: n === 0 ? '' : n })} step={0.0001} small min={-180} tooltip="장소 검색 결과를 선택하시면 자동으로 입력됩니다(국내 33~39). 비어 있으면 지도와 이동시간 계산에서 제외됩니다." />
        <NumField label="경도" value={stop.longitude === '' ? 0 : stop.longitude} onChange={(n) => onPatch(idx, { longitude: n === 0 ? '' : n })} step={0.0001} small min={-180} tooltip="장소 검색 결과를 선택하시면 자동으로 입력됩니다(국내 124~132). 위도와 함께 있어야 이동시간이 계산됩니다." />
        <div className="rounded-md p-1" style={{ backgroundColor: PAL.tealPale }}>
          <NumField label="체류시간(분)" value={stop.stayMin} onChange={(n) => onPatch(idx, { stayMin: n })} step={5} small tooltip="이 장소에 머무는 시간(분)입니다. 도착·출발 시각과 전체 소요시간 계산에 반영됩니다. 예: 1시간 30분 → 90" />
        </div>
      </div>
      {meta.hasPrice && (
        <div className="mt-1 space-y-2 rounded-lg p-2.5" style={{ backgroundColor: PAL.bg }}>
          <div className="flex items-center justify-between">
            <FieldLabel text="1인 가격" tip="'통합'은 성인 가격 하나만 입력하고 연령별 할인을 자동 적용합니다. '구분'은 성인·청소년·어린이 가격을 각각 직접 입력합니다." />
            <ModeToggle off="통합" on="구분" checked={stop.tiered} onChange={(b) => onPatch(idx, { tiered: b })} />
          </div>
          {!stop.tiered ? (
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <NumField label="성인 가격 (통합)" value={stop.unifiedPrice} onChange={(n) => onPatch(idx, { unifiedPrice: n })} step={1} currency tooltip="성인 1명 기준 입장료·식대·체험비(원)입니다. 예: 30,000원 → 30000. 오른쪽 '연령가중'을 켜시면 청소년·어린이·유아 요금이 자동 할인 적용됩니다." />
              </div>
              <div className="flex items-center gap-1 pb-2">
                <label className="flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap" style={{ color: PAL.inkSoft }}>
                  <input type="checkbox" className="size-4" checked={stop.applyAgeTier} onChange={(e) => onPatch(idx, { applyAgeTier: e.target.checked })} />
                  연령가중
                </label>
                <InfoTip label="연령가중" text="켜시면 청소년 70%·어린이 50%·유아 0%로 자동 할인해 계산합니다. 끄시면 모든 연령에 성인 가격을 동일하게 적용합니다." />
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <NumField label="성인" value={stop.adultPrice} onChange={(n) => onPatch(idx, { adultPrice: n })} step={1} currency tooltip="성인 1명 요금(원)입니다. 예: 30,000원 → 30000" />
              <NumField label="청소년" value={stop.youthPrice} onChange={(n) => onPatch(idx, { youthPrice: n })} step={1} currency tooltip="청소년(만 13~18세) 1명 요금(원)입니다. 현장 요금표 기준으로 입력해 주세요." />
              <NumField label="어린이" value={stop.childPrice} onChange={(n) => onPatch(idx, { childPrice: n })} step={1} currency tooltip="어린이(만 4~12세) 1명 요금(원)입니다. 유아(만 0~3세)는 구분 모드에서 0원으로 계산됩니다." />
              <div>
                <Label className="text-xs" style={{ color: PAL.mute }}>유아</Label>
                <div className="flex h-9 items-center justify-center rounded-md border bg-white text-sm font-semibold" style={{ borderColor: PAL.line, color: PAL.mute }}>
                  ₩0
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
});

// ──────────────── 작은 컴포넌트 ────────────────
function NumField({
  label,
  value,
  onChange,
  step = 1,
  small,
  tooltip,
  currency,
  min = 0,
  max,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  step?: number;
  small?: boolean;
  tooltip?: string;
  currency?: boolean;
  // 입력 하한(기본 0 — 인원·금액·일수 음수 차단). 위경도 등 음수 허용 필드는 min={-N} 지정.
  min?: number;
  // 입력 상한(옵션 — 박수 등 폭주 방지).
  max?: number;
}) {
  const id = useId();
  // draft 패턴 — value=0이면 빈 표시(0 prefix 박멸), focus 중에는 외부 sync 차단, blur 시 정규화
  const [draft, setDraft] = useState<string>(value === 0 ? '' : String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setDraft(value === 0 ? '' : String(value));
  }, [value, focused]);

  // 말풍선 설명 — tooltip 미지정 시 라벨 기반 기본 안내(숫자만 입력, 원 단위)
  const hover = tooltip ?? `${label}을(를) 숫자로 입력해 주세요.${currency ? ' 원 단위로 쉼표 없이 입력합니다(예: 50000).' : ''}`;
  const descId = `${id}-desc`;
  return (
    <div className="relative">
      <div className="flex items-center gap-1">
        <Label htmlFor={id} className={`${small ? 'text-xs' : 'text-sm'} font-semibold`} style={{ color: PAL.inkSoft }}>
          {label}
        </Label>
        <InfoTip text={hover} label={label} />
      </div>
      <span id={descId} className="sr-only">{hover}</span>
      <Input
        id={id}
        type="text"
        inputMode={currency ? 'numeric' : 'decimal'}
        value={draft}
        step={step}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          const n = Number(draft);
          if (Number.isNaN(n) || draft === '' || draft === '-') {
            setDraft('');
            onChange(0);
          } else {
            // 정규화 + 범위 클램프 (음수·상한 초과 차단)
            const clamped = Math.max(min, max !== undefined ? Math.min(max, n) : n);
            const normalized = String(clamped);
            setDraft(normalized);
            onChange(clamped);
          }
        }}
        onChange={(e) => {
          let v = e.target.value;
          // 숫자·소수점 허용. 음수는 min<0(위경도 등)일 때만 — 인원·금액·일수(min=0)는 차단.
          const numRe = min < 0 ? /^-?\d*\.?\d*$/ : /^\d*\.?\d*$/;
          if (v === '' || numRe.test(v)) {
            // 맨 앞자리 0 실시간 제거 — "05"→"5", "007"→"7" (단 "0"·"0.5"는 유지)
            if (/^-?0\d/.test(v)) v = v.replace(/^(-?)0+(\d)/, '$1$2');
            setDraft(v);
            const n = Number(v);
            if (!Number.isNaN(n) && v !== '' && v !== '-') onChange(Math.max(min, max !== undefined ? Math.min(max, n) : n));
            else if (v === '') onChange(0);
          }
        }}
        className={small ? 'h-9 text-sm tabular-nums' : 'h-10 text-base tabular-nums font-semibold'}
        aria-describedby={descId}
        placeholder={currency ? '0' : ''}
      />
      {currency && value > 0 && (
        <div className="mt-0.5 text-xs font-semibold tabular-nums" style={{ color: PAL.mute }}>
          ₩{value.toLocaleString('ko-KR')}
        </div>
      )}
    </div>
  );
}

// 수수료·카드% 전용 input — 사용자 입력 중에는 외부 sync 차단하여 자유 입력 보장.
// value는 0~1 소수, 화면 표시는 0~100 (10단위 반올림 — 4.5%·30% 등 표현 가능).
function PercentInput({
  value,
  onChange,
  step = 1,
  ariaLabel,
}: {
  value: number;
  onChange: (n: number) => void;
  step?: number;
  ariaLabel?: string;
}) {
  // 표시는 소수 둘째 자리까지(4.55% 등) — 계산값과 화면 값이 갈리지 않게(감사 F18)
  const show = (v: number) => String(Math.round(v * 10000) / 100);
  const [draft, setDraft] = useState(show(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setDraft(show(value));
  }, [value, focused]);

  return (
    <input
      type="number"
      step={step}
      min={0}
      max={100}
      value={draft}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false);
        const n = Number(draft);
        if (Number.isNaN(n) || draft === '') {
          setDraft('0');
          onChange(0);
        } else {
          // 0~100% 범위로 제한(오타 300 등 방지 — 감사 F15)
          const c = Math.min(100, Math.max(0, n));
          setDraft(String(c));
          onChange(c / 100);
        }
      }}
      onChange={(e) => {
        setDraft(e.target.value);
        const n = Number(e.target.value);
        if (!Number.isNaN(n) && e.target.value !== '') onChange(Math.min(100, Math.max(0, n)) / 100);
      }}
      className="h-10 w-full rounded-lg border bg-white px-2.5 text-right text-sm tabular-nums focus:outline-none focus:ring-2"
      style={{ borderColor: PAL.line }}
      aria-label={ariaLabel ?? '비율 %'}
      title={`${ariaLabel ?? '비율'} — 0~100 사이 백분율 입력 (예: 30 = 30%). 천분위까지 자동 반영.`}
    />
  );
}

function ModeToggle({
  off,
  on,
  checked,
  onChange,
  hint,
}: {
  off: string;
  on: string;
  checked: boolean;
  onChange: (b: boolean) => void;
  hint?: string;
}) {
  const tip = hint ?? `현재: ${checked ? on : off}. 클릭하여 전환.`;
  return (
    <div className="inline-flex items-center overflow-hidden rounded-full border bg-white text-xs" style={{ borderColor: PAL.line }} title={tip}>
      <button
        type="button"
        onClick={() => onChange(false)}
        className="px-2.5 py-0.5 font-semibold"
        style={{ backgroundColor: !checked ? PAL.rose : 'transparent', color: !checked ? '#fff' : PAL.inkSoft }}
        title={`${off} 모드로 전환`}
        aria-label={`${off} 모드로 전환`}
      >
        {off}
      </button>
      <button
        type="button"
        onClick={() => onChange(true)}
        className="px-2.5 py-0.5 font-semibold"
        style={{ backgroundColor: checked ? PAL.rose : 'transparent', color: checked ? '#fff' : PAL.inkSoft }}
        title={`${on} 모드로 전환`}
        aria-label={`${on} 모드로 전환`}
      >
        {on}
      </button>
    </div>
  );
}

const TONE_COLOR: Record<string, string> = {
  rose: PAL.rose,
  emerald: PAL.emerald,
  violet: PAL.violet,
  amber: PAL.amber,
  ink: PAL.ink,
  teal: PAL.teal,
};

function BigStat({
  label,
  value,
  tone,
  tooltip,
  secondary,
}: {
  label: string;
  value: string;
  tone: keyof typeof TONE_COLOR;
  tooltip?: string;
  secondary?: string;
}) {
  return (
    <div className="rounded-2xl border bg-white p-4 elev-sm" style={{ borderColor: PAL.line }}>
      <div className="flex items-start gap-1 text-sm font-bold" style={{ color: PAL.inkSoft }}>
        <span>{label}</span>
        {tooltip && <InfoTip label={label} text={tooltip} />}
      </div>
      <div className="mt-1.5 whitespace-nowrap text-3xl font-black tracking-tight tabular-nums" style={{ color: TONE_COLOR[tone] }}>
        {value}
      </div>
      {secondary && (
        <div className="mt-1.5 text-xs font-semibold tabular-nums leading-relaxed" style={{ color: PAL.inkSoft }}>
          {secondary}
        </div>
      )}
    </div>
  );
}

// 입력칸 위 작은 라벨 + 말풍선 도움말
function FieldLabel({ text, tip }: { text: string; tip: string }) {
  return (
    <div className="-mb-1 flex items-center gap-1 text-xs font-semibold" style={{ color: PAL.inkSoft }}>
      <span>{text}</span>
      <InfoTip label={text} text={tip} />
    </div>
  );
}

// 섹션 제목 아이콘 칩 — 파스텔 바탕 + 진한색 선형 SVG (장식이므로 aria-hidden)
const TONE_PALE: Record<string, string> = {
  rose: PAL.rosePale, emerald: PAL.emeraldPale, violet: PAL.violetPale, amber: PAL.amberPale,
  ink: PAL.line, teal: PAL.tealPale, sky: PAL.skyPale, orange: PAL.orangePale, red: PAL.redPale,
};
function SecIcon({ icon: Icon, tone }: { icon: LucideIcon; tone: keyof typeof TONE_PALE }) {
  const fg = (PAL as Record<string, string>)[tone] ?? PAL.ink;
  return (
    <span className="sec-icon" style={{ backgroundColor: TONE_PALE[tone], color: fg }} aria-hidden="true">
      <Icon className="size-4" strokeWidth={2.2} />
    </span>
  );
}

// 일정 유형별 SVG 아이콘 — 색 + 모양 이중 구분(색약 사용자도 유형 식별)
const STOP_ICON: Record<StopType, LucideIcon> = {
  departure: Flag,
  waypoint: Signpost,
  sight: Camera,
  meal: Utensils,
  experience: Ticket,
  arrival: FlagTriangleRight,
};

// 한눈에 보는 결론 — 결과값을 "판정 1줄 + 핵심 수치 3개 + 쉬운 설명"으로 요약 (보고문 상단)
function VerdictSummary({
  salePrice,
  groupCost,
  avgCost,
  partyTotal,
  channels,
  bepByChannel,
  tiered = false,
}: {
  salePrice: number;
  tiered?: boolean;
  groupCost: number;
  avgCost: number | null;
  partyTotal: number;
  channels: ChannelState[];
  bepByChannel: { channelCode: string; breakEvenN: number | null }[];
}) {
  const beps = bepByChannel
    .filter((b) => channels.some((c) => c.code === b.channelCode))
    .map((b) => b.breakEvenN)
    .filter((n): n is number => n !== null);
  const minPax = beps.length > 0 ? Math.min(...beps) : null;
  const safePax = beps.length > 0 ? Math.max(...beps) : null;
  const unreachable = channels.length - beps.length;
  // 현재 인원 기준 채널별 예상 이익 = 수령액 × 인원 − (1인 개별 원가 × 인원 + 공통비) — 반올림 전 정밀값(수익표와 동일 기준)
  const profits = channels.map((c) => ({
    name: c.name,
    v: salePrice * (1 - c.commission - c.cardFee) * partyTotal - groupCost,
  }));
  const best = profits.reduce((a, b) => (b.v > a.v ? b : a), profits[0] ?? { name: '', v: 0 });
  const worst = profits.reduce((a, b) => (b.v < a.v ? b : a), profits[0] ?? { name: '', v: 0 });

  type Tone = { label: string; color: string; bg: string; text: string };
  let tone: Tone;
  // 현재 인원 판정은 '실제 예상 이익의 부호'로 한다(구분 인원 모드에서 숫자는 흑자인데 판정은 적자로 나오던 모순 — 재검증 F2).
  // 손익분기 인원(성인 기준 가정)은 '몇 명 더' 안내에만 쓴다. 0.5원 미만은 0으로 본다.
  const positive = profits.filter((p) => p.v >= -0.5).length;
  const adultNote = tiered ? '(성인 요금 기준) ' : '';
  if (channels.length === 0) {
    tone = { label: '채널 설정 필요', color: PAL.violet, bg: PAL.violetPale, text: '켜진 판매 채널이 없습니다. 위 ‘판매 채널’에서 1개 이상 체크해 주시면 흑자 여부를 판정해 드립니다.' };
  } else if (partyTotal === 0) {
    tone = minPax === null
      ? { label: '적자 구조', color: PAL.red, bg: PAL.redPale, text: `어느 채널로 팔아도 수수료를 빼면 1인 개별비조차 회수하지 못합니다. 판매가를 올리시거나 원가를 줄여 주세요.` }
      : { label: '인원 입력 필요', color: PAL.violet, bg: PAL.violetPale, text: `${adultNote}최소 ${minPax}명부터 흑자가 시작됩니다. 인원을 입력하시면 지금 출발해도 되는지 판정해 드립니다.` };
  } else if (positive === channels.length) {
    tone = { label: '전 채널 흑자', color: PAL.emerald, bg: PAL.emeraldPale, text: `현재 ${partyTotal}명이면 켜진 모든 채널에서 흑자입니다. 지금 조건으로 출발을 확정하셔도 됩니다.` };
  } else if (positive > 0) {
    const more = safePax !== null && unreachable === 0 && partyTotal < safePax ? ` ${adultNote}${safePax - partyTotal}명을 더 모으시면 모든 채널에서 흑자입니다.` : '';
    const never = unreachable > 0 ? ` ${unreachable}개 채널은 ${tiered ? '성인 요금 기준으로는 ' : '지금 판매가로는 '}인원과 관계없이 적자입니다.` : '';
    tone = { label: '일부 채널만 흑자', color: PAL.amber, bg: PAL.amberPale, text: `현재 ${partyTotal}명은 ${channels.length}개 채널 중 ${positive}개에서 흑자입니다.${more}${never}` };
  } else if (minPax === null) {
    tone = { label: '적자 구조', color: PAL.red, bg: PAL.redPale, text: `어느 채널로 팔아도 수수료를 빼면 1인 원가를 회수하지 못합니다. 판매가를 올리시거나 원가를 줄여 주세요.` };
  } else {
    tone = { label: '현재 인원 적자', color: PAL.red, bg: PAL.redPale, text: `현재 ${partyTotal}명으로는 모든 채널이 적자입니다. ${adultNote}최소 ${Math.max(1, minPax - partyTotal)}명을 더 모으셔야 흑자가 시작됩니다.` };
  }
  // 1인당 남는 금액 = 판매가 − 평균 1인 원가(인원 0이면 공통비를 나눌 수 없어 표시하지 않음 — 감사 F6)
  const marginPerHead = avgCost !== null ? salePrice - avgCost : null;

  return (
    <section className="rounded-2xl border p-4 sm:p-5" style={{ borderColor: tone.color, backgroundColor: PAL.surface }} aria-label="한눈에 보는 결론">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-bold tracking-wide" style={{ color: PAL.mute }}>한눈에 보는 결론</span>
        <span className="inline-flex items-center rounded-full px-3 py-1 text-sm font-black" style={{ backgroundColor: tone.bg, color: tone.color }}>
          {tone.label}
        </span>
      </div>
      <p className="mt-2 text-base font-semibold leading-relaxed" style={{ color: PAL.ink }}>{tone.text}</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-3">
        <div className="rounded-xl p-3" style={{ backgroundColor: PAL.bg }}>
          <div className="text-xs font-bold" style={{ color: PAL.mute }}>1인당 남는 금액 (수수료 전)</div>
          <div className="mt-1 text-xl font-black tabular-nums" style={{ color: marginPerHead === null ? PAL.mute : marginPerHead >= 0 ? PAL.emerald : PAL.red }}>{marginPerHead === null ? '—' : won(marginPerHead)}</div>
          <div className="mt-0.5 text-xs tabular-nums" style={{ color: PAL.inkSoft }}>{avgCost === null ? '인원을 입력하시면 계산됩니다' : `판매가 ${won(salePrice)} − 평균 1인 원가 ${won(avgCost)}`}</div>
        </div>
        <div className="rounded-xl p-3" style={{ backgroundColor: PAL.bg }}>
          <div className="text-xs font-bold" style={{ color: PAL.mute }}>흑자 시작 인원</div>
          <div className="mt-1 text-xl font-black tabular-nums" style={{ color: PAL.ink }}>
            {minPax === null ? '없음' : safePax !== null && safePax !== minPax ? `${minPax}~${safePax}명` : `${minPax}명`}
          </div>
          <div className="mt-0.5 text-xs" style={{ color: PAL.inkSoft }}>
            {minPax === null ? '판매가 인상 필요' : safePax !== minPax ? '수수료 낮은 채널 ~ 높은 채널' : '켜진 채널 공통'}{tiered ? ' · 성인 요금 기준' : ''}
          </div>
        </div>
        <div className="rounded-xl p-3" style={{ backgroundColor: PAL.bg }}>
          <div className="text-xs font-bold" style={{ color: PAL.mute }}>현재 인원 예상 이익</div>
          <div className="mt-1 text-xl font-black tabular-nums" style={{ color: partyTotal === 0 ? PAL.mute : best.v >= 0 ? PAL.emerald : PAL.red }}>
            {partyTotal === 0 ? '—' : won(best.v)}
          </div>
          <div className="mt-0.5 text-xs" style={{ color: PAL.inkSoft }}>
            {partyTotal === 0 ? '인원 입력 시 계산' : profits.length > 1 ? `최고 ${best.name} · 최저 ${worst.name} ${won(worst.v)}` : `${partyTotal}명 기준`}
          </div>
        </div>
      </div>
    </section>
  );
}

function Stat({ label, value, mini }: { label: string; value: string; mini?: boolean }) {
  return (
    <div className={mini ? 'text-right' : ''}>
      <div className="text-xs font-semibold" style={{ color: PAL.mute }}>{label}</div>
      <div className="text-sm font-black" style={{ color: PAL.ink }}>{value}</div>
    </div>
  );
}

function SummaryBox({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: keyof typeof TONE_COLOR;
}) {
  return (
    <div className="rounded-xl border bg-white p-4 text-center" style={{ borderColor: PAL.line }}>
      <div className="text-sm font-semibold" style={{ color: PAL.mute }}>{label}</div>
      <div className="mt-1.5 text-2xl font-black tabular-nums" style={{ color: TONE_COLOR[tone] }}>
        {value}
      </div>
    </div>
  );
}

function AddBtn({
  disabled,
  onClick,
  children,
}: {
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border bg-white px-3 text-sm font-bold disabled:opacity-40"
      style={{ borderColor: PAL.line, color: PAL.ink }}
      title={disabled ? '최대 개수에 도달해 더 추가할 수 없습니다' : undefined}
    >
      {children}
    </button>
  );
}

function DeleteBtn({ onClick, label = '이 항목' }: { onClick: () => void; label?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-lg font-bold"
      style={{ color: PAL.red }}
      title={`${label} 삭제`}
      aria-label={`${label} 삭제`}
    >
      ×
    </button>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-xl border border-dashed p-5 text-center text-sm font-medium" style={{ borderColor: PAL.line, color: PAL.mute }}>
      {children}
    </p>
  );
}

function Manual({ num, title, children }: { num: number; title: string; children: React.ReactNode }) {
  return (
    <li className="rounded-lg border bg-white p-3" style={{ borderColor: PAL.line }}>
      <div className="text-xs font-black tracking-wider" style={{ color: PAL.rose }}>STEP {num}</div>
      <div className="text-base font-bold mt-0.5" style={{ color: PAL.ink }}>{title}</div>
      <div className="mt-1 text-sm leading-relaxed" style={{ color: PAL.inkSoft }}>{children}</div>
    </li>
  );
}

// ──────────────── 플랫폼 소개 카피 (PC 상단 · 모바일 하단) ────────────────
function PlatformPitch({ placement }: { placement: 'top' | 'bottom' }) {
  // 실무 입력이 첫 화면에 오도록 소개 카피는 하단(bottom)에만 둔다 — 'top'은 하위호환용(lg 이상)
  const visibilityClass = placement === 'top' ? 'hidden lg:block' : 'block';
  return (
    <section
      className={`${visibilityClass} rounded-2xl border p-5 sm:p-6`}
      style={{
        borderColor: PAL.line,
        // 단일 톤 부드러운 그라데이션 — 크림(bg)에서 rosePale로만 자연스럽게
        background: `linear-gradient(135deg, ${PAL.bg} 0%, ${PAL.rosePale} 100%)`,
      }}
      aria-label="플랫폼 소개"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span
          className="inline-flex items-center gap-1.5 rounded-full bg-white/90 px-3 py-1 text-xs font-black tracking-widest backdrop-blur-sm ring-1"
          style={{ color: PAL.rose, boxShadow: `inset 0 0 0 1px ${PAL.rosePale}` }}
        >
          ✦ 통합 여행상품 기획 솔루션
        </span>
        <span className="text-[11px] font-bold uppercase tracking-wider" style={{ color: PAL.mute }}>
          for Inbound Tour Designers
        </span>
      </div>

      <h2
        className="mt-3 text-lg font-black leading-tight sm:text-xl lg:text-2xl"
        style={{ color: PAL.ink }}
      >
        여행상품 기획, <span style={{ color: PAL.rose }}>더 이상 복잡하게 고민하지 마세요.</span>
      </h2>

      <p className="mt-3 text-sm leading-relaxed sm:text-[15px]" style={{ color: PAL.inkSoft }}>
        패키지 상품 구성부터 <strong style={{ color: PAL.ink }}>동선 설계</strong>,
        {' '}<strong style={{ color: PAL.ink }}>소요 시간 배분</strong>, 체험 콘텐츠 구성, 장소별 매력 포인트 정리,
        {' '}<strong style={{ color: PAL.ink }}>직·간접 판매 채널별 판매가 설정</strong>,
        {' '}그리고 <strong style={{ color: PAL.rose }}>BEP(손익분기점) 인원 산정</strong>까지 —
        {' '}여행 일정 기획 과정에서 반복적으로 발생하는 핵심 고민을 한 번에 해결할 수 있는 플랫폼입니다.
      </p>

      <p className="mt-2.5 text-sm leading-relaxed sm:text-[15px]" style={{ color: PAL.inkSoft }}>
        여행사가 보다 효율적으로 상품을 설계하고, 수익성을 검토하며, 실제 판매까지 연결할 수 있도록 지원하는
        {' '}<strong style={{ color: PAL.ink }}>실무 중심의 통합 여행상품 기획 솔루션</strong>입니다.
      </p>

      {/* 핵심 키워드 칩 — 동일 surface 톤 + 좌측 컬러 dot으로 의미 구분 (단조 무드) */}
      <div className="mt-4 flex flex-wrap gap-1.5">
        {[
          { label: '동선 설계', color: PAL.violet },
          { label: '시간 배분', color: PAL.amber },
          { label: '체험 콘텐츠', color: PAL.orange },
          { label: '채널별 단가', color: PAL.emerald },
          { label: 'BEP 산정', color: PAL.rose },
        ].map((chip) => (
          <span
            key={chip.label}
            className="inline-flex items-center gap-1.5 rounded-full bg-white/90 px-2.5 py-1 text-xs font-bold ring-1"
            style={{ color: PAL.inkSoft, boxShadow: `inset 0 0 0 1px ${PAL.line}` }}
          >
            <span className="inline-block size-1.5 rounded-full" style={{ backgroundColor: chip.color }} aria-hidden="true" />
            {chip.label}
          </span>
        ))}
      </div>
    </section>
  );
}
