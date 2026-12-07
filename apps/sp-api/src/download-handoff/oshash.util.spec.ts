import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { oshash } from './oshash.util';

describe('oshash', () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'oshash-'));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('adds the size to the first and last pieces, as Stash does', async () => {
    const file = join(dir, 'one.bin');
    // One 64-bit 1, read once as the head and once as the tail, plus 8 bytes.
    await writeFile(file, Buffer.from([1, 0, 0, 0, 0, 0, 0, 0]));

    await expect(oshash(file)).resolves.toBe('000000000000000a');
  });

  it('reads only the first and last 64 KB of a larger file', async () => {
    const file = join(dir, 'big.bin');
    const data = Buffer.alloc(200 * 1024);
    data.writeBigUInt64LE(2n, 0); // in the head
    data.writeBigUInt64LE(5n, 100 * 1024); // in neither piece
    data.writeBigUInt64LE(3n, data.length - 8); // in the tail
    await writeFile(file, data);

    const expected = (2n + 3n + BigInt(data.length)).toString(16);
    await expect(oshash(file)).resolves.toBe(expected.padStart(16, '0'));
  });

  it('wraps around at 64 bits', async () => {
    const file = join(dir, 'wrap.bin');
    const data = Buffer.alloc(8);
    data.writeBigUInt64LE(2n ** 64n - 1n, 0);
    await writeFile(file, data);

    // (2^64 - 1) twice, plus 8, wrapped to 64 bits.
    await expect(oshash(file)).resolves.toBe('0000000000000006');
  });

  it('has no hash for a missing or empty file', async () => {
    const empty = join(dir, 'empty.bin');
    await writeFile(empty, '');

    await expect(oshash(join(dir, 'missing.bin'))).resolves.toBeNull();
    await expect(oshash(empty)).resolves.toBeNull();
  });
});
