import type { execFile } from 'node:child_process';
import { frameTime, videoFrame } from './video-frame.util';

type Run = typeof execFile;

function fakeRun(result: { error?: Error; stdout?: Buffer }) {
  return jest.fn(
    (
      _file: string,
      _args: string[],
      _options: unknown,
      done: (error: Error | null, stdout: Buffer) => void,
    ) => done(result.error ?? null, result.stdout ?? Buffer.alloc(0)),
  );
}

describe('frameTime', () => {
  it('is a third of the way in, or a minute in when the length isn’t known', () => {
    expect(frameTime(1800)).toBe(600);
    expect(frameTime(null)).toBe(60);
    expect(frameTime(0)).toBe(60);
  });
});

describe('videoFrame', () => {
  it('asks ffmpeg for one JPEG frame at that time, the path as its own argument', async () => {
    const run = fakeRun({ stdout: Buffer.from('jpeg') });

    await expect(
      videoFrame('/library/a "b"; rm -rf.mkv', 600.7, run as unknown as Run),
    ).resolves.toEqual(Buffer.from('jpeg'));

    const [command, args] = run.mock.calls[0];
    expect(command).toBe('ffmpeg');
    expect(args).toEqual(
      expect.arrayContaining(['-ss', '600', '-frames:v', '1', 'pipe:1']),
    );
    expect(args[args.indexOf('-i') + 1]).toBe('/library/a "b"; rm -rf.mkv');
  });

  it('is null when ffmpeg fails, is missing, or gives nothing', async () => {
    await expect(
      videoFrame(
        '/x.mkv',
        1,
        fakeRun({ error: new Error('ENOENT') }) as unknown as Run,
      ),
    ).resolves.toBeNull();
    await expect(
      videoFrame('/x.mkv', 1, fakeRun({}) as unknown as Run),
    ).resolves.toBeNull();
  });
});
