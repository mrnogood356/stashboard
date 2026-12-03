# Find missing

**Tools → Find missing** searches Prowlarr for wanted scenes Whisparr hasn't found, a few an hour. It's **off until you turn it on**, and needs **Prowlarr** and **Finished downloads** (with SABnzbd), because every download is checked before it's linked (see [Downloads & checking](Downloads-and-checking.md)).

## How it searches

- It only takes a release **whose name names the scene**, and only on **usenet**, so Finished downloads can check the file is the scene before it's linked.
- A scene where nothing was found is searched again after **a day**, **three days**, **a week**, then **monthly**.
- **Search one now** searches the next scene straight away.

## Tabs

- **Overview:** how many wanted scenes are still missing, how many are due a search, how many matches are waiting, how many were grabbed, and how many turned out to be the wrong scene. Below, the wanted scenes in the order they'll be searched, with the last result and the next search.
- **Matches:** with **Grab matches by itself** off, each sure match waits here for you to **Grab** or mark **Not this one**.
- **Grabbed:** every download it grabbed and how it ended: **On its way**, **Linked**, **Wrong scene**, **Needs a look** or **Failed**. One that turned out to be another scene is linked as that scene, and the scene you wanted stays wanted. **Check it on Downloads** takes you to the card.
- **Searched:** every search and what came of it.

## Settings

- **Grab matches by itself.**
- **Release at least / at most (GB):** smaller is usually a squeezed re-encode; nothing bigger is ever grabbed.
- **Searches an hour** and **Downloads on their way, at most.**
- **Only from / Until:** the hours it may search.
