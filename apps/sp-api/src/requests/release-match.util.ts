/** What we know about the scene, to check a release's name against. */
export interface ReleaseMatchScene {
  title: string | null;
  studio: string | null;
  /** YYYY-MM-DD. */
  releaseDate: string | null;
  performers: string[];
  /** The studio's code for the scene, like "ABC-123"; JAV releases go by it. */
  code?: string | null;
}

/**
 * How well a release's name fits the scene. `strong`: it names this scene,
 * not just its studio or performer: the title and one more of studio, date
 * and a performer, or a performer on the scene's date. A performer and the
 * studio alone fit every scene they made there, so they're `partial`, as
 * are studio and date (every scene that studio put out that day) and any
 * one of them (studio alone doesn't count). `weak`: none, or the name has a
 * different date or starts with a different studio, so it's almost surely
 * another scene.
 */
export type ReleaseMatchStrength = 'strong' | 'partial' | 'weak';

export interface ReleaseMatch {
  strength: ReleaseMatchStrength;
  /** What the name has in common with the scene, e.g. "studio", "date". */
  matched: string[];
}

const TITLE_STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'her',
  'his',
  'she',
  'you',
  'are',
  'was',
  'its',
  'part',
]);
/**
 * Words that fill porn titles: they say what happens, not which scene, so a
 * title made of them only counts when the name has all of it. "Scene",
 * "episode" and the like too: a movie's "Scene 1" would otherwise match its
 * "Scene 2" (numbers that short aren't compared).
 */
const COMMON_TITLE_WORDS = new Set([
  'all',
  'amateur',
  'anal',
  'ass',
  'babe',
  'bbc',
  'big',
  'black',
  'blonde',
  'blowjob',
  'boobs',
  'brunette',
  'busty',
  'cock',
  'clip',
  'creampie',
  'cum',
  'deep',
  'dick',
  'double',
  'episode',
  'facial',
  'first',
  'fuck',
  'fucked',
  'fucking',
  'fucks',
  'full',
  'gape',
  'gapes',
  'gaping',
  'get',
  'gets',
  'girl',
  'got',
  'guy',
  'hard',
  'hardcore',
  'horny',
  'hot',
  'huge',
  'interracial',
  'lesbian',
  'masturbation',
  'milf',
  'new',
  'one',
  'petite',
  'pov',
  'pussy',
  'redhead',
  'rough',
  'scene',
  'sex',
  'sexy',
  'slut',
  'small',
  'squirt',
  'squirting',
  'stepbrother',
  'stepdad',
  'stepmom',
  'stepsis',
  'stepsister',
  'takes',
  'teen',
  'thick',
  'threesome',
  'tight',
  'tits',
  'two',
  'video',
  'wet',
  'wife',
  'xxx',
  'young',
]);
const STRENGTH_RANK: Record<ReleaseMatchStrength, number> = {
  strong: 0,
  partial: 1,
  weak: 2,
};

