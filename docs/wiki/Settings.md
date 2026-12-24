# Settings

Open **Settings** from the sidebar (on a phone it's under **More**). The overview shows how many of the three required services are ready, which catalog you chose, and the version you're running.

## Integrations

Each service has an address, an API key and a **Save & Test** button. A service is only used once its test passes. Its card then says **Ready**.

| Service                 | Where to find what it needs                                                                                                                                                              | What it unlocks                                                                                                                                                                   |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Stash**               | The address you open Stash at; the API key from Stash → Settings → Security.                                                                                                             | Your library, playback, all [Tools](Tools.md).                                                                                                                                    |
| **StashDB / FansDB**    | Your API key from your StashDB or FansDB profile.                                                                                                                                        | The catalog: [Browse](Browse.md), Search, Calendar, Following, matching and download checks.                                                                                      |
| **Whisparr**            | The address you open Whisparr at; the API key from Whisparr → Settings → General.                                                                                                        | Wanted scenes, release picking, the [Queue](Queue.md).                                                                                                                            |
| **Prowlarr** (optional) | The address (like `http://192.168.1.10:9696`); the API key from Prowlarr → Settings → General.                                                                                           | A **Find downloads** button for scenes Whisparr can't request (FansDB scenes, for example). Also needed by [Find missing](Find-missing.md) and [Better copies](Better-copies.md). |
| **SABnzbd** (optional)  | The address (like `http://192.168.1.10:8080`); the API key from SABnzbd → Settings → General. First add a `stashboard` category in SABnzbd → Settings → Categories, with its own folder. | **Finished downloads** (below).                                                                                                                                                   |

**Your catalog is locked.** The catalog you chose at setup stays your main one. To switch between StashDB and FansDB, use **Reset catalog setup**. You can still add the other one as an extra browse source: it shows up on Scenes, Performers and Studios, but its scenes can't be added to Wanted.

### Folder mapping

If Stash and Whisparr see your media under different paths (Stash sees `/data/...`, Whisparr sees `/media/...`), enter both here so Stashboard can hand files between them. **Find it for me** reads the path from Whisparr. **Save and check** tests it.

### Finished downloads

Shown once SABnzbd passes its test. When it's on, releases picked through **Find downloads**, [Find missing](Find-missing.md) and [Better copies](Better-copies.md) are sent to SABnzbd under Stashboard's own category. Each finished video is then:

1. moved (or copied) into a folder inside one of Stash's library folders,
2. scanned by Stash and **checked** against the catalog (see [Downloads & checking](Downloads-and-checking.md)),
3. linked to its scene and filed by your rename pattern.

Only that one SABnzbd category is touched. Two extras, both off by default:

- **Also bring in files I put in this folder.** Videos you drop into the category's folder are moved in and identified like new downloads.
- **Also bring in downloads I add to this category in SABnzbd myself.**

### Danger zone

**Reset all integrations** clears Stash, Whisparr and the locked catalog choice, and takes you back to setup.

## Indexing

Stashboard keeps its own copy of what's in Whisparr and your library so pages load fast. This page shows how fresh that copy is. **Sync now** catches up straight away. **Internal steps** lists each background job, when it last ran and any error.

## Setup check

Checks how Stash, the catalog, Whisparr and Stashboard are set up together: each service, **StashDB in Stash** (is it set up as a stash-box), **Library folders**, **Whisparr's folders in Stash**, **How Whisparr imports**, **File names**, the **Whisparr webhook**, **Indexers**, and Prowlarr and SABnzbd if you added them. **How to fix** explains each problem, and some have a button that fixes it for you.

## Notifications

Get a message when a wanted scene **starts downloading**, **lands in your library** or **fails**, and when **someone you follow has new scenes**. Send to:

- **Discord:** a channel webhook URL (Server Settings → Integrations → Webhooks).
- **ntfy:** your topic URL, on ntfy.sh or your own server. An access token is only needed for a topic that requires a login.
- **Pushover:** your user key and an application token.
- **Webhook:** Stashboard POSTs JSON `{ "title", "message", "source": "stashboard" }`.

Use **Send test** to check it.

## Automation

What happens after Whisparr imports a scene, so it shows up ready to watch:

- **Scan Stash for new scenes** right after an import. **Watch the library folders too** also picks up files copied straight into Stash's folders (Stashboard needs to see those folders).
- **Identify them on StashDB:** title, performers, studio and tags.
- **Make previews and thumbnails** for card previews, the swipe feed, scrubbing and the duplicate finder.
- **Delete sample clips** that came with the download.
- **Tidy up after Whisparr imports:** rescans, removes the extra copies hardlink or copy imports leave behind, and links scenes that were waiting.

**Make it instant (optional).** Without it, Stashboard notices new imports within about 15 minutes. To make it instant, in Whisparr open **Settings → Connect**, add a **Webhook**, turn on **On Import** (and **On Upgrade** if you like), paste the address shown on this page, method **POST**, then **Test** and **Save**. If Whisparr reaches Stashboard by a different address (a Docker network name, say), change the start of the address and keep the rest.

The links to **Match scenes** and **Rename files** settings live here too; see [Match scenes](Match-scenes.md) and [Rename files](Rename-files.md).

## Hidden

Leave catalog scenes out of Browse, Search, Home's catalog rows and performer and studio pages. Your own library is never filtered.

- **Scenes you already have:** hide scenes that are already in your library.
- **Words:** whole words in the title, description, studio or tags. `trans` hides "Trans" and "trans-woman", not "transfer".
- **Tags, studios and performers** to hide.

## Appearance

Light/dark/system mode, one light and one dark theme, an accent colour (or one that follows the artwork on screen), **Glass** style, corners, density, text size and custom CSS. **Save** to use the same look on every device.

## Playback

- **In-app playback:** the player, Play and Resume buttons, chapters and Continue Watching. Turn it off if you only use Stashboard to find and request scenes. Stash's own player still works through **Open in Stash**.
- **Swipe feed:** the full-screen feed of preview clips.
- **Previews on scene cards:** a short silent clip when you hover over (or scroll to) a library scene.

## Privacy

App Lock, Face ID and Quick hide. See [Privacy & App Lock](Privacy-and-App-Lock.md).

## Account & backup

- **Change admin password.**
- **Back up settings:** every setting in one file (services, notifications, automation, match & rename, finished downloads, Better copies, schedules, follows, hidden, appearance, playback and logs). Tick **Include API keys and tokens** to avoid typing them in again; then keep the file private.
- **Restore from a backup:** puts every setting from the file back. Services are tested as they go in.

Your library, wanted scenes, password and App Lock PIN aren't in the backup; they come back from Stash and Whisparr or belong to this install.

## About & health

The running version and whether a newer one is out, the health of every service (checked every 5 minutes, with the last 7 days of history), free disk space, whether Stash transcodes with the GPU, and recent errors. **Copy for support** and **Report a problem** leave out addresses, IPs and keys, so the text is safe to post.

## Logs

What Stashboard has been doing, newest first. Keys, passwords and tokens are removed before anything is written. Change the log level here (it starts from `LOG_LEVEL`), turn on log files (5 MB each, the last 5 kept), filter, search and download.

## Container options

These are set on the container, not in the app. Most installs need none of them.

| Variable                                                                | Default              | What it does                                                                                                                                     |
| ----------------------------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `PUID` / `PGID`                                                         | `99` / `100`         | The user Stashboard runs as. Match your media's owner, or renames and deletes fail. `0` runs as root.                                            |
| `SETUP_CODE`                                                            | unset                | A code needed to create the first admin account.                                                                                                 |
| `TRUST_PROXY`                                                           | unset                | Behind a reverse proxy: `1` for one proxy, or the proxy's address or network (like `172.18.0.0/16`). Only the proxy should reach port 3000 then. |
| `SESSION_COOKIE_SECURE`                                                 | auto                 | The sign-in cookie is Secure over HTTPS. `true`/`false` forces it.                                                                               |
| `ALLOW_EMBEDDING`                                                       | unset                | `true` lets dashboards like Organizr or Homarr show Stashboard in an iframe.                                                                     |
| `CONTENT_SECURITY_POLICY`                                               | `enforce`            | `report-only` or `off` to loosen the browser's content policy.                                                                                   |
| `STASHBOARD_SECRET_KEY`                                                 | generated            | The key that encrypts saved API keys. Made on first start and kept in the app data volume.                                                       |
| `LOG_LEVEL`                                                             | `info`               | `error`, `warn`, `info`, `debug` or `trace`.                                                                                                     |
| `MEDIA_CACHE_TTL_HOURS` / `MEDIA_CACHE_MAX_MB` / `MEDIA_CACHE_DISABLED` | `24` / `512` / unset | The image cache for Stash screenshots and logos.                                                                                                 |
| `NODE_OPTIONS`                                                          | unset                | `--no-network-family-autoselection` if StashDB/FansDB tests time out on an IPv4-only Docker network.                                             |

The [README](https://github.com/mrnogood356/stashboard#optional-settings) has the full list.
