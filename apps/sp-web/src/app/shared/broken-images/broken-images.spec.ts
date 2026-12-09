import { Injector, createEnvironmentInjector, runInInjectionContext } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BROKEN_IMAGE_RETRY_MS, BrokenImages } from './broken-images';

describe('BrokenImages', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function make() {
    const injector = createEnvironmentInjector([], TestBed.inject(Injector) as never);
    const images = runInInjectionContext(injector, () => new BrokenImages());
    return { images, injector };
  }

  it('shows a picture that didn’t load as none, then tries it again a minute later', () => {
    const { images } = make();

    images.failed('/frame');
    expect(images.has('/frame')).toBe(true);

    vi.advanceTimersByTime(BROKEN_IMAGE_RETRY_MS - 1);
    expect(images.has('/frame')).toBe(true);
    vi.advanceTimersByTime(1);
    expect(images.has('/frame')).toBe(false);
  });

  it('waits a full minute again when it fails again', () => {
    const { images } = make();

    images.failed('/frame');
    vi.advanceTimersByTime(BROKEN_IMAGE_RETRY_MS / 2);
    images.failed('/frame');
    vi.advanceTimersByTime(BROKEN_IMAGE_RETRY_MS / 2);

    expect(images.has('/frame')).toBe(true);
    vi.advanceTimersByTime(BROKEN_IMAGE_RETRY_MS / 2);
    expect(images.has('/frame')).toBe(false);
  });

  it('stops waiting when the page closes', () => {
    const { images, injector } = make();

    images.failed('/frame');
    injector.destroy();

    expect(vi.getTimerCount()).toBe(0);
  });
});
