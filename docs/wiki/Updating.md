# Updating

## Which version to run: `latest` or `edge`

Stashboard is published as a Docker image, `ghcr.io/mrnogood356/stashboard`, with these tags:

| Tag                      | What you get                                                                                    | For                                                 |
| ------------------------ | ----------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `latest`                 | The newest **release**. Releases come out when a batch of changes is ready, with release notes. | Almost everyone. The default.                       |
| `vX.Y.Z` (like `v1.4.0`) | One exact release that never changes.                                                           | Pinning a version, or rolling back.                 |
| `edge`                   | Every change as soon as it's merged into `main`, before it's in a release.                      | Trying new things early. Expect the odd rough edge. |

To switch, change the tag in your `compose.yaml` (or Unraid's **Repository** field) and update as below.

**Settings → About & health** tells you whether there's something newer. On `latest` or a `vX.Y.Z` tag it says when a newer release is out. On `edge` it says how many newer changes are on `main`. It checks GitHub at most once an hour.

After an update, a **What's new** card lists what changed (new things and fixes).

## How to update

**Docker Compose:**

```bash
docker compose pull
```

```bash
docker compose up -d
```

**Unraid:** in the Docker tab, **Check for updates**, then **Apply update** on Stashboard.

The database is updated automatically when the new version starts. While the container restarts, open pages show **Can't reach Stashboard** and keep checking until it's back.

## Back up first

Before an update, back up:

- the **database** volume (`stashboard_postgres_data` in the example compose file), or a dump:

  ```bash
  docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' > stashboard-backup.sql
  ```

- the **app data** volume (`stashboard_app_data`), which holds the key that encrypts your saved API keys. Keep the two together: a database restored without its key still works, but you'll have to enter your API keys again.

**Settings → Account & backup → Back up settings** also saves every setting (and, if you tick it, your keys) to one file.

## Rolling back

Change the tag to a known-good `vX.Y.Z`, then pull and start again. On Unraid, set **Repository** to, for example, `ghcr.io/mrnogood356/stashboard:v1.4.0` and **Apply**. Set it back to `:latest` to follow releases again.

Every release stays available to roll back to; the [releases page](https://github.com/mrnogood356/stashboard/releases) lists them.

Rolling back the image **doesn't** roll back database changes a newer version made. If an older version won't start against the newer database, restore the backup you took before the update.
