# Schedules

**Tools → Schedules** sets when jobs run by themselves. Changes save as you make them. Times are the **server's** time zone, shown at the top.

| Job                                 | What it does                                                                                                                                                      | Default           |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| **Match the backlog**               | Tries to match every unmatched scene. Turned on with **Every night** in [Match scenes](Match-scenes.md#settings).                                                 | Off, 4:00         |
| **Send scenes Whisparr is missing** | Scenes you have that Whisparr shows as missing are handed to it. Turned on with **Send matches to Whisparr** in [Rename files](Rename-files.md#send-to-whisparr). | On, 5:30          |
| **Scan the library in Stash**       | Stash looks for new, changed and moved files.                                                                                                                     | Off, 3:00         |
| **Generate in Stash**               | Previews, sprites, covers and fingerprints for scenes that don't have them.                                                                                       | Off, 3:30         |
| **Clean in Stash**                  | Removes scenes whose files Stash can't find.                                                                                                                      | Off, Sundays 2:30 |
| **Check who you follow**            | Looks for new scenes from the performers and studios you follow. Those set to want new scenes add them to Whisparr.                                               | On, 6:15          |

Each job can run every day or only on the days you pick, and shows its next and last run.

If a job couldn't run at its minute (another job was still going, or the server was restarting), it still runs, as long as it gets the chance within an hour of its time. If the server is down for longer than that, the job waits for its next time.

> **Careful with Clean in Stash.** If a drive isn't mounted when it runs, Stash removes that drive's scenes too. Leave it off unless every library folder is always there.
