# Downloads & checking

A release's name can say one scene and hold another. So before Stashboard links a download it brought in through SABnzbd to a scene, it **checks the file is that scene**. This page explains how that check works and what to do when it isn't sure.

This applies to downloads that go through **Finished downloads** (see [Settings](Settings.md#finished-downloads)): releases picked with **Find downloads**, and everything [Find missing](Find-missing.md) and [Better copies](Better-copies.md) grab. Downloads Whisparr imports itself are tracked on [Queue](Queue.md).

## How a download is checked

Once the file is in your library and Stash has scanned it:

1. **Fingerprints first.** Stash makes a fingerprint of the video. Stashboard asks your catalog (StashDB or FansDB) which scenes it knows by that fingerprint.
2. **Then the length.** If the catalog doesn't know the file yet (or Stash hasn't made its fingerprint yet, so the catalog couldn't be asked), Stashboard compares the file's length with the scene's. They count as close if they're within 1½ minutes, or within a tenth of the scene's length for long scenes (intros and outros differ from site to site).

Only the downloaded file is checked, not other files that happen to be on the same Stash scene.

## The four results

| Result                           | When                                                                                                                                                                                                                                                                                                                                                                                               | What happens                                                                                                                                                                                                                                                                                                                                                 |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Confirmed**                    | The catalog knows the file's fingerprint as the scene it was grabbed for.                                                                                                                                                                                                                                                                                                                          | Linked. Nothing for you to do.                                                                                                                                                                                                                                                                                                                               |
| **Couldn't confirm**             | The catalog doesn't know the file yet (or it has no fingerprint to look up), but its length fits.                                                                                                                                                                                                                                                                                                  | Linked to the scene you wanted, and listed under **Check these downloads** so you can take a look.                                                                                                                                                                                                                                                           |
| **Different scene** (Wrong)      | The catalog knows the fingerprint as **another** scene. If it knows it as several, the one closest in length is taken, as long as every length is known and one is clearly closest.                                                                                                                                                                                                                | Linked as **that** scene instead. The scene you wanted stays **wanted**, so it's searched for again.                                                                                                                                                                                                                                                         |
| **Held back, not linked** (Held) | Stashboard can't tell. The catalog doesn't know the file and its length is far off, or a length is unknown so it can't be compared; or the catalog knows the file as several scenes (none of them the one you wanted) and the lengths can't settle which, because two are just as close or a length is missing; or the check couldn't be made (the catalog didn't answer, or Stash lost the file). | Left in Stash as it is, **linked to nothing**, until you decide. (If it was already linked to the scene you wanted and Stashboard couldn't save where the file is, that link stays, and it's still listed for you to check. A Better copies download that landed on the old copy's scene is the other exception: see [Better copies](#better-copies) below.) |

A check that fails for any reason always holds the download back. It never guesses.

## Check these downloads

On **Queue → Downloads**, **Check these downloads** lists downloads that were **Different**, **Held** or **Couldn't confirm** and that you haven't answered yet, Different and Held first. It shows **up to 10 at a time**; answer some and the next ones appear.

**Answer them before you tap Clear or Clear history.** Clearing a finished download also takes its card off this list, even if you haven't answered it.

Each card shows:

- **Grabbed for:** the scene you wanted.
- **What arrived:** a frame from the file, its length, resolution and file name.
- **The catalog says it's:** the scene the catalog matched it to, if any.
- A line explaining the result, like _"StashDB doesn't know this file yet, and it runs 12 min where the scene runs 34 min."_

Then pick one:

| Button                         | What it does                                                                                                                                                                        |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **It's the right scene**       | Links the file to the scene you wanted (even if the catalog named another, or it was held back).                                                                                    |
| **Keep it as "…"**             | Shown for a Different scene. Keeps the file linked as the scene the catalog named. The scene you wanted stays wanted.                                                               |
| **Wrong scene, keep the file** | Takes the link to the scene you wanted off the file. That scene shows as still wanted, and this release is marked so it isn't grabbed for it again. The file stays in your library. |
| **Wrong scene, delete it**     | The same, and the file is deleted from Stash and from disk. Tap twice to confirm.                                                                                                   |

## On the Downloads list

Finished downloads also carry a note:

- **Not the scene it was grabbed for.** _The catalog knows it as "…". The scene you wanted is still wanted._
- **May be the wrong scene, so it wasn't linked:** followed by the reason.

## Better copies

For a [Better copies](Better-copies.md) download, the old file can only be replaced when the new one is **Confirmed** or **Couldn't confirm**, and then only after Better copies' own checks pass. If the new file turns out to be another scene, or Stashboard can't tell, **both files are kept** and the old one isn't touched.

Sometimes Stash puts the new file straight onto the old copy's scene. If it then comes back **Different** or **Held**, that scene's links are left exactly as they were (they belong to the old copy), and it isn't listed under **Check these downloads**. You'll see it as **Kept both** in Better copies' **Tried** tab.

## Find missing

[Find missing](Find-missing.md) shows how many of its grabs turned out to be the **wrong scene**. Each one is linked as the scene it really is, and the scene you wanted stays wanted, so the next search looks for another release.
