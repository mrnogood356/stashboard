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

  it('cuts a small file’s pieces down to whole 8-byte numbers, as Stash does', async () => {
    const file = join(dir, 'twelve.bin');
    // 12 bytes: the pieces are 8 bytes each, the first 8 and bytes 4 to 11.
    const data = Buffer.alloc(12);
    data.writeUInt32LE(1, 0);
    data.writeUInt32LE(2, 4);
    data.writeUInt32LE(3, 8);
    await writeFile(file, data);

    const head = 1n + (2n << 32n);
    const tail = 2n + (3n << 32n);
    const expected = (head + tail + 12n).toString(16).padStart(16, '0');
    await expect(oshash(file)).resolves.toBe(expected);
  });

  it('is just the size for a file under 8 bytes', async () => {
    const file = join(dir, 'tiny.bin');
    await writeFile(file, 'abc');

    await expect(oshash(file)).resolves.toBe('0000000000000003');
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
