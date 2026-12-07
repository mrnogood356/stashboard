# Tools

**Tools** are for tidying your Stash library. Everything here is saved straight to Stash. The top of the page counts scenes that are **not matched**, **without tags** and **not organized**, and shows whether Stash is busy.

| Tool                                | What it's for                                                      |
| ----------------------------------- | ------------------------------------------------------------------ |
| [Fix my library](Fix-my-library.md) | Scenes that need matching, tags or a check                         |
| [Match scenes](Match-scenes.md)     | Find which catalog scene each file is                              |
| [Rename files](Rename-files.md)     | Names and folders for files you added, with Whisparr kept in step  |
| [Library stats](Library-stats.md)   | What takes up the space, and what re-encoding could save           |
| [Duplicates](Duplicates.md)         | Find copies of the same video and keep the best one                |
| [Broken files](Broken-files.md)     | Scenes with no file, no length, no cover or no fingerprint         |
| [Better copies](Better-copies.md)   | Swap files that are too big, or too low quality, for a better copy |
| [Find missing](Find-missing.md)     | Search Prowlarr for wanted scenes Whisparr hasn't found            |
| [Merge](Merge.md)                   | Performers or studios entered more than once                       |
| [Tag cleanup](Tag-cleanup.md)       | Merge tags written more than one way                               |
| [Samples](Samples.md)               | Find sample clips left over from downloads and remove them         |
| [Stash jobs](Stash-jobs.md)         | Scan, Generate, Identify, Auto tag and Clean up                    |
| [Schedules](Schedules.md)           | When matching, scans, Generate and Clean run by themselves         |
| [Activity](Activity.md)             | Everything Stashboard did, with Undo for renames                   |

## Before you use tools that change files

Renames, cleanup, deletes and Better copies only work if Stashboard can **see your media** at the same path Stash does, and runs as a user who may change it. See [Installing → Give it your media](Installing.md#give-it-your-media-recommended) and `PUID`/`PGID` in [Settings](Settings.md#container-options).
