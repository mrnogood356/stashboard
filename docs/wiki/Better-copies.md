# Better copies

**Tools → Better copies** swaps files that are too big, or too low quality, for a better copy of the same scene, a few scenes an hour.

It's **off until you turn it on**, and needs **Prowlarr** and **Finished downloads** (with SABnzbd) set up in [Settings → Integrations](Settings.md#integrations). Finished downloads is what brings the new copy in and replaces the old one.

## Rules

Start from a preset:

- **Save space:** swap 4K and heavy files for a lighter copy that looks the same.
- **Better quality:** swap low-resolution files for one at your resolution, even if bigger.
- **Both.**

Then **Aim for** 2160p, 1080p or 720p, and fine-tune:

- **Which files:** replace copies above your resolution, upgrade copies below it, replace files over a size (GB an hour), leave files under a size.
- **What counts as a better copy:** codec (any, prefer HEVC/AV1, only HEVC/AV1), how much it must save (%), the biggest or the smallest of those that fit, a size range (lighter than the minimum is usually a squeezed re-encode), and how strongly the release name must match the scene.
- **Studios:** every studio, only some, or all but some.
- **Grabbing and replacing:** **Grab matches by itself** (off: matches wait for you), what to do once the new copy is in Stash (**keep both files on the scene** or **delete the old file**; deleting removes **every other file** on that scene, not just one), searches an hour, and the hours it may run.

Only usenet releases are grabbed, so Finished downloads can bring them in.

## Before anything is deleted

The new file joins the old scene, so plays, tags and markers stay. Before the old file is deleted, the new one is checked:

- it's the same video, by its picture fingerprint, and its length is within 20 seconds or 3% of the old one's (when the old file's length is known),
- at the resolution its name promised,
- and really smaller (or really better).

If not, both are kept. The download is also checked against the catalog like every download (see [Downloads & checking](Downloads-and-checking.md)); if it turns out to be another scene, both are kept too.

If either file has no picture fingerprint yet, the length alone stands in for it, so a file can be replaced without a picture match. To never delete a file that wasn't matched by picture, choose **Keep both files on the scene**.

## Tabs

- **Overview:** what it's doing, **Search one now**, **Check all again** or **Check only the failed**.
- **Matches:** releases found and waiting for you to **Grab** (when Grab matches by itself is off).
- **Tried:** every release grabbed and how it ended: **On the way**, **Replaced**, **Kept both** or **Failed**. A release that failed is never grabbed again for that scene; another is looked for on the next search. **Look for another** or **Choose a release** yourself.
- **Rules.**
