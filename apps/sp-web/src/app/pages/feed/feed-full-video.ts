import type Hls from 'hls.js';
import type { PlaybackInfo } from '../../core/api/playback.service';
import { releaseVideo } from '../../core/playback/release-video.util';
import {
  buildSourceChain,
  type PlaybackCandidate,
  type PlayerEnvironment,
} from '../watch/player.utils';

/**
 * Where in the scene a preview clip was. Stash builds the clip from short
 * bits spread evenly across the scene, so the share of the clip played is
 * roughly the share of the scene. Never the last few seconds, so there's
 * something left to watch.
 */
export function sceneTimeForClip(
  clipTime: number,
  clipDuration: number,
  sceneDuration: number | null,
): number {
  if (!sceneDuration || !clipDuration || !Number.isFinite(clipDuration)) {
    return 0;
  }
  const share = Math.min(Math.max(clipTime / clipDuration, 0), 1);
  return Math.max(0, Math.min(share * sceneDuration, sceneDuration - 30));
}

/**
 * Where a scene with no preview clip starts in the feed: its first chapter
 * after the opening, else a third of the way in.
 */
export function startWithoutClip(info: Pick<PlaybackInfo, 'duration' | 'markers'>): number {
  const firstChapter = (info.markers ?? [])
    .map((marker) => marker.seconds)
    .filter((seconds) => seconds > 0)
    .sort((a, b) => a - b)[0];
  if (firstChapter !== undefined) {
    return firstChapter;
  }
  return info.duration ? Math.floor(info.duration / 3) : 0;
}

/**
 * The full video of one feed slide: the original file when the browser can
 * play it, else Stash's conversion, moving down the list when one fails (as
 * the full player does). One at a time; stop() lets everything go.
 */
export class FeedFullVideo {
  private hls: Hls | null = null;
  private video: HTMLVideoElement | null = null;
  private chain: PlaybackCandidate[] = [];
  private index = 0;
  private attempt = 0;
  private onFail: (() => void) | null = null;

  constructor(private readonly environment: () => PlayerEnvironment) {}

  /** Starts it at `startAt` seconds; `onFail` when nothing here can play it. */
  start(video: HTMLVideoElement, info: PlaybackInfo, startAt: number, onFail: () => void): boolean {
    this.stop();
    this.video = video;
    this.onFail = onFail;
    this.chain = buildSourceChain(info, this.environment());
    this.index = 0;
    if (this.chain.length === 0) {
      return false;
    }
    video.onerror = () => this.next(startAt);
    void this.play(this.chain[0], startAt);
    return true;
  }

  stop(): void {
    this.attempt += 1;
    this.hls?.destroy();
    this.hls = null;
    if (this.video) {
      this.video.onerror = null;
      releaseVideo(this.video);
    }
    this.video = null;
    this.onFail = null;
  }

  private next(fallbackTime: number): void {
    const video = this.video;
    const at = video && video.currentTime > 0 ? video.currentTime : fallbackTime;
    this.index += 1;
    const candidate = this.chain[this.index];
    if (!candidate) {
      const onFail = this.onFail;
      this.stop();
      onFail?.();
      return;
    }
    void this.play(candidate, at);
  }

  private async play(candidate: PlaybackCandidate, startAt: number): Promise<void> {
    const video = this.video;
    if (!video) {
      return;
    }
    const attempt = ++this.attempt;
    this.hls?.destroy();
    this.hls = null;
    if (candidate.engine === 'hls.js') {
      try {
        const { default: HlsClass } = await import('hls.js');
        if (attempt !== this.attempt) {
          return;
        }
        const hls = new HlsClass({ startPosition: startAt, maxBufferLength: 20 });
        hls.on(HlsClass.Events.ERROR, (_event, data) => {
          if (data.fatal && attempt === this.attempt) {
            this.next(startAt);
          }
        });
        hls.loadSource(candidate.source.url);
        hls.attachMedia(video);
        this.hls = hls;
      } catch {
        this.next(startAt);
        return;
      }
    } else {
      video.src = candidate.source.url;
      const seek = () => {
        video.removeEventListener('loadedmetadata', seek);
        if (startAt > 0 && attempt === this.attempt) {
          video.currentTime = startAt;
        }
      };
      video.addEventListener('loadedmetadata', seek);
      video.load();
    }
    void video.play().catch(() => undefined);
  }
}
