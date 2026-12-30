import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { moveSidecars, sidecarsOf } from './sidecar-files.util';

describe('sidecar files', () => {
  let root: string;
  const make = (rel: string) => {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), 'x');
  };
  const at = (rel: string) => path.join(root, rel);

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'sidecars-'));
  });

  it('finds a video’s subtitles and funscripts, with tags, but not another video’s', async () => {
    make('In/Scene.mp4');
    make('In/Scene.srt');
    make('In/Scene.en.forced.srt');
    make('In/Scene.funscript');
    make('In/Scene.roll.funscript');
    make('In/Scene.nfo');
    make('In/Scenery.srt');
    make('In/Scene.Part2.mp4');
    make('In/Scene.Part2.srt');
    expect(
      (await sidecarsOf(at('In/Scene.mp4'))).map((file) => path.basename(file)),
    ).toEqual([
      'Scene.en.forced.srt',
      'Scene.funscript',
      'Scene.roll.funscript',
      'Scene.srt',
    ]);
  });

  it('leaves a subtitle to a sibling video of any type Stash scans, VOB too', async () => {
    make('In/Scene.mp4');
    make('In/Scene.Part2.vob');
    make('In/Scene.Part2.srt');
    make('In/Scene.Part3.3g2');
    make('In/Scene.Part3.srt');
    expect(await sidecarsOf(at('In/Scene.mp4'))).toEqual([]);
  });

  it('gives another video only what is its own name, or its name and a tag', async () => {
    make('In/Scene.mp4');
    make('In/Scene.en.mp4');
    // Not "Scene.en" and a tag: so it's this video's ("-US" is no tag).
    make('In/Scene.en-US.srt');
    // "Scene.en" and a tag of its own: the other video's.
    make('In/Scene.en.forced.srt');
    expect(
      (await sidecarsOf(at('In/Scene.mp4'))).map((file) => path.basename(file)),
    ).toEqual(['Scene.en-US.srt']);
  });

  it('keeps a subtitle’s tag when the video is renamed to a name with that tag', async () => {
    make('In/Scene.mp4');
    make('In/Scene.en.srt');
    // Found before the move, as the organizer does.
    const sidecars = await sidecarsOf(at('In/Scene.mp4'));
    renameSync(at('In/Scene.mp4'), at('In/Scene.en.mp4'));
    await moveSidecars(sidecars, at('In/Scene.mp4'), at('In/Scene.en.mp4'));
    expect(existsSync(at('In/Scene.en.en.srt'))).toBe(true);
  });

  it('moves them with the video to its new name, keeping their tags', async () => {
    make('In/Old Name.mp4');
    make('In/Old Name.en.srt');
    make('In/Old Name.funscript');
    mkdirSync(at('Out/Studio'), { recursive: true });
    const result = await moveSidecars(
      await sidecarsOf(at('In/Old Name.mp4')),
      at('In/Old Name.mp4'),
      at('Out/Studio/New Name.mp4'),
    );
    expect(result.failed).toEqual([]);
    expect(existsSync(at('Out/Studio/New Name.en.srt'))).toBe(true);
    expect(existsSync(at('Out/Studio/New Name.funscript'))).toBe(true);
    expect(existsSync(at('In/Old Name.en.srt'))).toBe(false);
  });

  it('never overwrites a file already at the new place', async () => {
    make('In/A.mp4');
    make('In/A.srt');
    make('Out/B.srt');
    const result = await moveSidecars(
      await sidecarsOf(at('In/A.mp4')),
      at('In/A.mp4'),
      at('Out/B.mp4'),
    );
    expect(result.moved).toEqual([]);
    expect(result.failed).toEqual([
      expect.stringContaining('is already there'),
    ]);
    expect(existsSync(at('In/A.srt'))).toBe(true);
    expect(readFileSync(at('Out/B.srt'), 'utf8')).toBe('x');
  });

  it('does nothing when the name and folder didn’t change, or the folder is gone', async () => {
    make('In/A.mp4');
    make('In/A.srt');
    expect(
      await moveSidecars(
        await sidecarsOf(at('In/A.mp4')),
        at('In/A.mp4'),
        at('In/A.mp4'),
      ),
    ).toEqual({
      moved: [],
      failed: [],
    });
    expect(await sidecarsOf(at('Nowhere/A.mp4'))).toEqual([]);
  });
});
