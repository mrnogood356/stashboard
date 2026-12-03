# Installing

Stashboard runs as a Docker container next to a PostgreSQL database. You need:

- Docker (with Docker Compose), or an Unraid server
- Stash and Whisparr already running, and reachable from the Stashboard container
- An account and API key for StashDB or FansDB

## Docker Compose

You don't need to download the code. Make an empty folder, save the compose file from the [README's quick start](https://github.com/mrnogood356/stashboard#self-hosted-quick-start) as `compose.yaml` (the same file is in the repo at [`infrastructure/compose/compose.example.yaml`](https://github.com/mrnogood356/stashboard/blob/main/infrastructure/compose/compose.example.yaml)), and before the first start:

1. Change `POSTGRES_PASSWORD`. Both the database and the app read it from the same place, so you only change it once.
2. Set `PUID` and `PGID` to the user that owns your media (`99`/`100` on Unraid, usually `1000`/`1000` on other Linux).
3. Optionally change the port on the left of `"3000:3000"` if 3000 is taken.

Then start it:

```bash
docker compose up -d
```

Open `http://<your-server>:3000`, or the host port you chose if you changed it (with `"3001:3000"`, open port 3001).

## Unraid

There's a template in the repo. Until Stashboard is in Community Applications you add it by hand; the steps are in [`infrastructure/unraid/README.md`](https://github.com/mrnogood356/stashboard/blob/main/infrastructure/unraid/README.md). In short:

1. Install a PostgreSQL app (15 or newer) and create a `stashboard` user and database.
2. Download the template into `/boot/config/plugins/dockerMan/templates-user/`.
3. **Add Container** → pick **Stashboard**, fill in the database fields, and apply.

## Give it your media (recommended)

Stashboard can browse, request and play without seeing your files. Tools that **change** files need to see them: renames, empty-folder cleanup, Better copies, deleting duplicates and broken files, and Finished downloads.

Mount your media into Stashboard at **the same path Stash uses**. For example, if Stash sees host `/mnt/user/data` as `/data`, give Stashboard the same `/mnt/user/data` → `/data`.

If Whisparr sees the same files under a different path, set the folder mapping later in **Settings → Integrations → Folder mapping**.

## First run

1. **Create the admin account.** The first visit opens a welcome screen. Pick a username and a password of at least 12 characters. If you set `SETUP_CODE`, you'll need it here too. Set one if anyone else could reach the page before you do.
2. **Connect your services.** The setup page walks you through them in order:
   - **Find my services** looks for Stash, Whisparr, Prowlarr and SABnzbd on their usual ports and fills in the addresses. You still paste each API key.
   - Pick your catalog, **StashDB or FansDB**, and **Save & Test** it. This choice is locked once it's saved. To change it later you have to reset the catalog setup.
   - Save & Test **Stash** and **Whisparr**.
3. When all three show **Ready**, choose **Go to Home**.

Prowlarr and SABnzbd are optional and can be added any time in [Settings → Integrations](Settings.md#integrations).

## Opening it from outside your home

Don't forward port 3000 to the internet. Use a VPN (Tailscale, WireGuard) or a reverse proxy with HTTPS (Nginx Proxy Manager, SWAG, Caddy, a Cloudflare Tunnel). Behind a proxy, set `TRUST_PROXY` (see [Settings → Container options](Settings.md#container-options)).

HTTPS with a domain name also lets you install Stashboard as an app and use Face ID ([Privacy & App Lock](Privacy-and-App-Lock.md)).

## Install it on your phone

- **iPhone / iPad (Safari):** Share → **Add to Home Screen**.
- **Chrome / Edge:** use the install button in the address bar. Chrome and Edge only offer this on `https://` or `localhost`.
