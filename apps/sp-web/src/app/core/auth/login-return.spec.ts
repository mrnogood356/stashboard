import { describe, expect, it } from 'vitest';
import { safeReturnTo } from './login-return';

describe('safeReturnTo', () => {
  it('keeps a page of this app, with its query', () => {
    expect(safeReturnTo('/scene/abc?returnTo=%2Fscenes')).toBe('/scene/abc?returnTo=%2Fscenes');
  });

  it('goes Home for anything else', () => {
    for (const value of [
      null,
      '',
      'scenes',
      '//evil.example',
      '/\\evil.example',
      'https://evil.example',
      '/login',
      '/login?returnTo=%2Fx',
      '/bootstrap',
      `/${'x'.repeat(2001)}`,
    ]) {
      expect(safeReturnTo(value)).toBe('/');
    }
  });
});
