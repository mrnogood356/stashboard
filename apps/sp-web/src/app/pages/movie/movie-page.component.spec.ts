import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DiscoverService } from '../../core/api/discover.service';
import { MoviesService } from '../../core/api/movies.service';
import type { MovieDetails } from '../../core/api/movies.types';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';
import { MoviePageComponent } from './movie-page.component';

@Component({ template: '' })
class StubPageComponent {}

const details: MovieDetails = {
  id: 'movie-1',
  title: 'Gören',
  date: '2025-11-06',
  studioId: 'site-1',
  studioName: 'DBM Video',
  coverUrl: 'https://example.com/front.jpg',
  imageUrl: 'https://example.com/wide.jpg',
  duration: 5431,
  performers: [{ id: 'p1', name: 'Someone' }],
  whisparrState: 'NONE',
  whisparrMovieId: null,
  description: 'A movie.',
  url: 'https://studio.example.com/movie',
  backCoverUrl: 'https://example.com/back.jpg',
  trailerUrl: 'https://cdn.example.com/trailer.mp4',
  tagNames: ['Amateur'],
  tags: [{ id: '12', name: 'Amateur' }],
  whisparr: 'OK',
};

describe('MoviePageComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  async function render(movie: MovieDetails) {
    const getMovie = vi.fn().mockReturnValue(of(movie));
    await TestBed.configureTestingModule({
      imports: [MoviePageComponent],
      providers: [
        provideRouter([{ path: '**', component: StubPageComponent }]),
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: of(convertToParamMap({ movieId: movie.id })),
            snapshot: { paramMap: convertToParamMap({ movieId: movie.id }) },
          },
        },
        { provide: MoviesService, useValue: { getMovie } },
        { provide: DiscoverService, useValue: {} },
        { provide: AppNotificationsService, useValue: { success: vi.fn(), error: vi.fn() } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(MoviePageComponent);
    fixture.detectChanges();
    return { fixture, root: fixture.nativeElement as HTMLElement, getMovie };
  }

  it('shows the movie with its trailer, studio’s movies and an Add button', async () => {
    const { root, getMovie, fixture } = await render(details);

    expect(getMovie).toHaveBeenCalledWith('movie-1');
    expect(root.querySelector('[data-testid="movie-title"]')?.textContent).toBe('Gören');
    expect(root.querySelector('[data-testid="movie-trailer"]')?.getAttribute('src')).toBe(
      'https://cdn.example.com/trailer.mp4',
    );
    expect(root.querySelector('[data-testid="movie-studio"]')?.getAttribute('href')).toBe(
      '/movies?studio=site-1&studioName=DBM%20Video',
    );
    expect(root.querySelector('[data-testid="movie-want"]')).toBeTruthy();
    // A category opens the movies in it.
    expect(root.querySelector('[data-testid="movie-category"]')?.getAttribute('href')).toBe(
      '/movies?tags=12&tagNames=Amateur',
    );
    // Performers open from ThePornDB, even while the main catalog is down.
    expect(root.querySelector('a.chip')?.getAttribute('href')).toBe(
      '/performer/p1?provider=THEPORNDB',
    );

    // Added, but Whisparr already had it downloaded.
    (fixture.componentInstance as any).onRequested({
      movieId: 'movie-1',
      whisparrState: 'IN_LIBRARY',
      whisparrMovieId: 3,
    });
    fixture.detectChanges();
    expect(root.querySelector('[data-testid="movie-state"]')?.textContent).toContain('In library');
    expect(root.querySelector('[data-testid="movie-want"]')).toBeNull();

    // A trailer that won't play is hidden, not left broken.
    root.querySelector('video')?.dispatchEvent(new Event('error'));
    fixture.detectChanges();
    expect(root.querySelector('[data-testid="movie-trailer"]')).toBeNull();
  });

  it('says it’s in the library instead of offering to add it', async () => {
    const { root } = await render({ ...details, whisparrState: 'IN_LIBRARY', trailerUrl: null });

    expect(root.querySelector('[data-testid="movie-state"]')?.textContent).toContain('In library');
    expect(root.querySelector('[data-testid="movie-want"]')).toBeNull();
    expect(root.querySelector('[data-testid="movie-trailer"]')).toBeNull();
  });

  it('says to set up Whisparr when it’s off', async () => {
    const { root } = await render({ ...details, whisparrState: null, whisparr: 'OFF' });

    expect(root.querySelector('[data-testid="movie-whisparr-off"]')).toBeTruthy();
    expect(root.querySelector('[data-testid="movie-want"]')).toBeNull();
  });
});
