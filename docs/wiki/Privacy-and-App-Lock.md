# Privacy & App Lock

Find these in **Settings → Privacy**.

## Your account

Stashboard has a single local admin account. Everything except the login page needs it. Change the password in **Settings → Account & backup**.

## App Lock

App Lock asks for a **PIN** when you come back to the **home-screen app** (Stashboard installed on your phone or desktop). Browsers are never locked; they use your normal sign-in.

- **Lock:** immediately, or after 1 minute, 5 minutes, 15 minutes or 1 hour in the background. While it's open on screen it never locks.
- **PIN** and **Confirm PIN.**
- **Hide in app switcher:** covers the screen when you leave the app, so the switcher shows only the Stashboard icon. iOS can still show a preview in some cases.
- Your **account password** is needed to save App Lock changes.

The lock is enforced by the server, not just the page, and **Log out instead** is always offered on the lock screen.

**On this device** lists how App Lock, the app-switcher cover and blurring are set here.

## Face ID

Once App Lock has a PIN, **Set up Face ID on this device** lets you unlock with Face ID (or another passkey) instead. You can add more devices, and remove them.

Face ID needs Stashboard to be opened over **HTTPS with a domain name**, for example through a reverse proxy or Tailscale. On plain `http://`, iPhone only allows the PIN. You can also **Sign in with Face ID** on the login page once it's set up.

## Quick hide

Saved on this device as you change it.

- **Hide with a gesture:** press **Esc** twice, or tap three times quickly. The screen goes blank, anything playing pauses and pictures are blurred. Tap to come back as it was.
- **Blur pictures when it opens:** every time Stashboard opens, start with pictures and previews blurred.
- **Blur pictures when idle:** blur after no touch, key or scroll for a while.

The eye button in the header blurs or unblurs pictures at any time.

## What leaves your server

- Saved API keys and tokens are **encrypted** in the database.
- Logs never contain keys, passwords or tokens.
- **Copy for support** and **Report a problem** leave out addresses, IP addresses and keys.
- Besides the services you connect, Stashboard asks GitHub, at most once an hour, whether there's a newer version.
