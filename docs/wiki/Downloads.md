# Downloads

**Queue → Downloads** shows what's downloading and being brought into your library right now. Downloads that Whisparr starts are followed on the [Wanted](Queue.md) tab; this tab is mostly about downloads Stashboard handles itself through SABnzbd.

## Check these downloads

Shown at the top when a download may not be the scene it was grabbed for. Each card puts the scene you wanted next to a frame from the file that arrived, so you can decide. See [Downloads & checking](Downloads-and-checking.md) for what the labels mean and what each button does.

## SABnzbd

Downloads Stashboard sent to SABnzbd (from **Find downloads**, [Find missing](Find-missing.md) or [Better copies](Better-copies.md)), and jobs you added to Stashboard's category in SABnzbd yourself. Needs SABnzbd and **Finished downloads** in [Settings → Integrations](Settings.md#finished-downloads).

Each download moves through these stages:

| Stage                 | What's happening                                                 |
| --------------------- | ---------------------------------------------------------------- |
| **Queued**            | In SABnzbd's queue.                                              |
| **Downloading**       | SABnzbd is downloading it. Progress and time left are shown.     |
| **Unpacking**         | SABnzbd is unpacking it.                                         |
| **Moving**            | Stashboard is moving the video into your library.                |
| **Waiting for Stash** | Stash is scanning it, then it's checked and linked.              |
| **In your library**   | Done.                                                            |
| **Failed**            | Something went wrong; the card says what. **Try again** retries. |
| **Not watched**       | You chose **Stop watching**; Stashboard leaves it alone.         |

Under **Finished**, each one also says how it was matched: **by its fingerprint**, **by its name**, **from Whisparr**, **on a later look**, or **Check this match** / **Not matched yet** when it needs you.

Tags on a card: **Found by Find missing** or **Added in SABnzbd** (you added it yourself).

## Waiting in Whisparr

Finished downloads Whisparr couldn't import on its own, usually because it can't tell which scene the file is. **Import** brings it in; **Open Whisparr's queue** lets you pick it in Whisparr's Manual Import. **Remove** (tap twice) deletes the download.

## Drop-in folder

Shown when **Also bring in files I put in this folder** is on in [Finished downloads](Settings.md#finished-downloads). Videos you put in that folder are moved into your library and matched.

- **Settling:** a file is only brought in once it hasn't changed for a short while, so half-copied files aren't touched.
- **Waiting for Stash:** moved in, waiting for Stash to scan and identify it.
- **In your library** or **Failed**.
- **Left alone:** files it skipped, and why.

**Check now** looks at the folder straight away instead of waiting for the next check.

## Clearing

**Clear** on a finished card hides it. **Clear history** clears all finished ones.
