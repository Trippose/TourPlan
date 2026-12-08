// 일정·동선 계산 단위 테스트

import { describe, it, expect } from 'vitest';
import { computeItinerary, formatMin, haversineKm, travelMinutes } from './itinerary';

describe('Haversine 거리', () => {
  it('서울역 ↔ 인천공항 약 47km (40~55km 범위)', () => {
    const km = haversineKm(37.5546, 126.9707, 37.4602, 126.4407);
    expect(km).toBeGreaterThan(40);
    expect(km).toBeLessThan(55);
  });

  it('같은 좌표는 0km', () => {
    expect(haversineKm(37.55, 126.97, 37.55, 126.97)).toBeCloseTo(0, 5);
  });
});

describe('travelMinutes', () => {
  it('30km @ 30km/h = 60분', () => {
    expect(travelMinutes(30, 30)).toBe(60);
  });
  it('15km @ 30km/h = 30분', () => {
    expect(travelMinutes(15, 30)).toBe(30);
  });
});

describe('computeItinerary', () => {
  it('체류시간 합산 + 좌표 있는 인접쌍만 이동시간', () => {
    const r = computeItinerary([
      { recommendedStayMin: 30 }, // 좌표 없음
      { recommendedStayMin: 60, latitude: 37.55, longitude: 126.97 },
      { recommendedStayMin: 45, latitude: 37.5, longitude: 126.95 },
    ]);
    expect(r.totalStayMin).toBe(135);
    expect(r.legs).toHaveLength(2);
    expect(r.legs[0].km).toBeNull(); // 첫 좌표 없음 → null
    expect(r.legs[1].km).toBeGreaterThan(0);
    expect(r.totalMin).toBeGreaterThan(r.totalStayMin);
  });

  it('좌표 전무 시 totalTravelMin = 0', () => {
    const r = computeItinerary([
      { recommendedStayMin: 60 },
      { recommendedStayMin: 90 },
    ]);
    expect(r.totalTravelMin).toBe(0);
    expect(r.totalMin).toBe(150);
  });

  // 회귀 방지 (2026-06-11): 추정 이동시간이 소수면 표시("N분" 반올림)와 도착시각 누적(소수)이
  // 어긋나 합계 행이 ±1분 모순됐다. 추정 leg는 정수 분이어야 한다.
  it('추정 leg minutes는 정수 — 표시·누적 시각 일치 보장', () => {
    const r = computeItinerary([
      { recommendedStayMin: 90, latitude: 37.579617, longitude: 126.977041 }, // 경복궁
      { recommendedStayMin: 60, latitude: 37.563757, longitude: 126.983394 }, // 명동
    ]);
    expect(r.legs[0].minutes).not.toBeNull();
    expect(Number.isInteger(r.legs[0].minutes)).toBe(true);
    // 합계도 정수 leg의 합과 동일
    expect(r.totalTravelMin).toBe(r.legs[0].minutes);
  });

  it('수동 입력 이동시간은 그대로 보존 (override 우선)', () => {
    const r = computeItinerary([
      { recommendedStayMin: 30, latitude: 37.55, longitude: 126.97 },
      { recommendedStayMin: 30, latitude: 37.5, longitude: 126.95, travelFromPrevMin: 12 },
    ]);
    expect(r.legs[0].minutes).toBe(12);
    expect(r.totalTravelMin).toBe(12);
  });
});

describe('totalMin 이중 Math.round 제거 — 정수 일관성', () => {
  it('소수 travelFromPrevMin이 있어도 totalMin은 정수', () => {
    // travelFromPrevMin=7.6 → 그대로 누적되면 totalMin에 소수가 들어갈 수 있다(이중 round 버그).
    // 수동 입력값은 정수(사용자가 숫자 입력)이므로 소수가 들어가는 경우는 자동 추정에서 발생.
    // 좌표 기반 자동 추정 leg: Math.round 한 번만 적용되어야 한다.
    const r = computeItinerary([
      { recommendedStayMin: 60, latitude: 37.5665, longitude: 126.9780 },  // 서울시청
      { recommendedStayMin: 30, latitude: 37.5796, longitude: 126.9770 },  // 경복궁
      { recommendedStayMin: 45, latitude: 37.5640, longitude: 126.9800 },  // 명동
    ]);
    // totalMin = totalStayMin + totalTravelMin — 모두 정수여야 한다
    expect(Number.isInteger(r.totalMin)).toBe(true);
    expect(Number.isInteger(r.totalTravelMin)).toBe(true);
    // totalMin = 합산이 일치
    expect(r.totalMin).toBe(r.totalStayMin + r.totalTravelMin);
  });
});

describe('formatMin', () => {
  it('60분 = "1시간"', () => expect(formatMin(60)).toBe('1시간'));
  it('90분 = "1시간 30분"', () => expect(formatMin(90)).toBe('1시간 30분'));
  it('45분 = "45분"', () => expect(formatMin(45)).toBe('45분'));
});

describe('다일 일정 — 밤사이(일자 경계) 구간은 이동으로 세지 않는다 (2026-12 실측 결함)', () => {
  const A = { latitude: 37.5609, longitude: 126.9863, recommendedStayMin: 10, dayNumber: 1 };
  const B = { latitude: 37.5796, longitude: 126.977, recommendedStayMin: 90, travelFromPrevMin: 16, dayNumber: 1 };
  const C = { latitude: 37.5741, longitude: 126.985, recommendedStayMin: 60, travelFromPrevMin: 3, dayNumber: 2 };
  const D = { latitude: 37.5512, longitude: 126.9882, recommendedStayMin: 60, travelFromPrevMin: 8, dayNumber: 2 };
  it('should exclude the Day1→Day2 leg from total travel and mark it overnight', () => {
    const r = computeItinerary([A, B, C, D]);
    expect(r.totalTravelMin).toBe(16 + 8);
    expect(r.legs[1].overnight).toBe(true);
    expect(r.legs[1].minutes).toBeNull();
    expect(r.totalMin).toBe(10 + 90 + 60 + 60 + 16 + 8);
  });
  it('should keep same-day legs when dayNumber is not given (single-day backward compatible)', () => {
    const strip = (s: Record<string, unknown>) => { const { dayNumber: _d, ...rest } = s; void _d; return rest; };
    const r = computeItinerary([A, B, C, D].map(strip));
    expect(r.totalTravelMin).toBe(16 + 3 + 8);
  });
});

describe('formatMin — 소수 분 올림 경계 (감사 F19: "1시간 60분" 방지)', () => {
  it('should carry 59.6 minutes into the next hour', () => {
    expect(formatMin(119.6)).toBe('2시간');
    expect(formatMin(59.6)).toBe('1시간');
    expect(formatMin(90.4)).toBe('1시간 30분');
  });
});
