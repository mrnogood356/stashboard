# Stashboard

Stashboard is a self-hosted web app that sits between the services you already run for your library. You find a scene, mark it **Wanted**, follow it while it downloads, and watch it once it's in Stash, all in one app on your phone or desktop.

## What it connects to

| Service                   | Needed?             | What Stashboard uses it for                                                                                                                                        |
| ------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Stash**                 | Required            | Your library. Everything you watch, match, rename or clean up is read from and saved to Stash.                                                                     |
| **StashDB** or **FansDB** | Required (pick one) | The catalog. Browse, Search, Calendar and Following come from here, and it's how downloads are checked. Your choice is locked once it's saved.                     |
| **Whisparr**              | Required            | Downloads. A Wanted scene is added to Whisparr, which searches and grabs it.                                                                                       |
| **Prowlarr**              | Optional            | Searching your indexers directly, for scenes Whisparr can't request. Also needed by [Find missing](Find-missing.md) and [Better copies](Better-copies.md).         |
| **SABnzbd**               | Optional            | Finished downloads: Stashboard sends usenet releases to its own SABnzbd category, then moves each finished file into your library and checks it's the right scene. |

The other catalog can be added as an extra browse source. For example, with StashDB as your main catalog you can still browse FansDB next to it. Wanted scenes always go through the main one.

## Where to start

1. [Installing](Installing.md): Docker Compose or Unraid, the first run, and setup.
2. [Settings](Settings.md): what each integration needs and what the other settings do.
3. The app's pages: [Home](Home-page.md), [Browse](Browse.md), [Library](Library.md), [Queue](Queue.md) and [Downloads](Downloads.md).
4. [Tools](Tools.md): matching, renaming, duplicates and other library tidying.
5. [Downloads & checking](Downloads-and-checking.md): how Stashboard makes sure a download is the scene you wanted.

## Also useful

- [Privacy & App Lock](Privacy-and-App-Lock.md)
- [Updating](Updating.md): `latest` and `edge`, backups and rolling back
- [Troubleshooting & FAQ](Troubleshooting-and-FAQ.md)

Found a bug or something here that's wrong? [Open an issue](https://github.com/mrnogood356/stashboard/issues).
