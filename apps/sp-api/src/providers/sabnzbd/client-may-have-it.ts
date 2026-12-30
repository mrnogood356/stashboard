/**
 * Errors from a send that the download client may have taken all the same:
 * it took the job and only writing it down failed, or the upload's answer
 * never came back (timed out).
 */
const mayHaveIt = new WeakSet<object>();

export function noteClientHasIt(error: unknown): void {
  if (typeof error === 'object' && error !== null) {
    mayHaveIt.add(error);
  }
}

export function clientMayHaveIt(error: unknown): boolean {
  return typeof error === 'object' && error !== null && mayHaveIt.has(error);
}