/** Null when we know nothing about the scene to compare with. */
export function matchRelease(
  releaseTitle: string,
  scene: ReleaseMatchScene,
): ReleaseMatch | null {
  const studio = compact(scene.studio ?? '');
  const date = parseDate(scene.releaseDate);
  const performers = scene.performers
    .map((name) => words(name).filter((word) => word.length >= 2))
    .filter((parts) => parts.length > 0);
  // A performer in the studio's name ("Lancelot" at "Lancelot Styles", a
  // creator's own channel) is in every scene there: naming them doesn't
  // say which one.
  const telling = performers.filter(
    (parts) => !(studio.length >= 3 && studio.includes(parts.join(''))),
  );
  // The studio's own name in the release says nothing about the title, and
  // nor do the performers' names: a scene called "Jenna Ivory" would
  // otherwise match every release with her in it twice over.
  const studioWords = new Set(words(scene.studio ?? ''));
  // Both "Jenna" and "Ivory", and "jennaivory" for a title run together.
  const performerWords = new Set([
    ...performers.flat(),
    ...performers.map((parts) => parts.join('')),
  ]);
  const titleWords = [
    ...new Set(
      words(scene.title ?? '').filter(
        (word) =>
          word.length >= 3 &&
          !TITLE_STOPWORDS.has(word) &&
          !studioWords.has(word) &&
          !performerWords.has(word),
      ),
    ),
  ];
  const code = codeWords(scene.code);
  // "Scene 2", "Ep 14": the number names it ("ep" and "14" are too short to
  // be title words, so it's looked for on its own).
  const numbered = sceneNumber(scene.title ?? '');
  if (
    !studio &&
    !date &&
    performers.length === 0 &&
    titleWords.length === 0 &&
    !code &&
    !numbered
  ) {
    return null;
  }

  const releaseWords = words(releaseTitle);
  // The scene's own code ("ABC-123", "abc123") names it, whatever else the
  // release is called: JAV releases are mostly just the code. Both sides are
  // split where letters meet digits, so "SSIS123" and "SSIS-123" match, and
  // "SSIS-1234", "XSSIS-123" and "SSIS-123A" don't.
  // Unless it's dated another day: a code that short or that common
  // ("AB12") can turn up in another studio's release.
  if (code && hasCode(releaseWords, code)) {
    const datedOther =
      date !== null &&
      datesIn(releaseWords).length > 0 &&
      !datesIn(releaseWords).some((found) => sameDate(found, date));
    if (!datedOther) {
      return { strength: 'strong', matched: ['scene code'] };
    }
  }
  const releaseWordSet = new Set(releaseWords);
  const releaseText = ` ${releaseWords.join(' ')} `;
  const releaseCompact = releaseWords.join('');
  const matched: string[] = [];

  const studioMatch = studio.length >= 3 && releaseCompact.includes(studio);
  if (studioMatch) {
    matched.push('studio');
  }

  const dates = datesIn(releaseWords);
  const dateMatch =
    date !== null && dates.some((found) => sameDate(found, date));
  const dateConflict = date !== null && dates.length > 0 && !dateMatch;
  if (dateMatch) {
    matched.push('date');
  }

  const performerHits = telling.filter(
    (parts) =>
      releaseText.includes(` ${parts.join(' ')} `) ||
      (parts.join('').length >= 6 && releaseCompact.includes(parts.join(''))),
  ).length;
  if (performerHits > 0) {
    matched.push(performerHits === 1 ? 'performer' : 'performers');
  }

  const titleHits = titleWords.filter((word) =>
    releaseWordSet.has(word),
  ).length;
  const tellingTitle = titleWords.filter(
    (word) => !COMMON_TITLE_WORDS.has(word) && !/^\d+$/.test(word),
  );
  const tellingHits = tellingTitle.filter((word) =>
    releaseWordSet.has(word),
  ).length;
  const allOfTitle = titleWords.length > 0 && titleHits === titleWords.length;
  // Enough of the title, and of it more than filler ("big", "anal"); a title
  // of filler only counts in full, and three words or more.
  // "Scene 2", "Episode 14": the number names it, so the same number in
  // the release is the title, and another number never is. With its
  // performers known it also takes one of them, or the studio: every movie
  // has a "Scene 1", several out on the same day.
  const numberedHit = numbered ? numberIn(releaseWords, numbered.marker) : null;
  const titleMatch = numbered
    ? numberedHit === numbered.number &&
      (performerHits > 0 || performers.length === 0 || studioMatch)
    : titleWords.length > 0 &&
      titleHits / titleWords.length >= (titleWords.length <= 2 ? 1 : 0.6) &&
      (tellingHits > 0 || (allOfTitle && titleWords.length >= 3)) &&
      // Its performers are known and none is named (or only the studio's
      // own): only all of the title.
      (performerHits > 0 || performers.length === 0 || allOfTitle);
  if (titleMatch) {
    matched.push('title');
  }

  // Scene releases are named "Studio.YY.MM.DD.Performer…": a name that starts
  // with another studio is another studio's scene, even with the same
  // performer on the same day.
  const studioConflict =
    studio.length >= 3 &&
    !studioMatch &&
    otherStudioFirst(
      releaseWords,
      studio,
      // All the title's words, stopwords too: "The.Sunset.24.03.15…".
      new Set([...words(scene.title ?? ''), ...performers.flat()]),
    );

  const signals = [studioMatch, dateMatch, performerHits > 0, titleMatch];
  const count = signals.filter(Boolean).length;
  // Studio and date say which studio and day, not which scene: studios put
  // out several a day. A performer and the studio say whose scene, not
  // which: they made many there. The title names the scene; a performer
  // does on the day.
  // Another number is another scene of the same movie, however much else
  // fits (its performers, on the day).
  const otherNumber =
    numbered !== null &&
    numberedHit !== null &&
    numberedHit !== numbered.number;
  const namesScene =
    !otherNumber &&
    ((titleMatch && count >= 2) || (performerHits > 0 && dateMatch));
  const strength: ReleaseMatchStrength =
    dateConflict || studioConflict
      ? 'weak'
      : namesScene
        ? 'strong'
        : count >= 2 || (count === 1 && !studioMatch)
          ? 'partial'
          : 'weak';

  return { strength, matched };
}

