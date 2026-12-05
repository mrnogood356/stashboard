# Rename files

**Tools → Rename files** gives files you added yourself tidy names and folders, and keeps Whisparr in step. It shows a preview first, and the last run can be undone.

**Files Whisparr manages are never renamed or moved.** Whisparr keeps track of its downloads and names them itself; moving one would lose it.

## Naming

- **Names follow Whisparr:** by default, names come from Whisparr's **Scene Folder Format** and **Standard Scene Format**, read each time, so your files are named the way Whisparr names its own. Change them in Whisparr → Settings → Media Management.
- Or use your **own pattern**: a folder format (use `/` between folders) and a file format. Try **Studio / date - title**, **Studio / year** or **By performer**. **Use Whisparr's naming** switches back.
- **Put files in:** the library folder each file is already in, or one of Stash's library folders.

Only **matched** scenes are renamed. **Preview** shows how many would change and an example.

## The To do tab

| Card                              | What it is                                                                                                                                    |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| **Need renaming**                 | Files that don't follow the pattern yet. **Preview**, then **Rename** (tap twice), or **Rename this one**.                                    |
| **Can't be renamed**              | Files skipped, and why (for example the name is already taken). Some have a fix right there.                                                  |
| **In Stash, not in Whisparr**     | Scenes you have that Whisparr shows as missing. **Send now** hands them to Whisparr.                                                          |
| **Stuck in Whisparr's import**    | Downloaded, but Whisparr needs you to import them by hand.                                                                                    |
| **In the wrong folder**           | Whisparr scenes outside their scene folder. **Repair Whisparr** has Whisparr move each into its own folder, then rescans; Stash follows them. |
| **Downloads not in their folder** | **Have Whisparr move them.**                                                                                                                  |
| **Empty folders**                 | Folders holding only leftovers like `.nfo`, pictures or subtitles. **Clean up** removes them.                                                 |

When there's nothing to do it says **All in order**.

If a file keeps getting its old name back, something else is renaming it. Usually that's Whisparr's own renaming: match your pattern to Whisparr's naming.

## Automatic

- **Rename automatically:** as soon as a scene is matched, here or when a new download is identified.
- **Send to Whisparr daily** (see below).
- **Clean up after every move:** removes the folders a rename, Unmatched move or Whisparr move leaves without a video.

## Send to Whisparr

Matched scenes that Whisparr shows as missing are imported into Whisparr, so they count as downloaded. Whisparr then names and keeps the file. It happens right after a match, and once a day (5:30 by default, see [Schedules](Schedules.md)) for scenes Whisparr added that you already have. Scenes Whisparr already has a file for are left alone.

- **Your media folder:** the Stash → Whisparr path, set in [Settings → Integrations → Folder mapping](Settings.md#folder-mapping).
- **When Whisparr imports:** **Move the file** (recommended: Stash follows the file on its next scan, keeping the scene, plays and markers) or **Hardlink / copy** (keeps the original too; if Whisparr's folder is inside your Stash library, Stash sees two copies).
- **Also add scenes Whisparr doesn't have:** adds the matched scene to Whisparr (no search) and imports your file into it.

## Empty folders

Removes folders that only hold leftovers like `.nzb`, `.txt` and `.nfo` files, pictures, artwork or subtitles. Folders with a video, an archive or a large file stay, as do galleries you added to Stash, your library folders and Whisparr's root folders. Add folders under **Never remove** to always leave them alone.

## Sync with Whisparr

**Sync now** rescans Whisparr's folders, links scenes waiting for import, and, with hardlink/copy imports, removes the extra copies they leave behind.

## Undo

Every rename run is listed in [Activity](Activity.md), with **Undo**.
