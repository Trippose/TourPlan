// 일정·동선 계산 — Haversine 거리 + 이동시간 추정 + 일정 요약

const EARTH_KM = 6371;
// 도시 구간 평균 속도 — 서울시 도심 평균 통행속도 통계 (추정, 출처 미명시)
// 외곽·고속 구간은 더 빠르므로 카카오 모빌리티 길찾기 API로 대체 권장
export const DEFAULT_SPEED_KMH = 25;
// 직선거리(Haversine) → 실제 도로 거리 우회 계수 (도시 구간 추정)
// 정확한 값은 카카오 모빌리티 길찾기 API로 대체 권장 (별도 REST 키 필요)
export const ROAD_DETOUR_FACTOR = 1.3;

export interface ItineraryStop {
  productName?: string;
  latitude?: number;
  longitude?: number;
  recommendedStayMin?: number;
  // 이전 카드에서 현재 카드로 오는 이동시간 (분) — 사용자 수동 입력
  // 값이 있으면 좌표 기반 자동 추정을 무시하고 이 값 사용
  travelFromPrevMin?: number;
  // 다일 패키지 일자(1부터). 인접 카드의 일자가 다르면 밤사이 구간 — 이동시간으로 세지 않는다.
  dayNumber?: number;
}

export interface ItineraryLeg {
  fromIndex: number;
  toIndex: number;
  km: number | null;
  minutes: number | null;
  // 일자 경계(숙박) 구간 — 거리·시간을 계산하지 않고 합계에서 제외
  overnight?: boolean;
}

export interface ItinerarySummary {
  legs: ItineraryLeg[];
  totalStayMin: number;
  totalTravelMin: number;
  totalMin: number;
}

// 두 좌표 간 Haversine 거리 (km)
export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.sqrt(a));
}

// 거리(km) → 이동시간(분), 평균속도 가정
export function travelMinutes(km: number, speedKmh = DEFAULT_SPEED_KMH): number {
  return (km / speedKmh) * 60;
}

// 일정 합산. 좌표가 없는 인접 쌍은 km/minutes null로 표시.
export function computeItinerary(
  stops: ItineraryStop[],
  speedKmh = DEFAULT_SPEED_KMH,
): ItinerarySummary {
  let totalStayMin = 0;
  let totalTravelMin = 0;
  const legs: ItineraryLeg[] = [];

  for (let i = 0; i < stops.length; i++) {
    totalStayMin += stops[i].recommendedStayMin ?? 0;
    if (i > 0) {
      const a = stops[i - 1];
      const b = stops[i];
      // 다른 날로 넘어가는 구간(숙박) — 이동이 아니므로 합계·도착시각 누적에서 제외(2026-12 실측 결함 수정)
      if (a.dayNumber !== undefined && b.dayNumber !== undefined && a.dayNumber !== b.dayNumber) {
        legs.push({ fromIndex: i - 1, toIndex: i, km: null, minutes: null, overnight: true });
        continue;
      }
      // 거리 — 좌표가 있을 때만 자동 추정 (override 있어도 거리는 그대로 표시)
      let km: number | null = null;
      if (
        typeof a.latitude === 'number' &&
        typeof a.longitude === 'number' &&
        typeof b.latitude === 'number' &&
        typeof b.longitude === 'number'
      ) {
        const directKm = haversineKm(a.latitude, a.longitude, b.latitude, b.longitude);
        km = directKm * ROAD_DETOUR_FACTOR;
      }
      // 시간 — override 우선, 없으면 좌표 기반 추정
      // 추정값은 구간 단위로 정수 분 반올림 — 표시("N분")와 도착시각 누적이 같은 값을 쓰게 해
      // 합계 행의 ±1분 모순(표시는 반올림, 누적은 소수)을 차단한다.
      let min: number | null;
      if (typeof b.travelFromPrevMin === 'number' && b.travelFromPrevMin >= 0) {
        min = b.travelFromPrevMin;
      } else if (km !== null) {
        min = Math.round(travelMinutes(km, speedKmh));
      } else {
        min = null;
      }
      if (min !== null) totalTravelMin += min;
      legs.push({ fromIndex: i - 1, toIndex: i, km, minutes: min });
    }
  }
  const roundedTravel = Math.round(totalTravelMin);
  return {
    legs,
    totalStayMin,
    totalTravelMin: roundedTravel,
    totalMin: totalStayMin + roundedTravel,
  };
}

// "Nh Mm" 포맷
export function formatMin(min: number): string {
  // 먼저 분 단위로 반올림한 뒤 시·분으로 나눈다 — 119.6분이 "1시간 60분"으로 표시되던 문제 방지
  const total = Math.round(min);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}분`;
  if (m === 0) return `${h}시간`;
  return `${h}시간 ${m}분`;
}
