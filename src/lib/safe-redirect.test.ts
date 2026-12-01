// safeFrom 단위 테스트 — 탭·개행·역슬래시·프로토콜 상대 경로 우회 차단
import { describe, it, expect } from 'vitest';
import { safeFrom } from './safe-redirect';

const O = 'https://tour-plan-2026.vercel.app';

describe('safeFrom', () => {
  it('should keep same-origin paths with query', () => {
    expect(safeFrom('/?a=1', O)).toBe('/?a=1');
    expect(safeFrom('/login', O)).toBe('/login');
  });
  it('should fall back to / when empty', () => {
    expect(safeFrom(null, O)).toBe('/');
    expect(safeFrom('', O)).toBe('/');
  });
  it('should not allow external origins', () => {
    for (const bad of ['//evil.example', '/\\evil.example', '/\t/evil.example', '/\n/evil.example', '/\t\\evil.example', 'https://evil.example/x', 'javascript:alert(1)']) {
      expect(safeFrom(bad, O)).toBe('/');
    }
  });
});
