# Queue

**Queue** has two tabs:

- **Wanted:** every scene you asked for, and where each one is.
- **Downloads:** what's downloading and being brought in right now. See [Downloads](Downloads.md).

The badge on Queue in the menu counts requests that need you.

## Wanted

Scenes are grouped by where they are. The filter at the top (**All**, **Wanted**, **Downloading**, **Waiting for Stash**, **Failed**, **Added**) shows one group at a time.

| Section               | What it means                                                                  |
| --------------------- | ------------------------------------------------------------------------------ |
| **Wanted**            | In Whisparr, waiting for a release to grab.                                    |
| **Downloading**       | A release was grabbed and is downloading.                                      |
| **Waiting for Stash** | Downloaded, and waiting to show up in Stash.                                   |
| **Failed**            | The download stopped. Check it in Whisparr and retry, or pick another release. |
| **Added**             | In your library now. Shows the last two weeks.                                 |

Search, filter by section, and sort by status, when it was added, release date or title. **Select** lets you act on several at once.

### Each request

Open a request to see its **timeline**: when it was wanted, grabbed, downloaded, imported and found in Stash. **Where it is now** sums it up in a line, and **Whisparr said** shows Whisparr's own message when there is one.

From there you can:

- **Pick a release** (or **Pick another release** after a failure): see every release your indexers found and choose one.
- **Search again** in Whisparr.
- **Open in Stash**, **Scene details**.
- **Remove from Whisparr** (tap twice).

### Stuck on "Waiting for Stash"

If something stays in **Waiting for Stash**, pick the **Waiting for Stash** filter at the top and tap **Check these**. (When **All** is sorted by date or title, the list isn't split into sections, so the button isn't there.) Stashboard looks at each one and either fixes it (it says how many are no longer waiting) or tells you why it's still waiting, with a fix:

Stash has the file, but it's linked to a different catalog scene from the one Whisparr wanted:

- **It's the same scene:** the two catalog scenes are really one (a re-release, say). The file's link stays as it is; Stashboard just remembers they're the same, so it stops waiting.
- **Link the file to this scene:** the file was linked to the wrong scene. Its link is replaced with the scene Whisparr wanted.
- **Pick a different match:** opens [Match scenes](Match-scenes.md) to choose the match yourself.

Stash has the file, but it isn't linked to any catalog scene:

- **Match scenes:** opens [Match scenes](Match-scenes.md) to match it.

Stash hasn't seen the file:

- **Scan in Stash jobs:** opens [Stash jobs](Stash-jobs.md) to scan for it.

If Whisparr imported it but Stash never notices, set up the [Whisparr webhook and Automation](Settings.md#automation), and check the [folder mapping](Settings.md#folder-mapping).
