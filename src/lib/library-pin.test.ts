// 보관함 PIN 서버 검증 단위 테스트 — 마스터·항목 PIN·보호 안 된 항목·형식 오류
import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { checkLibraryPin, pinHashOf } from './library-pin';

const webHash = (id: string, pin: string) => createHash('sha256').update(`${id}:${pin}`).digest('hex');

describe('checkLibraryPin', () => {
  const id = 'item-1';
  const stored = webHash(id, '1234');

  it('should match the client Web Crypto hash format (SHA-256 hex of id:pin)', () => {
    expect(pinHashOf(id, '1234')).toBe(stored);
  });
  it('should pass when the item has no PIN', () => {
    expect(checkLibraryPin(id, '', undefined, '9999')).toBe(true);
  });
  it('should pass with the correct item PIN', () => {
    expect(checkLibraryPin(id, '1234', stored, '9999')).toBe(true);
  });
  it('should pass with the master PIN', () => {
    expect(checkLibraryPin(id, '9999', stored, '9999')).toBe(true);
  });
  it('should not pass with a wrong PIN', () => {
    expect(checkLibraryPin(id, '0000', stored, '9999')).toBe(false);
  });
  it('should not pass with a non 4-digit PIN', () => {
    expect(checkLibraryPin(id, '12345', stored, '9999')).toBe(false);
    expect(checkLibraryPin(id, 'abcd', stored, '9999')).toBe(false);
  });
  it('should not accept the hash of another item id', () => {
    expect(checkLibraryPin('item-2', '1234', stored, '9999')).toBe(false);
  });
});

describe('pinRateOk', () => {
  it('should block the 11th attempt within a minute and recover after the window', async () => {
    const { pinRateOk } = await import('./library-pin');
    const ip = 'rate-test-ip';
    const t0 = 1_000_000;
    for (let i = 0; i < 10; i++) expect(pinRateOk(ip, t0 + i)).toBe(true);
    expect(pinRateOk(ip, t0 + 20)).toBe(false);
    expect(pinRateOk(ip, t0 + 61_000)).toBe(true);
  });
});
