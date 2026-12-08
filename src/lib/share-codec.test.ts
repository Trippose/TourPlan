// 공유 링크 코덱 테스트 — 압축 왕복·기존 #q= 하위 호환·QR 한도 내 길이
import { describe, it, expect } from 'vitest';
import { decodeShare, encodeShare } from './share-codec';

const stop = (i: number) => ({
  stopType: 'sight', productName: `경복궁 관람 ${i}`, note: '한복 체험 선택', address: '서울 종로구 사직로 161',
  latitude: 37.5796, longitude: 126.977, stayMin: 90, travelFromPrevMin: '', travelLocked: false, arriveFixed: '',
  dayNumber: 1, tiered: false, unifiedPrice: 3000, applyAgeTier: true, adultPrice: 0, youthPrice: 0, childPrice: 0,
});
const payload = {
  packageName: '서울 시티투어 1일 풀데이 (경복궁·남산·인사동)', productType: 'full-day', nights: 0,
  partyTiered: false, totalPax: 18, vehicles: [{ kind: '유니버스 35인승', capacity: 35, maxBoard: 30, dailyKrw: 650000, days: 1 }],
  guides: [{ language: '영어', dailyKrw: 250000, days: 1 }], stops: [1, 2, 3, 4, 5].map(stop), startTime: '09:00', salePrice: 129000,
};

describe('share-codec', () => {
  it('should round-trip a compressed #z= link', async () => {
    const frag = await encodeShare(payload);
    expect(frag.startsWith('z=')).toBe(true);
    expect(await decodeShare('#' + frag)).toEqual(payload);
  });
  it('should still decode legacy uncompressed #q= links', async () => {
    const legacy = Buffer.from(JSON.stringify(payload)).toString('base64url');
    expect(await decodeShare('#q=' + legacy)).toEqual(payload);
  });
  it('should fit a 5-stop quote within the QR M-level capacity (≈2,331 chars incl. origin)', async () => {
    const frag = await encodeShare(payload);
    const url = `https://tour-plan-2026.vercel.app/#${frag}`;
    const legacyLen = `https://tour-plan-2026.vercel.app/#q=${Buffer.from(JSON.stringify(payload)).toString('base64url')}`.length;
    expect(url.length).toBeLessThan(2331);
    expect(url.length).toBeLessThan(legacyLen);
  });
});
