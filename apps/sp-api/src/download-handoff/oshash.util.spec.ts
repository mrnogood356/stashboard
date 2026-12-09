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
    const file = join(dir, 'sixteen.bin');
    // Two 64-bit numbers, 1 and 2; the head and the tail are both the whole file.
    const data = Buffer.alloc(16);
    data.writeBigUInt64LE(1n, 0);
    data.writeBigUInt64LE(2n, 8);
    await writeFile(file, data);

    // (1 + 2) twice, plus 16 bytes.
    await expect(oshash(file)).resolves.toBe('0000000000000016');
  });

  it('gives the same hash as Stash’s own test for “hello world”', async () => {
    const file = join(dir, 'hello.txt');
    await writeFile(file, 'hello world');

    // The expected value comes from Stash's oshash_test.go.
    await expect(oshash(file)).resolves.toBe('d3e392dee38cd4df');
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

  it('has none for a file of 8 bytes or less, as in Stash', async () => {
    const file = join(dir, 'eight.bin');
    await writeFile(file, Buffer.alloc(8));

    await expect(oshash(file)).resolves.toBeNull();
  });

  it('wraps around at 64 bits', async () => {
    const file = join(dir, 'wrap.bin');
    const data = Buffer.alloc(16);
    data.writeBigUInt64LE(2n ** 64n - 1n, 0);
    await writeFile(file, data);

    // (2^64 - 1) twice, plus 16, wrapped to 64 bits.
    await expect(oshash(file)).resolves.toBe('000000000000000e');
  });

  it('has no hash for a missing or empty file', async () => {
    const empty = join(dir, 'empty.bin');
    await writeFile(empty, '');

    await expect(oshash(join(dir, 'missing.bin'))).resolves.toBeNull();
    await expect(oshash(empty)).resolves.toBeNull();
  });
});
