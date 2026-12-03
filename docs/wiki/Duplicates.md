# Duplicates

**Tools → Duplicates** finds copies of the same video so you can keep the best one and remove the rest.

It uses the video fingerprints Stash makes when it runs **Generate**. If a copy you know about doesn't show up, run Generate in [Stash jobs](Stash-jobs.md) first.

## How close

- **Exact:** the same video.
- **Very close** and **Close:** looser matches that can pair different scenes, so check each set before removing anything.

## Each set

Every set marks the **Best copy** and compares quality, size, bit rate, length, codec and plays. You can:

- **Keep this one instead** to choose another copy.
- **Remove this copy**, or **Remove the other** when there are two.
- **Not duplicates** to hide the set. **Show them again** brings hidden sets back.

**Remove every extra copy** does all sets at once, keeping the copy marked **Keep this one** in each.

## Removing

- **Bring its plays, O history, tags, performers and rating over to the copy kept first** (and chapters, when both run the same length).
- **Delete the file from disk:** can't be undone.
- **Remove from Stash only (keep the file):** the next scan adds it back.

A scene with more than one file can only be removed from Stash here, because deleting from disk would delete all of its files.
