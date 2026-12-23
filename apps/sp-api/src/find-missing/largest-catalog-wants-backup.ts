import { MAX_WANTS, WANT_LIMITS } from './catalog-wants.service';

/**
 * The biggest list of wanted scenes a backup may hold: every one at the
 * longest each part may be, each character as many bytes as it can take
 * in JSON. For the tests that the restore takes it.
 */
export function largestCatalogWantsBackup() {
  // One code point, four bytes in UTF-8.
  const wide = (count: number) => '😀'.repeat(count);
  const id = (prefix: string, index: number) =>
    `${prefix}${index}`.padEnd(WANT_LIMITS.sceneId, 'x');
  return {
    catalogWants: Array.from({ length: MAX_WANTS }, (_, index) => ({
      provider: 'FANSDB',
      sceneId: id('s', index),
      otherIds: Array.from({ length: WANT_LIMITS.otherIds }, (_, other) =>
        id(`o${other}-`, index),
      ),
      title: wide(WANT_LIMITS.title),
      imageUrl: `http://img/${'p'.repeat(WANT_LIMITS.imageUrl - 11)}`,
      studioName: wide(WANT_LIMITS.studioName),
      releaseDate: wide(WANT_LIMITS.releaseDate),
    })),
  };
}
