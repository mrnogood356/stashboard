import { open } from 'node:fs/promises';

const CHUNK = 64 * 1024;

/**
 * A file's oshash the way Stash works it out: its size plus the first and
 * last 64 KB read as little-endian 64-bit numbers, as 16 hex digits. Only
 * those two pieces are read, so it's quick even for a large video. Null
 * when the file can't be read or is 8 bytes or less, as in Stash.
 */
export async function oshash(path: string): Promise<string | null> {
  const file = await open(path, 'r').catch(() => null);
  if (!file) {
    return null;
  }
  try {
    const { size } = await file.stat();
    // Stash gives no oshash to a file of 8 bytes or less.
    if (size <= 8) {
      return null;
    }
    // Stash reads whole 8-byte numbers, so a small file's pieces are cut
    // down to a multiple of 8 bytes.
    const length = Math.min(CHUNK, size - (size % 8));
    const head = Buffer.alloc(length);
    const tail = Buffer.alloc(length);
    await file.read(head, 0, length, 0);
    await file.read(tail, 0, length, size - length);
    let sum = BigInt(size);
    for (let at = 0; at < length; at += 8) {
      sum += head.readBigUInt64LE(at) + tail.readBigUInt64LE(at);
    }
    return BigInt.asUintN(64, sum).toString(16).padStart(16, '0');
  } catch {
    return null;
  } finally {
    await file.close().catch(() => undefined);
  }
}