/** Words that number a scene in its movie or series, as titles write them. */
const NUMBER_MARKERS: Record<string, string> = {
  scene: 'scene',
  sc: 'scene',
  episode: 'episode',
  ep: 'episode',
  e: 'episode',
  clip: 'clip',
  part: 'part',
  pt: 'part',
};

/**
 * A title that's only a numbered part, like "Scene 1" or "Episode 14":
 * which kind and the number. Null for any other title.
 */
function sceneNumber(title: string): { marker: string; number: number } | null {
  const parts = words(title);
  if (
    parts.length === 2 &&
    NUMBER_MARKERS[parts[0]] &&
    /^\d{1,4}$/.test(parts[1])
  ) {
    return { marker: NUMBER_MARKERS[parts[0]], number: Number(parts[1]) };
  }
  // Written together: "Scene1", "E03" (one word: "Scene1-2" isn't 12).
  const joined =
    parts.length === 1 ? /^([a-z]+)(\d{1,4})$/.exec(parts[0]) : null;
  return joined && NUMBER_MARKERS[joined[1]]
    ? { marker: NUMBER_MARKERS[joined[1]], number: Number(joined[2]) }
    : null;
}

/**
 * The number after the same kind of marker in the release name
 * ("…Scene.2…", "…Scene2…", "…E02…"), or null when it has none.
 */
function numberIn(releaseWords: string[], marker: string): number | null {
  for (const [index, word] of releaseWords.entries()) {
    const joined = /^([a-z]+)(\d{1,4})$/.exec(word);
    if (joined && NUMBER_MARKERS[joined[1]] === marker) {
      return Number(joined[2]);
    }
    const next = releaseWords[index + 1];
    if (
      NUMBER_MARKERS[word] === marker &&
      next &&
      /^\d{1,4}$/.test(next) &&
      // "…Scene.24.03.15…": that's the date, not scene 24.
      datesIn(releaseWords.slice(index + 1, index + 4)).length === 0
    ) {
      return Number(next);
    }
  }
  return null;
}

/** Best match first; releases we couldn't check go with the strong ones. */
export function compareReleaseMatch(
  left: ReleaseMatch | null,
  right: ReleaseMatch | null,
): number {
  const rank = (match: ReleaseMatch | null) =>
    match ? STRENGTH_RANK[match.strength] : 0;
  return rank(left) - rank(right);
}

