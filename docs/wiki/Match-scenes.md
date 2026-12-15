# Match scenes

**Tools → Match scenes** works out which catalog scene each of your files is, for scenes Stash couldn't identify, and fills in the details: title, studio, performers, tags, cover and the link to the catalog scene.

## Where matches come from

Each scene is checked against these sources, in order (you can see and change the order under **Settings**):

1. **Your main catalog** (StashDB or FansDB).
2. **Every other stash-box set up in Stash** (FansDB, ThePornDB…), each on its own.
3. **ThePornDB**, if you add its API key (theporndb.net → your profile → API Tokens).
4. **Stash's scrapers**, only when you ask: turn on **Offer Stash's scrapers** and a **Try Stash's scrapers** button shows up on scenes nothing else found. Stash saves what its scrapers return straight away, so it runs one scene at a time.

It tries the **video fingerprint** first, then the **file name**.

## How sure a match is

| Label           | Meaning                                                    |
| --------------- | ---------------------------------------------------------- |
| **Same video**  | The fingerprint matches.                                   |
| **Very likely** | Strong match on name, studio, date, performers and length. |
| **Possible**    | Some of it fits. Look before saving.                       |
| **Unlikely**    | Little fits.                                               |

Each match lists its reasons (for example the studio, date or length that fit), with the cover so you can compare.

## Matching

On the **To do** tab, choose what to show (**Not matched**, **Not linked to StashDB**, **All scenes**) and how to sort it, then:

- **Find match** on one scene, or **Find matches for these** for the whole page. Pick the right one, or **Search all sources yourself** with your own words.
- **Match all** goes through every unmatched scene. Matches by the **same video** are saved on their own; everything else waits on the **Review** tab for you.
- **Pick scenes** to select several, then **Match picked** or **Move to Unmatched**.

Scenes with no fingerprint yet can only be matched by name. Run **Generate** in [Stash jobs](Stash-jobs.md) to add fingerprints.

## Review

**Check these matches** lists what Match all found and didn't save. Nothing is saved until you do. Tick the right ones (or **Only "Same video"**) and **Save**, mark wrong ones **Wrong**, or pick an alternative under **Not this one?**.

## Settings

- **Every night:** look again every night (4 AM unless changed in [Schedules](Schedules.md)), because the catalog keeps adding scenes. What it finds waits on Review.
- **Move what's left to "Unmatched":** after Match all, files nothing could match go into an `Unmatched` folder in your library. Stash moves them itself, so scenes, plays and markers stay. Undo puts them back.
- **Send to Whisparr:** matched scenes that Whisparr shows as missing are handed to Whisparr's Manual Import, so Whisparr counts them as downloaded. See [Rename files](Rename-files.md#send-to-whisparr).

While a run is going you can leave the page; it keeps going on the server. The last run can be undone.
