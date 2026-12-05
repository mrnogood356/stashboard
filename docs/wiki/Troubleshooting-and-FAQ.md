# Troubleshooting & FAQ

Start with two pages in the app:

- **Settings → Setup check** finds setup problems between Stash, the catalog, Whisparr and Stashboard, and fixes some for you.
- **Settings → About & health** shows what's reachable and the recent errors. **Copy for support** gives you text that's safe to paste into an issue (no addresses or keys). **Settings → Logs** has the full log.

## Troubleshooting

### StashDB or FansDB "Save & Test" fails with `ETIMEDOUT`

Usually an IPv4-only Docker network. Add this to the app's environment and restart the container:

```yaml
NODE_OPTIONS: --no-network-family-autoselection
```

### "Can't reach Stashboard"

The server isn't answering. It may be restarting or updating; the page checks again every few seconds. If it stays like that, restart the container and look at its log (`docker compose logs app`).

### A scene stays on "Waiting for Stash"

Whisparr downloaded it but Stash hasn't shown it yet. On **Queue**, pick the **Waiting for Stash** filter at the top and tap **Check these**. Stashboard tells you why each one is waiting and offers a fix. Common causes:

- Stash hasn't scanned yet. Turn on **Scan Stash for new scenes** in [Settings → Automation](Settings.md#automation), and add the [Whisparr webhook](Settings.md#automation) to make it instant.
- Stash and Whisparr see your media under different paths. Set the [folder mapping](Settings.md#folder-mapping).
- Stash has the file but it's linked to another scene, or to none. See [Stuck on "Waiting for Stash"](Queue.md#stuck-on-waiting-for-stash) for which button to pick.

### Renames, cleanup or deletes fail with "permission denied"

Stashboard can only change files its user may change. Set `PUID`/`PGID` to your media's owner: `99`/`100` on Unraid, usually `1000`/`1000` elsewhere. If you use the official Stash image (which runs as root, so its files belong to root), set both to `0`.

### Tools say Stashboard can't see your media folders

Mount your media into the Stashboard container at **the same path Stash uses**. See [Installing](Installing.md#give-it-your-media-recommended).

### A video won't play

Files your browser can't play are converted by Stash on the fly. Turn on live transcoding in Stash. If it stutters, [About & health](Settings.md#about--health) says whether Stash uses your GPU, and how to give it one.

### Card previews, scrubbing or Duplicates show nothing

They need what Stash's **Generate** makes. Run it in [Stash jobs](Stash-jobs.md), or schedule it in [Schedules](Schedules.md). [Broken files](Broken-files.md) lists scenes still missing them.

### There's no "Install" button in Chrome

Chrome and Edge only install apps from `https://` or `localhost`. Open Stashboard over HTTPS (a reverse proxy or Tailscale Serve). On iPhone, Safari's Share → **Add to Home Screen** works on plain `http://` too.

### Face ID isn't offered

Face ID needs HTTPS with a domain name, and App Lock turned on with a PIN first. See [Privacy & App Lock](Privacy-and-App-Lock.md#face-id).

### I forgot my App Lock PIN

Tap **Log out instead** on the lock screen and sign in with your password. Then set a new PIN in Settings → Privacy.

### I restored the database and my API keys don't work

The keys are encrypted with a key kept in the app data volume (`secret-key`). Restore that volume too, or enter the keys again in Settings → Integrations.

## FAQ

### Do I need Prowlarr and SABnzbd?

No. Stash, Whisparr and StashDB or FansDB are enough to find, request and watch scenes. Prowlarr adds **Find downloads**. Prowlarr and SABnzbd together add Finished downloads, [Find missing](Find-missing.md) and [Better copies](Better-copies.md).

### Can I switch between StashDB and FansDB?

Your main catalog is locked once it's saved. To change it, use **Reset catalog setup** in Settings → Integrations. You can add the other one as an extra browse source at any time.

### Why can't I add a FansDB scene to Wanted?

Whisparr can only request scenes from your main catalog. With Prowlarr set up, those scenes get a **Find downloads** button instead.

### Will Stashboard rename or move files Whisparr manages?

No. Whisparr names and keeps track of its own files; Stashboard leaves them alone. [Rename files](Rename-files.md) only touches files you added yourself.

### Can a download be linked to the wrong scene?

Every download Stashboard brings in is checked against the catalog first. If it turns out to be another scene, it's linked as that scene and the one you wanted stays wanted; if Stashboard can't tell, it's held back for you. See [Downloads & checking](Downloads-and-checking.md).

### Can I undo a rename?

Yes. Every rename run is in [Activity](Activity.md) with **Undo**. Merges, tag merges and deleting files from disk can't be undone.

### How do I get notified when something downloads?

[Settings → Notifications](Settings.md#notifications): Discord, ntfy, Pushover or a webhook.

### Can I show Stashboard in Organizr or Homarr?

Yes. Set `ALLOW_EMBEDDING=true` on the container.

### Is it safe to open Stashboard from the internet?

Don't forward the port directly. Use a VPN or a reverse proxy with HTTPS, set `TRUST_PROXY`, and let only the proxy reach port 3000. Set `SETUP_CODE` if the page can be reached before you've created your account.

### Where do I report a bug?

[Open an issue](https://github.com/mrnogood356/stashboard/issues) and paste the text from **Copy for support**.