/** Lowercase words, accents dropped; dots, dashes and underscores split. */
function words(value: string): string[] {
  return value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/**
 * A scene code's words, when it can tell scenes apart: letters and digits
 * both, like "ABC-123" → ["abc", "123"]. A bare number could be anything.
 */
export function codeWords(value: string | null | undefined): string[] | null {
  const parts = codeParts(words(value ?? ''));
  const joined = parts.join('');
  return joined.length >= 4 && /[a-z]/.test(joined) && /\d/.test(joined)
    ? parts
    : null;
}

/**
 * Whether the release names the code, starting and ending on its own words:
 * "ssis123" and "ssis 123" do, "xssis 123" and "ssis 123a" don't.
 */
function hasCode(releaseWords: string[], code: string[]): boolean {
  const parts: Array<{ part: string; starts: boolean; ends: boolean }> = [];
  for (const word of releaseWords) {
    const split = codeParts([word]);
    split.forEach((part, index) =>
      parts.push({
        part,
        starts: index === 0,
        ends: index === split.length - 1,
      }),
    );
  }
  for (let start = 0; start + code.length <= parts.length; start += 1) {
    const end = start + code.length - 1;
    if (
      parts[start].starts &&
      parts[end].ends &&
      code.every((part, offset) => parts[start + offset].part === part)
    ) {
      return true;
    }
  }
  return false;
}

/** Words split where letters meet digits: "ssis123" → "ssis", "123". */
function codeParts(parts: string[]): string[] {
  return parts.flatMap((part) =>
    part.split(/(?<=[a-z])(?=\d)|(?<=\d)(?=[a-z])/),
  );
}

function compact(value: string): string {
  return words(value).join('');
}

interface DateParts {
  year: number;
  month: number;
  day: number;
}

function parseDate(value: string | null): DateParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value?.trim() ?? '');
  return match
    ? { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) }
    : null;
}

/**
 * Dates in a release name: "24.03.15", "2024.03.15", "15.03.2024" or
 * "20240315". Two-digit years are taken as 20xx.
 */
function datesIn(releaseWords: string[]): DateParts[] {
  const found: DateParts[] = [];
  const add = (year: number, month: number, day: number) => {
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      found.push({ year: year < 100 ? 2000 + year : year, month, day });
    }
  };
  for (let i = 0; i < releaseWords.length; i += 1) {
    const [a, b, c] = releaseWords.slice(i, i + 3);
    if (/^\d{8}$/.test(a)) {
      add(Number(a.slice(0, 4)), Number(a.slice(4, 6)), Number(a.slice(6)));
    }
    if (!b || !c || !/^\d{2}$/.test(b)) {
      continue;
    }
    if (/^(\d{2}|\d{4})$/.test(a) && /^\d{2}$/.test(c)) {
      add(Number(a), Number(b), Number(c));
    } else if (/^\d{2}$/.test(a) && /^\d{4}$/.test(c)) {
      add(Number(c), Number(b), Number(a));
    }
  }
  return found;
}

function sameDate(left: DateParts, right: DateParts): boolean {
  return (
    left.year === right.year &&
    left.month === right.month &&
    left.day === right.day
  );
}

/**
 * Whether the name starts with a studio other than the scene's: the words
 * before its date ("TrueAnal" in "TrueAnal.26.10.21.Maddie.Wren"). Names
 * without a date up front say nothing either way.
 */
function otherStudioFirst(
  releaseWords: string[],
  studio: string,
  /** The scene's title and performer words: those in front aren't a studio. */
  known: Set<string>,
): boolean {
  // The same shapes datesIn reads: YYYYMMDD, YY.MM.DD, YYYY.MM.DD, DD.MM.YYYY.
  const dateAt = releaseWords.findIndex((word, index) => {
    const [month, last] = releaseWords.slice(index + 1, index + 3);
    return (
      /^\d{8}$/.test(word) ||
      (/^\d{2}$/.test(month ?? '') &&
        ((/^(\d{2}|\d{4})$/.test(word) && /^\d{2}$/.test(last ?? '')) ||
          (/^\d{2}$/.test(word) && /^\d{4}$/.test(last ?? ''))))
    );
  });
  // A studio is a word or three in front; a longer run is a title.
  if (dateAt <= 0 || dateAt > 3) {
    return false;
  }
  const front = releaseWords.slice(0, dateAt);
  // "Sunset.Rendezvous.24.03.15…" or "Maddie.Wren.26.10.21…": the scene's
  // own title or performer in front, not another studio.
  if (front.every((word) => known.has(word))) {
    return false;
  }
  const prefix = front.join('');
  if (prefix.length < 3) {
    return false;
  }
  // "BrazzersExxtra" for "Brazzers Exxtra", or a shortened name either way.
  return !prefix.includes(studio) && !studio.includes(prefix);
}
