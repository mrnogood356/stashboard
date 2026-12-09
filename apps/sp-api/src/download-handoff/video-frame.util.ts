import { execFile } from 'node:child_process';

/** ffmpeg gives up on a frame after this long (a slow disk, a broken file). */
const FRAME_TIMEOUT_MS = 20_000;
const FRAME_WIDTH = 640;

/**
 * Where in a video to take its frame: a third of the way in, past the
 * studio intro, or a minute in when the length isn't known.
 */
export function frameTime(duration: number | null | undefined): number {
  return duration && duration > 0 ? Math.floor(duration / 3) : 60;
}

/**
 * One frame of a video file as a JPEG, 640 wide, taken with ffmpeg. Null
 * when ffmpeg isn't installed or can't read the file. The path is passed
 * as an argument, never through a shell.
 */
export function videoFrame(
  file: string,
  atSeconds: number,
  run: typeof execFile = execFile,
): Promise<Buffer | null> {
  return new Promise((resolve) => {
    run(
      'ffmpeg',
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-ss',
        String(Math.max(0, Math.floor(atSeconds))),
        '-i',
        file,
        '-frames:v',
        '1',
        '-vf',
        `scale=${FRAME_WIDTH}:-2`,
        '-f',
        'image2',
        '-c:v',
        'mjpeg',
        '-q:v',
        '5',
        'pipe:1',
      ],
      {
        encoding: 'buffer',
        timeout: FRAME_TIMEOUT_MS,
        maxBuffer: 8 * 1024 * 1024,
        windowsHide: true,
      },
      (error, stdout) => {
        const frame = stdout as unknown as Buffer | undefined;
        resolve(!error && frame && frame.length > 0 ? frame : null);
      },
    );
  });
}
