# Changelog

## [1.7.15](https://github.com/mrnogood356/stashboard/compare/v1.7.14...v1.7.15) (2027-01-02)


### Features

* **filters:** save Browse and Library filters under a name ([5763b1e](https://github.com/mrnogood356/stashboard/commit/5763b1efa78923bae05b07a1d939cbf2aeb402a7))
* **filters:** save Browse and Library filters under a name ([c9f1854](https://github.com/mrnogood356/stashboard/commit/c9f185496083c92e76ea892708eb1a7847d221ea))
* **library:** edit performers and studios, and open them in Stash ([57e4683](https://github.com/mrnogood356/stashboard/commit/57e468370f214e93e05f2f0c32fbd93d84de78e1))
* **library:** edit performers and studios, and open them in Stash ([1b20b43](https://github.com/mrnogood356/stashboard/commit/1b20b4383b939fcba548158a12eb10456ad34c69))
* **organizer:** send fingerprints to the stash-box a scene matched ([09f1964](https://github.com/mrnogood356/stashboard/commit/09f1964d7b8098f3ab53f5c14bc769394d07237c))
* **organizer:** send fingerprints to the stash-box a scene matched ([0f5f10b](https://github.com/mrnogood356/stashboard/commit/0f5f10bd56bbf0dff0ff3e5bd2f0b2ac223240ed))
* **tags:** edit a tag's names, description and parents ([77b5ef1](https://github.com/mrnogood356/stashboard/commit/77b5ef1d42d3edf14e4634a3b9717133fee02603))
* **tags:** edit a tag's names, description and parents ([6e1c5ee](https://github.com/mrnogood356/stashboard/commit/6e1c5eef18d8f8503ee64f6942b46a70f1f3714d))
* **web:** a box on every catalog scene card to pick it, on Browse, performers, studios and search ([4e2ee27](https://github.com/mrnogood356/stashboard/commit/4e2ee27df45c0e7a2f93f98726cc36786c96dc14))
* **web:** a box on every catalog scene card to pick it, on Browse, performers, studios and search ([f4cb79d](https://github.com/mrnogood356/stashboard/commit/f4cb79d528840efba9ccfc0b13f51cfc7ef62e20))


### Bug Fixes

* **deps:** update glob to 14.0.9 for two Dependabot alerts ([22e2d15](https://github.com/mrnogood356/stashboard/commit/22e2d1505023d25f24e24a8e1004fd67e266ecd1))
* **deps:** update glob to 14.0.9 for two Dependabot alerts ([6c9cad0](https://github.com/mrnogood356/stashboard/commit/6c9cad03daed10526090b72c93d9bb3a2e627412))
* **filters:** a saved filter drops typing still waiting, same words or not ([489ce0b](https://github.com/mrnogood356/stashboard/commit/489ce0bab3437b8826313ba630107989f3b8ab3f))
* **filters:** two saves at once, over-full backups, and late input ([fe6c308](https://github.com/mrnogood356/stashboard/commit/fe6c30880df25a61941a487f3e092c8092fd1ee3))
* **library:** old-Stash probes, studios before favorites, late answers ([d4c6473](https://github.com/mrnogood356/stashboard/commit/d4c6473d83e793221390ac23f21d3522df810d7f))
* **library:** older Stash links, /graphql addresses and stale saves ([65fa99c](https://github.com/mrnogood356/stashboard/commit/65fa99c927329a2c665c133426c4bcbaa770d859))
* **organizer:** only say fingerprints went when Stash could send them ([0f73326](https://github.com/mrnogood356/stashboard/commit/0f73326cd9f95d57117bc5e445f45df09908f912))
* **tags:** guard merges after edits and handle older Stash ([ea6a599](https://github.com/mrnogood356/stashboard/commit/ea6a599d07f91ced27aa81d46a8ed73aed6536c6))
* **tags:** keep merge picks by tag when a group changes ([4383a96](https://github.com/mrnogood356/stashboard/commit/4383a967299bb289df93638c1d30221f1920fd27))
* **web:** pick only the search scenes on screen, and tidy two performer tests ([9ae7a59](https://github.com/mrnogood356/stashboard/commit/9ae7a5953cc7e5c72a0287ad3fd23b4312da24c4))
* **web:** tell fingerprint sends apart by request ([52802bd](https://github.com/mrnogood356/stashboard/commit/52802bdf6024f0dbb14f515a598985b3a983cb8b))

## [1.7.14](https://github.com/mrnogood356/stashboard/compare/v1.7.13...v1.7.14) (2026-12-30)


### Fixed

* **Select on phones.** On a phone, Browse's **Select** button was pushed off the screen by the catalog switch. It now sits on its own row. ([#262](https://github.com/mrnogood356/stashboard/pull/262))
* **Checkboxes for picking.** Picked cards on Browse, Library and Downloads now show a square box that fills with a check, instead of a circle. ([#262](https://github.com/mrnogood356/stashboard/pull/262))
* **Leaving the feed after Play.** Going from the feed to Play and back left you stuck, going round between the feed and the player. Back and the feed's X now take you back where you came from. ([#262](https://github.com/mrnogood356/stashboard/pull/262))

## [1.7.13](https://github.com/mrnogood356/stashboard/compare/v1.7.12...v1.7.13) (2026-12-30)


### New

* **Find missing can follow your Whisparr quality profile.** Find missing → Settings → **Quality** can now take only releases the scene's Whisparr profile allows, or take any release now and upgrade it to the profile's cutoff later. The default, any release that matches, is unchanged. ([#251](https://github.com/mrnogood356/stashboard/pull/251))
* **Scenes below your Whisparr cutoff.** Better copies' Overview counts library scenes whose best copy is below their profile's cutoff, with **Upgrade all** to have Better copies look for better ones. Find missing warns when a profile has nothing to upgrade to. ([#253](https://github.com/mrnogood356/stashboard/pull/253))
* **Select many scenes on Browse.** A **Select** button lets you pick many scenes and request them all in Whisparr at once, or add them all to Wanted from FansDB, ThePornDB and JAVStash. ([#255](https://github.com/mrnogood356/stashboard/pull/255))
* **Keep watching in the feed.** In the swipe feed, **Keep watching here** (or holding a clip) plays the scene's own video right in the feed, from about where the clip was. Scenes with no preview clip now play their video instead of a still picture. On a phone, pull the player down to close it. ([#259](https://github.com/mrnogood356/stashboard/pull/259))
* **Feed filters and buttons.** Tap the feed's title to show everything, only unwatched scenes, or ones rated 4★ and up, or tap a studio, performer or tag for more like it. Each clip has **Watch later**, a star rating and **Not interested**, and scenes you swiped past in the last week come last. ([#260](https://github.com/mrnogood356/stashboard/pull/260))
* **Finished downloads Whisparr can't see.** Whisparr only reads the download client's newest 60 history entries, so a download finishing further down stayed "downloading". Stuck downloads on Downloads now lists these, with **Import** to bring one in. ([#254](https://github.com/mrnogood356/stashboard/pull/254))
* **Stash jobs stuck at 100%.** Stash can leave a finished scan running at 100% forever, holding up every job after it. Stashboard now spots this, stops waiting on it, and says to restart Stash. ([#254](https://github.com/mrnogood356/stashboard/pull/254))

### Fixed

* **Renames keep subtitles and funscripts.** Renaming a scene moved only the video, leaving its `.srt`, `.vtt`, `.ass` and `.funscript` files behind, and the folder cleanup could delete them. They now move with the video, and folders holding them are kept. ([#254](https://github.com/mrnogood356/stashboard/pull/254))
* **Better copies sees new scenes right away.** It reused its library list for an hour, so newly imported scenes waited. It now reads again whenever the library changes. ([#251](https://github.com/mrnogood356/stashboard/pull/251))
* **Better copies' Failed list.** It listed every failed try ever, including scenes that had since been replaced. It now lists only scenes still failing, and has **Look for another for all failed**. ([#251](https://github.com/mrnogood356/stashboard/pull/251), [#252](https://github.com/mrnogood356/stashboard/pull/252))
* **Try again on a failed Better copies replacement.** It downloaded the release as a new, separate scene and never replaced the old file. It now hands the scene back to Better copies. ([#256](https://github.com/mrnogood356/stashboard/pull/256))
* **Search again for all failed keeps the pace.** It searched failed downloads back to back, whatever Scenes per hour said, which could hit indexer limits. It now keeps to the pace. A failed grab in upgrade mode also no longer leaves its upgrade behind. ([#256](https://github.com/mrnogood356/stashboard/pull/256))
* **Scene codes on another day.** A release with the scene's code always counted as a sure match, even when dated another day, so Grab by itself could send another studio's release with the same short code. It now also has to fit the date. ([#257](https://github.com/mrnogood356/stashboard/pull/257))
* **Movie groups on Windows.** Movies never got a Stash group on a Windows Stash, because of the folder's slashes. ([#257](https://github.com/mrnogood356/stashboard/pull/257))
* **Library while Whisparr is down.** Library → Scenes failed if Whisparr couldn't be reached just after a restart. It now lists every scene until Whisparr answers. ([#257](https://github.com/mrnogood356/stashboard/pull/257))
* **ThePornDB scenes on Wanted.** A ThePornDB scene already on Wanted could still show **Add to Wanted**. ([#257](https://github.com/mrnogood356/stashboard/pull/257))
* **NZBGet after a reinstall.** NZBGet numbers its jobs from 1 again after a reinstall, so saving a new download could fail. Reused ids now work. ([#258](https://github.com/mrnogood356/stashboard/pull/258))
* **No quiet switch to NZBGet.** With both clients on, a failed SABnzbd test made Stashboard send to NZBGet without saying so. Now the first client turned on is always used, and the error says to test it again. ([#258](https://github.com/mrnogood356/stashboard/pull/258))
* **Spaces in the Browse search box.** A space typed just before a pause could disappear. ([#249](https://github.com/mrnogood356/stashboard/pull/249))
* **Security updates.** minimatch and tar, used only by the build and test tools, are updated to fix two Dependabot alerts. ([#261](https://github.com/mrnogood356/stashboard/pull/261))

## [1.7.12](https://github.com/mrnogood356/stashboard/compare/v1.7.11...v1.7.12) (2026-12-28)


### New

* **Failed downloads look for another release by themselves.** When a download Find missing sent fails in SABnzbd or NZBGet, its scene is searched again on the next check, instead of waiting 30 days. Releases that already failed are left out, and with **Grab by itself** on, the best other one is sent. Once another is on its way, the failed download comes off Processing. ([#246](https://github.com/mrnogood356/stashboard/pull/246), [#247](https://github.com/mrnogood356/stashboard/pull/247))
* **Search again for all failed.** Processing's Finished list has a button to search again for every failed download whose scene is on Wanted, whoever grabbed it. They're searched one a minute, leaving out releases that already failed. ([#248](https://github.com/mrnogood356/stashboard/pull/248))

### Fixed

* **Try again on downloads that failed in SABnzbd or NZBGet.** If the download client itself couldn't download a release (a failed repair, say), Try again watched the same download again, which only failed the same way. Now it looks for another release, and for a scene that isn't on Wanted it opens Find downloads. ([#246](https://github.com/mrnogood356/stashboard/pull/246), [#247](https://github.com/mrnogood356/stashboard/pull/247))
* **Logs page filters.** Changing a filter quickly, or while older entries were loading, could mix entries for the old filter into the list. It now shows only entries for the filters you've set. ([#244](https://github.com/mrnogood356/stashboard/pull/244))

## [1.7.11](https://github.com/mrnogood356/stashboard/compare/v1.7.10...v1.7.11) (2026-12-26)


### New

* **Try again finds another release.** On Processing, **Try again** on a failed download only watched the same download again, and SABnzbd and NZBGet delete failed downloads, so it rarely helped. Now, if the download is gone and the scene is still on Wanted, it searches for another release, leaving out ones that failed before. With **Grab by itself** on, the best one is sent; otherwise it's listed on Find missing to grab. A message says what it found. ([#241](https://github.com/mrnogood356/stashboard/pull/241))

### Fixed

* **Privacy cover coming up while you use the app.** The two privacy cover changes in 1.7.10 made the app-switcher cover come up while scrolling, or even when tapping a button. They're undone, so the cover works as it did before 1.7.10. ([#243](https://github.com/mrnogood356/stashboard/pull/243))

## [1.7.10](https://github.com/mrnogood356/stashboard/compare/v1.7.9...v1.7.10) (2026-12-25)


### New

* **JAVStash.** JAVStash is now a catalog, working the same way as FansDB: it can be your main catalog, or one you browse beside it. It sits with StashDB and FansDB in Settings and setup, and the catalog switch on the Scenes, Performers and Studios pages offers it. ([#183](https://github.com/mrnogood356/stashboard/pull/183), [#182](https://github.com/mrnogood356/stashboard/issues/182))
* **ThePornDB.** ThePornDB is now a catalog too, working like FansDB and JAVStash: browse its scenes, performers and studios, filter by category and studio, search by title or scene code (JAV codes also search its JAV section), and use Find downloads. Enter your ThePornDB API token in Settings → Integrations. Its stash-box endpoint can't list scenes, so Stashboard uses ThePornDB's main API. ([#187](https://github.com/mrnogood356/stashboard/pull/187), [#182](https://github.com/mrnogood356/stashboard/issues/182))
* **Use Stash's settings.** If Stash already has JAVStash, StashDB or FansDB set up, a **Use Stash's** button fills in its address and API key and tests them. The key stays on the server. ([#183](https://github.com/mrnogood356/stashboard/pull/183))
* **The same scene on StashDB.** Whisparr only knows StashDB scenes, so a JAVStash or FansDB scene's page now links to the same scene on StashDB, where you can add it to Wanted. Stashboard finds it from a StashDB link on the scene or by its file fingerprints, and only links when one StashDB scene fits for sure. ([#183](https://github.com/mrnogood356/stashboard/pull/183))
* **Find downloads by scene code.** JAV releases are mostly named by their code (like ABC-123), so Find downloads searches by the code first, and a release named with it counts as a sure match, with or without the dash. ([#183](https://github.com/mrnogood356/stashboard/pull/183))
* **Search another catalog.** The Search page has a tab for each extra catalog you've set up, like JAVStash or ThePornDB. Scenes, studios and performers you open from it stay on that catalog, even in a new browser tab. ([#185](https://github.com/mrnogood356/stashboard/pull/185))
* **Pick the catalog for a Home row.** A Catalog row on Home can now show any catalog you've set up: your main one, FansDB, JAVStash or ThePornDB. Its See all and the links on its cards open on that catalog. ([#189](https://github.com/mrnogood356/stashboard/pull/189))
* **ThePornDB movies.** Full movies from ThePornDB get their own **Browse → Movies** tab, with search, a studio filter and sorting. Each movie has a page with its covers, performers, categories and trailer, and ThePornDB studio pages get a **Movies** button. Movies show whether Whisparr already has them, and **Add to Whisparr** works with Whisparr v5 (whisparr-next), which can add ThePornDB movies. ([#197](https://github.com/mrnogood356/stashboard/pull/197), [#193](https://github.com/mrnogood356/stashboard/issues/193))
* **Default quality profile and movie folder.** **Want** always started on Whisparr's first quality profile, usually "Any". Settings → Integrations → Whisparr → Requests now lets you pick the profile requests start from, and Following's automatic requests use it too. You can also pick which Whisparr root folder new movies are added to. ([#196](https://github.com/mrnogood356/stashboard/pull/196), [#197](https://github.com/mrnogood356/stashboard/pull/197), [#194](https://github.com/mrnogood356/stashboard/issues/194))
* **Scenes or movies in Library.** Library has a **Scenes | Movies** switch. Movies are the videos inside the folders Whisparr keeps its full movies in, and Scenes are everything else. ([#201](https://github.com/mrnogood356/stashboard/pull/201), [#205](https://github.com/mrnogood356/stashboard/pull/205))
* **Movies kept apart in Stash.** Videos in Whisparr's movie folders are no longer matched as scenes or moved by Organizer, and each downloaded movie gets a Stash group filled in from ThePornDB. A Whisparr root folder never counts as a movie folder, so a root shared with scenes is safe. ([#202](https://github.com/mrnogood356/stashboard/pull/202), [#205](https://github.com/mrnogood356/stashboard/pull/205))
* **Match scenes asks every source at once.** It used to stop at the first source that knew a file, so FansDB and ThePornDB only came up when StashDB had nothing. Now every source is asked together and every match is listed, with StashDB's on top when several agree. Match scenes also uses the ThePornDB key from Settings → Integrations. ([#203](https://github.com/mrnogood356/stashboard/pull/203))
* **NZBGet.** NZBGet now works as a download client everywhere SABnzbd does. If you have both set up, Stashboard uses SABnzbd. Downloads Whisparr sends to NZBGet show their progress on Wanted, odd release names make tidy folders, and half-done or failed downloads in NZBGet's working folders are never brought into your library. ([#208](https://github.com/mrnogood356/stashboard/pull/208), [#206](https://github.com/mrnogood356/stashboard/issues/206), [#213](https://github.com/mrnogood356/stashboard/pull/213), [#223](https://github.com/mrnogood356/stashboard/pull/223))
* **Movie posters in Library.** Library → Movies shows movies as tall posters instead of scene-shaped cards. ([#207](https://github.com/mrnogood356/stashboard/pull/207))
* **Wanted for every catalog.** FansDB, ThePornDB and JAVStash scenes can now go on Stashboard's own Wanted list, not just StashDB scenes. Find missing searches Prowlarr for them by their own catalog's title, studio, performers and code. Add them from the scene's page, or with the bookmark on their pictures in Browse. ([#210](https://github.com/mrnogood356/stashboard/pull/210), [#212](https://github.com/mrnogood356/stashboard/pull/212), [#215](https://github.com/mrnogood356/stashboard/pull/215))
* **Sort by popularity and length.** StashDB, FansDB and JAVStash scenes can now be sorted Most popular, Longest and Shortest, and their performers Most popular. Movies can be sorted by length too. ThePornDB's sort menus now offer only what ThePornDB can actually sort by, so a sort no longer quietly shows newest first. ([#216](https://github.com/mrnogood356/stashboard/pull/216))
* **More ways to sort Find downloads, and pick indexers.** Find downloads and Pick a release can now also sort by Newest, Oldest, Indexer and Name, in one Sort menu. Find downloads can also search only the Prowlarr indexers you tick. ([#219](https://github.com/mrnogood356/stashboard/pull/219))
* **Filter movies by category.** Browse → Movies has a Category filter like Scenes, with **Has them all** for several. Categories on a movie's page link to the movies in them. ([#199](https://github.com/mrnogood356/stashboard/pull/199))
* **Wanted has its own page.** Wanted is no longer a tab under Queue: it has its own place in the sidebar, and on phones in the bottom bar. Tap a scene for a panel with what's going on and its actions, switch to a Compact view, and find other catalogs' scenes grouped under their own heading with Search buttons. Find missing now lives under Wanted, and statuses use the same dot and label as other pages. Old links still work. ([#232](https://github.com/mrnogood356/stashboard/pull/232), [#235](https://github.com/mrnogood356/stashboard/pull/235), [#236](https://github.com/mrnogood356/stashboard/pull/236))
* **Unmonitored scenes.** Scenes you've unmonitored in Whisparr now show as **Unmonitored** and have their own tab on Wanted. Find missing leaves them alone, since Whisparr isn't looking for them. Requesting one from Stashboard monitors it again. ([#231](https://github.com/mrnogood356/stashboard/pull/231), [#232](https://github.com/mrnogood356/stashboard/pull/232), [#229](https://github.com/mrnogood356/stashboard/issues/229))

### Fixed

* **Far fewer disk writes.** Every library sync re-saved every scene in Stashboard's database, even when nothing had changed. On a small library that was about 45 GB of writes a day, which wears out SSDs. Now only scenes that changed are saved, and requests are no longer rewritten every 30 seconds either. ([#191](https://github.com/mrnogood356/stashboard/pull/191), [#230](https://github.com/mrnogood356/stashboard/pull/230), [#190](https://github.com/mrnogood356/stashboard/issues/190))
* **Searching by scene code.** Searching JAVStash (or any catalog) for a code like `DBIF-001` found nothing when no title matched. It now searches by scene code, then by the catalog's own search, which covers titles, codes, performers and studios. Older catalogs without that search still work, and a search a catalog doesn't support no longer counts as it being down. ([#185](https://github.com/mrnogood356/stashboard/pull/185))
* **JAVStash categories in English.** JAVStash names its categories in Japanese, so typing an English word in Browse → Scenes → Categories found nothing. It now finds them by their English aliases too, and shows the alias beside the name, like **中出し (Creampie)**. Categories JAVStash hasn't given an English alias still need the Japanese name. ([#186](https://github.com/mrnogood356/stashboard/pull/186))
* **JAVStash's request limit.** JAVStash allows 60 requests a minute. Stashboard now keeps under it, so a busy page waits a moment instead of being refused. ([#186](https://github.com/mrnogood356/stashboard/pull/186))
* **ThePornDB's request limit.** ThePornDB allows 15 requests every 10 seconds. Stashboard keeps under it, and remembers scenes, performers and studios it has just fetched for half an hour, so going back and forth doesn't ask again. A page of scenes also no longer asks for each scene separately to check your library, so it loads in under a second instead of 12–40 seconds. ([#188](https://github.com/mrnogood356/stashboard/pull/188), [#195](https://github.com/mrnogood356/stashboard/pull/195))
* **Categories from another catalog.** The Category and Studio lists open on your recent picks, and those were shared by every catalog, so JAVStash's Japanese categories showed up while browsing StashDB. Each catalog now keeps its own, and switching catalogs clears the category filter. A catalog you've just set up also shows in the catalog switch without reloading. ([#188](https://github.com/mrnogood356/stashboard/pull/188))
* **Catalog links on Home.** Opening a Home row's link to another catalog showed the catalog you'd browsed last instead. It now opens the catalog the link points to. ([#204](https://github.com/mrnogood356/stashboard/pull/204))
* **Search page on phones.** The "search in" bar (Everywhere, My library, StashDB, FansDB…) didn't scroll sideways on phones, so the catalogs on the right couldn't be reached. It scrolls now. ([#209](https://github.com/mrnogood356/stashboard/pull/209))
* **Main catalog on About.** About now picks your main catalog from every saved catalog, not just the first. ([#183](https://github.com/mrnogood356/stashboard/pull/183))
* **Dates use your day.** Coming soon on Home, and follows of a studio or performer, used the server's UTC date. In the evening west of UTC, Coming soon dropped that day's scenes early, and a new follow skipped that day's scenes. Both now start from your own day. ([#214](https://github.com/mrnogood356/stashboard/pull/214), [#217](https://github.com/mrnogood356/stashboard/pull/217))
* **Requesting a scene Whisparr already has.** It stayed unmonitored, so Whisparr never searched for it while Stashboard showed it as requested. Now Whisparr monitors it, and searches if you asked to. The same goes for ThePornDB movies. ([#225](https://github.com/mrnogood356/stashboard/pull/225))
* **"Scene 1" no longer matches "Scene 2".** Release matching counted a title like "Scene 1" as matching any release with "Scene" and the performer in it, so Better copies could grab the wrong scene of a movie. Numbered titles are now matched by their number. ([#218](https://github.com/mrnogood356/stashboard/pull/218))
* **The server no longer stops when a background refresh fails.** A failed refresh after a request or grab, or library automation failing to read its settings, could stop the whole server. These are now logged instead. ([#227](https://github.com/mrnogood356/stashboard/pull/227))
* **Backups include Find missing and Home rows.** A restore now brings back Find missing's settings and your Home rows, their order and how they look. ([#224](https://github.com/mrnogood356/stashboard/pull/224))
* **Back to your page after signing in.** Opening a link while signed out now takes you to that page after you sign in, instead of Home. ([#226](https://github.com/mrnogood356/stashboard/pull/226))
* **Full hidden lists say so.** Hiding a tag, studio or performer when 100 are already hidden used to drop it without a word. Now it tells you to unhide one first. ([#228](https://github.com/mrnogood356/stashboard/pull/228))
* **Skipping during a search.** A Skip made while Find missing was searching that scene could be overwritten, and Grab by itself could send the release you'd just skipped. Search, Grab and Skip now take turns on each scene. ([#234](https://github.com/mrnogood356/stashboard/pull/234))
* **Security and library updates.** Fixes for mysql2 and parse5, and updates to Angular, NestJS and Express. ([#192](https://github.com/mrnogood356/stashboard/pull/192), [#198](https://github.com/mrnogood356/stashboard/pull/198), [#233](https://github.com/mrnogood356/stashboard/pull/233))
* **Privacy cover while scrolling.** On an iPhone, swiping home while a scroll was still coasting could show the app in the app switcher instead of the privacy cover. The cover now also goes up when a fast scroll stops suddenly, the way a home swipe stops it. ([#237](https://github.com/mrnogood356/stashboard/pull/237), [#238](https://github.com/mrnogood356/stashboard/pull/238))
* **Identify's performer genders.** Stash's Identify now picks which performer genders to add, but Stashboard only knew its old "Include male performers" switch. So matching a download, and Identify jobs Stashboard starts, could add genders you'd left out. Both now follow Stash's list. ([#240](https://github.com/mrnogood356/stashboard/pull/240), [#239](https://github.com/mrnogood356/stashboard/issues/239))

## [1.7.9](https://github.com/mrnogood356/stashboard/compare/v1.7.8...v1.7.9) (2026-12-20)


### New

* **Find missing.** A new tool in Tools, beside Better copies, searches Prowlarr for wanted scenes that Whisparr hasn't found, a few an hour, in the hours you choose. It only takes a release whose name names the scene, on usenet, so Finished downloads checks the file before it's linked. A sure match waits for you to grab or skip, or is grabbed by itself if you allow it, with a cap on how many are on their way at once. A scene with nothing found is searched again after a day, three days, a week, then monthly. Its page shows the scene being searched right now, every scene still to search and when, each search and what it found, and every download it grabbed: one that turned out to be another scene sits beside the scene it really is, with Show older to go back through all of them. Downloads it sent say so on Downloads. You can set the smallest and largest file it will take, in GB, so it never grabs a file bigger than you want. It never takes a pack or site rip, and its Overview shows how much space its downloads have added to your library. It's off until you turn it on. ([#142](https://github.com/mrnogood356/stashboard/pull/142), [#144](https://github.com/mrnogood356/stashboard/pull/144), [#145](https://github.com/mrnogood356/stashboard/pull/145), [#151](https://github.com/mrnogood356/stashboard/pull/151))
* **Check these downloads.** A download that may be the wrong scene gets a card on Downloads: the scene it was grabbed for beside a frame of the file that arrived, its length and resolution, and what the catalog knows it as. Answer **Right** to link it, **Wrong** to keep the scene wanted and never grab that release for it again, or **Wrong scene, delete it**. On a phone the card fits the screen, and tapping the file name shows all of it. ([#141](https://github.com/mrnogood356/stashboard/pull/141), [#150](https://github.com/mrnogood356/stashboard/pull/150))
* **Answer wrong scenes on Find missing.** A download Find missing grabbed that needs checking now has its answers right on its Grabbed list: **It's the right scene**, **Keep it** as the scene it really is, or **Wrong scene, delete it** (tap twice to delete), so you don't have to go to Downloads to decide. ([#157](https://github.com/mrnogood356/stashboard/pull/157))
* **To do.** A new page, and a tab on the phone, gathers everything waiting on you in one place: downloads to check, matches to grab or check, and stuck downloads, each answered right there. Under them, one line each for duplicates, broken files and unmatched scenes. The red badge now clears as soon as you deal with something, instead of waiting for a refresh or another page. ([#158](https://github.com/mrnogood356/stashboard/pull/158))
* **Your library or all scenes.** A performer's or studio's page now has a switch at the top: **Your library**, with the scenes you have, or **All on StashDB** (or FansDB), with every scene they've made. Stashboard remembers the side you picked, so tapping a performer on a library scene opens there next time. When there's no catalog page, it says why: not linked to a catalog yet, linked only to ThePornDB (which Stashboard can't browse), linked to a catalog that isn't set up, or that catalog doesn't have them. A library page also offers Follow when they're linked, catalog pages get a **Not in your library** filter, and Fix my library says how many performers and studios aren't linked to any catalog. ([#178](https://github.com/mrnogood356/stashboard/pull/178))

* **Sort each Home row.** Customize Home has a **Sort by** choice for every row, saved per row. Still Waiting, library rows and catalog rows each get the orders that fit them, like recently added, newest or oldest release, or title, and rows that pick their own scenes (most played, top rated, shuffled and the like) can show them by release date or A–Z. **See all** opens in the same order where its page can sort. ([#179](https://github.com/mrnogood356/stashboard/pull/179))
* **A studio's performers open on that studio.** Tapping a performer on a studio's Performers list now opens their page showing only their scenes for that studio, with the studio picked in the Studio filter. Clear it to see all their scenes. ([#179](https://github.com/mrnogood356/stashboard/pull/179))

### Fixed

* **A download is checked before it's linked.** A release's name can say one scene and hold another, and a wrong grab was filed as the scene you wanted, so it looked like you had it. Each download through Finished downloads is now checked against the catalog by its fingerprints and length first. If it's another scene, it's linked as that one and the scene you wanted stays wanted. If it can't be told, it's held, not linked to the scene, for you to check on Downloads. ([#140](https://github.com/mrnogood356/stashboard/pull/140))
* **Coming Soon leaves out scenes you already have.** The row is for what Whisparr is still waiting for, but it listed every scene in the date range, so a scene out that day and already downloaded stayed on it. It now leaves out scenes in your library, including ones Stashboard downloaded and linked in Stash while Whisparr still calls them wanted, and drops one as soon as it arrives. Home also stops showing last visit's scenes in a row that has since emptied. ([#138](https://github.com/mrnogood356/stashboard/pull/138), [#148](https://github.com/mrnogood356/stashboard/pull/148), [#149](https://github.com/mrnogood356/stashboard/pull/149))
* **Stricter sure matches.** A release counted as naming the scene when it shared a performer and the studio, or most of the title's words, so another video by the same performer, or one with a title of common words, could be taken for the scene. A sure match now needs the title and one more of studio, date or performer, or a performer on the scene's date. Common words like "anal" or "big" only count when the release has the whole title, and a performer the studio is named after doesn't count. You'll see this when you pick a release yourself and in Better copies too. ([#151](https://github.com/mrnogood356/stashboard/pull/151))
* **The phone app no longer freezes for minutes.** After a wrong PIN, or leaving the app and coming straight back, the app could stop getting answers for 5–10 minutes while everything else on the server loaded fine. Stashboard closed idle connections after 5 seconds, and the phone could send its next request down one already closed, which never arrived. It now keeps them open for 2 minutes, so the phone closes them first. ([#155](https://github.com/mrnogood356/stashboard/pull/155))
* **Unlocking after coming back to the app.** Back from the background, the phone could send the PIN down a connection that died while it was away, and the lock screen said Stashboard didn't answer. It now tries once more by itself on a fresh connection before saying so; a wrong PIN is never sent twice. When the app gets no answers for 10 seconds, it now writes what it was waiting on to the log once it's back, since nothing reaches the server meanwhile. ([#152](https://github.com/mrnogood356/stashboard/pull/152))
* **The phone app locks again when you leave it.** The lock the phone sends as it leaves was refused as if another site had sent it, so the server never locked and the app unlocked itself on return. It's now let through, since locking can only make things safer. Closing the app in the switcher could beat that lock to the server, so it let you straight back in: the app now notes on the phone when it left and locks when it's opened again. The log also counts who holds connections open, once a minute, and warns when one device holds many. ([#154](https://github.com/mrnogood356/stashboard/pull/154), [#156](https://github.com/mrnogood356/stashboard/pull/156))
* **Answered wrong scenes leave Find missing's Wrong scene list.** The wrong count and the Wrong scene list counted every download that turned out to be another scene, even after you'd answered it, so the number never went down. They now hold only the ones still waiting for your answer, and drop as soon as you answer one. Answered ones stay under All. ([#159](https://github.com/mrnogood356/stashboard/pull/159))
* **Pages stay inside the phone screen.** On iPhone a long release or file name could stretch a page past the right edge, so text was cut off and rows of tabs and filters couldn't scroll to their last ones (like Needs a look on Find missing). Long names now wrap, and a page can't be wider than the screen. ([#160](https://github.com/mrnogood356/stashboard/pull/160))
* **Tab rows only scroll sideways.** On iPhone, the row of tabs on Find missing and other pages could be dragged up and down and bounced. Tab rows, filter rows and the small switch buttons on tool pages now only move sideways. ([#164](https://github.com/mrnogood356/stashboard/pull/164))
* **Long scene names fit their buttons.** On a wrong scene, the Keep it as button with a long scene name ran off the screen, and the It's actually caption sat higher than Grabbed for. The label now wraps inside the card, and the two sides line up. ([#161](https://github.com/mrnogood356/stashboard/pull/161))
* **Answering a download Stash moved or deleted works.** If you'd moved, merged or deleted a download in Stash before answering it in review, your answer couldn't be saved. Now your answer follows the download to the scene it's on now, or, if it's gone, is noted and the download leaves the list. ([#162](https://github.com/mrnogood356/stashboard/pull/162))
* **Duplicates removes just the copy's file.** A duplicate scene with more than one file couldn't be deleted from disk. Now just the copy's own file is deleted, and the scene keeps its other files, plays and details. This is only offered when that file is clearly a copy of the scene you keep. ([#162](https://github.com/mrnogood356/stashboard/pull/162))
* **Duplicates deletes a scene whose files are all copies.** A duplicate scene with two or more files, every one a copy of the scene you keep, still couldn't be deleted from disk. Now the whole scene and its files are deleted, and the sheet says so first. If the scene's files changed since the list was loaded, nothing is deleted and the list loads again. ([#163](https://github.com/mrnogood356/stashboard/pull/163))
* **Matches follow your Stash Identify settings.** Matching a scene ran Stash's Identify without the settings you saved in Stash, so options like "Set organized" were ignored and matched scenes weren't marked organized. It now uses your saved Identify settings, including each source's own, and a scene you match yourself is marked organized when your settings say so. Scenes matched before this aren't changed. ([#165](https://github.com/mrnogood356/stashboard/pull/165))
* **Not organized counts only matched scenes.** On Fix my library, Not organized counted every scene not marked organized, so scenes not matched yet were counted there and under Not matched. It now means what Stash's "Organized is false" with "Stash ID is not null" does: matched scenes you still need to check. ([#165](https://github.com/mrnogood356/stashboard/pull/165))
* **Wrong matches stay gone.** Saying a match wasn't the scene only hid that card, so the next run found the same wrong match and asked again. Stashboard now remembers each match you turn down for that scene and never offers it again. A different match found later still shows up for you to check. Only the matches the card showed you are remembered, and if a run changed the card while you were looking, it's shown again instead of guessing. ([#166](https://github.com/mrnogood356/stashboard/pull/166))
* **Download checks show a frame of the file.** A download to check could show an empty frame instead of a picture of the file. Stashboard now takes a frame from the file itself and shows that. When it can't tell which file on the Stash scene is the download's own (say, the same release was grabbed for two scenes), it shows the scene's picture, marked **Scene picture**, and names the release it grabbed, so you can always see what arrived. ([#166](https://github.com/mrnogood356/stashboard/pull/166), [#167](https://github.com/mrnogood356/stashboard/pull/167))
* **Downloads added in SABnzbd yourself come in.** A download you added in SABnzbd, from Prowlarr say, could fail with "isn't a download's own folder" when SABnzbd pointed at the video inside its folder rather than the folder. Stashboard now takes the folder the video is in, with the same checks, and brings it in like any other. A video loose in the category's folder is still left alone. ([#167](https://github.com/mrnogood356/stashboard/pull/167))
* **Drop-ins say why a SABnzbd download wasn't brought in.** A download you added in SABnzbd yourself that Finished downloads couldn't bring in was listed in the drop-in folder as "brought in by Finished downloads", with no reason. It now shows the reason it failed, and says to Retry it on Downloads once that's fixed, or, if it was cleared from Downloads, that it's left where it is. ([#172](https://github.com/mrnogood356/stashboard/pull/172))
* **The Bring in yourself folder is tidied after a move.** With Move on and the folder on another disk, a video is copied in and then its original deleted. If that delete failed, the original stayed in the folder for good as "Already brought in (same file)" and kept its folder. Stashboard now tries again on each check, once it has made sure the original is the same file as the one in your library, and says why if it still can't (like a permission problem). A release's .html files, like "Table of Contents.html", now go with the folder like .nfo files do. ([#173](https://github.com/mrnogood356/stashboard/pull/173))
* **Scenes deleted in Whisparr leave the Queue.** A scene you deleted in Whisparr, and that Stash doesn't have, stayed on the Queue as requested, and Remove couldn't clear it because Whisparr no longer had it. Stashboard now drops its request on its next check of Whisparr, once Stash confirms it doesn't have the scene, so it leaves the Queue by itself. ([#179](https://github.com/mrnogood356/stashboard/pull/179), [#181](https://github.com/mrnogood356/stashboard/pull/181), fixes [#180](https://github.com/mrnogood356/stashboard/issues/180))
* **Sheet text has side margins.** The text in the Duplicates, Samples and Merge sheets ran to the edges. ([#162](https://github.com/mrnogood356/stashboard/pull/162))

### Security

* **Patched build tools.** Updated tar, cross-spawn, minimatch, glob and terser past known security flaws. They are only used to build the app, not inside the image you run. ([#143](https://github.com/mrnogood356/stashboard/pull/143))
* **More patched build tools.** Updated minimatch, css-what (through beasties) and semver past known security flaws. Like the others, they're only used to build and test the app, not inside the image you run. ([#172](https://github.com/mrnogood356/stashboard/pull/172), [#177](https://github.com/mrnogood356/stashboard/pull/177))

## [1.7.8](https://github.com/mrnogood356/stashboard/compare/v1.7.7...v1.7.8) (2026-11-29)


### Fixed

* **Smaller copies keeps asking Whisparr to take the new file.** After swapping in a smaller file, Stashboard gave Whisparr 30 seconds to notice the old one was gone, then left it to the next morning's Organizer run. Until then Whisparr showed the scene as missing and could have downloaded it again. It now asks again after 1, 3 and 10 more minutes, and logs why if it stops. ([#136](https://github.com/mrnogood356/stashboard/pull/136))
* **An open Home keeps itself current.** Home loaded its rows once, when opened. Left open in a tab or the phone app, it kept showing scenes as downloading a day after they were in the library. It now checks again when you come back to it after five minutes or more, and every five minutes while it's on screen. ([#135](https://github.com/mrnogood356/stashboard/pull/135))
* **Search's "See all" lists every matching scene.** It opened the Scenes page sorted by Trending, and StashDB's Trending only includes scenes with recent activity: a search said "See all 100" and listed 21. A search now opens newest first. You can still pick Trending, and clearing the search keeps an order you chose. ([#134](https://github.com/mrnogood356/stashboard/pull/134))

## [1.7.7](https://github.com/mrnogood356/stashboard/compare/v1.7.6...v1.7.7) (2026-11-27)


### Fixed

* **A video keeps its place when App Lock locks as you leave.** With App Lock set to lock immediately, the lock went out before the player saved where you'd got to, so the save was refused and the video started over next time. ([#133](https://github.com/mrnogood356/stashboard/pull/133))
* **Settings → Appearance:** the page follows the header's light/dark button, so Save no longer flips it back, and Discard no longer puts "artwork" in the colour box. ([#133](https://github.com/mrnogood356/stashboard/pull/133))
* **Activity:** Show more doesn't list entries twice when new activity came in meanwhile. ([#133](https://github.com/mrnogood356/stashboard/pull/133))
* **FansDB performers and studios:** their pages show their own scenes. Opening a performer from a FansDB scene, or reloading a performer or studio page, found their details on FansDB but then asked StashDB for their scenes and filters, so the list came back empty and favouriting failed. The page now carries on in the catalog they're in. ([#132](https://github.com/mrnogood356/stashboard/pull/132))
* **Matches to check:** a match you saved from FansDB or ThePornDB stays saved. Files that came in unmatched are looked up again each day for two weeks, and that look skipped only scenes linked to StashDB, so a scene you'd matched on FansDB (as most OnlyFans ones are) came back to check the next day. Ones already back in the list clear on the next daily look. ([#129](https://github.com/mrnogood356/stashboard/pull/129))
* **"Can't reach the catalog" warning:** only your main catalog decides it now. If you browsed FansDB while it was down, Stashboard warned that the catalog was down though StashDB was fine, and FansDB answering could clear a real StashDB outage. ([#131](https://github.com/mrnogood356/stashboard/pull/131))
* **Setup check:** a paused Whisparr indexer says how long it stays paused ("for another 2 h"), not a time in UTC. ([#131](https://github.com/mrnogood356/stashboard/pull/131))

## [1.7.6](https://github.com/mrnogood356/stashboard/compare/v1.7.5...v1.7.6) (2026-11-27)


### Fixed

* **What's new** shows the notes for each update again. After 1.7.4 and 1.7.5 it opened as an empty box, and it now never opens without something to show. Missed the 1.7.5 notes? They're under About → What's new. ([#127](https://github.com/mrnogood356/stashboard/pull/127))

## [1.7.5](https://github.com/mrnogood356/stashboard/compare/v1.7.4...v1.7.5) (2026-11-27)


### Security

* **Changes sent from another app on the same host are refused.** Your login keeps other websites out, but a browser counts every app on the same host (another port, as on Unraid) as the same site. A page in one of those could have quietly sent a change to Stashboard with your login. Such changes are now refused, over HTTPS and plain HTTP alike, behind a reverse proxy too. Stashboard's own pages, the phone app, Whisparr's webhook and scripts aren't affected. ([#126](https://github.com/mrnogood356/stashboard/pull/126))

### Fixed

* **Finished downloads:** a file you drop in again where one was moved from before is brought in, even at the same size. A file left behind by a move across disks isn't brought in twice. ([#121](https://github.com/mrnogood356/stashboard/pull/121))
* **Finished downloads:** a drop-in whose match look-up fails is tried again, rather than counted in with no match note. ([#121](https://github.com/mrnogood356/stashboard/pull/121))
* **Finished downloads:** a file isn't put back after it reached the library when only clearing its temporary name fails (some network shares), so there's no second copy. ([#121](https://github.com/mrnogood356/stashboard/pull/121))
* **Finished downloads:** SABnzbd's history is read past its first 200 entries before a download is given up on. A download SABnzbd just took is remembered through a brief database blip. A name starting with two dots (`..Scene.mkv`) is no longer refused. ([#121](https://github.com/mrnogood356/stashboard/pull/121))
* **Finished downloads:** downloads waiting on a busy Stash take turns, so 50 of them can't hold up newer ones. After a week of waiting one is given up on, with a note to link it in Library Tools. Retry gives it a fresh week. ([#121](https://github.com/mrnogood356/stashboard/pull/121))
* **Requests:** a scene you want shows SABnzbd's own download progress, then "Downloaded", rather than Whisparr's percentage, which can be a minute or more behind. ([#126](https://github.com/mrnogood356/stashboard/pull/126))
* **Finished downloads:** finished downloads and files show, and are listed by, when they came in. A later look that matched an old one no longer makes it read "5 min ago" and jump to the top. ([#126](https://github.com/mrnogood356/stashboard/pull/126))
* **Better copies:** active hours are in your own time zone, not the server's, and the settings backup keeps it. ([#121](https://github.com/mrnogood356/stashboard/pull/121))
* **Better copies:** says which old file couldn't be deleted, instead of "both kept" when some were already gone. A grab that turns out to be already in Stash no longer sits on "Sent to SABnzbd". Grab is only offered when it can work. ([#121](https://github.com/mrnogood356/stashboard/pull/121))
* **Requests:** a download paused in SABnzbd or Whisparr is shown as downloading, not failed, and no longer sends a "Download failed" notification. The Requests page still says it's paused. ([#125](https://github.com/mrnogood356/stashboard/pull/125))
* **Requests:** the Added tab finds requests behind a big import of other scenes. Importing a stuck Whisparr download no longer files a second video under the same scene. ([#121](https://github.com/mrnogood356/stashboard/pull/121))
* **Requests:** when Whisparr has paused indexers, the time they're back is in your own time, and turned-off ones aren't counted. The request sheet says why its options couldn't load. ([#121](https://github.com/mrnogood356/stashboard/pull/121))
* **Library:** the tag and studio pickers search for `%` and `_` as typed, instead of taking them as wildcards. ([#125](https://github.com/mrnogood356/stashboard/pull/125))
* **Schedules:** a job no longer misses a day when the once-a-minute check slipped past its minute, or another job was still running then. It runs up to an hour late, once. ([#121](https://github.com/mrnogood356/stashboard/pull/121))
* **ntfy notifications** keep names with accents ("New from Zoë"). ([#121](https://github.com/mrnogood356/stashboard/pull/121))

## [1.7.4](https://github.com/mrnogood356/stashboard/compare/v1.7.3...v1.7.4) (2026-11-25)


### New

* **Better copies: choose a release yourself.** Recent scenes, and tried ones that failed, were kept alongside or were removed, have a **Choose a release** button. It lists what Prowlarr finds for the scene, lets you search your own way, and says why your rules would skip each one. **Replace with this** sends your pick to SABnzbd as the scene's replacement. ([#120](https://github.com/mrnogood356/stashboard/pull/120))
* **Downloads shows how each file you brought in was matched:** by its fingerprint, by its name, from Whisparr, or on a later look. One that's **Not matched yet** has **Find a match**, which opens the scene's edit sheet with Fill from StashDB. A likely match has **Check it**. ([#120](https://github.com/mrnogood356/stashboard/pull/120))
* **Search says where each result is from.** A switch for Everywhere, My library or StashDB. Quick search groups results as "In your library" and "On StashDB", and **See all** is always there. ([#119](https://github.com/mrnogood356/stashboard/pull/119))
* **Files you drop in are matched by their name too,** when the name, date and length agree. Ones not matched yet are looked up again each day for two weeks, and put in their folder, named by your rename pattern, once matched. ([#119](https://github.com/mrnogood356/stashboard/pull/119))


### Faster

* **StashDB pages load faster.** An answer is reused for three minutes, and anything you change there (a follow or favourite) clears it straight away. ([#120](https://github.com/mrnogood356/stashboard/pull/120))


### Fixed

* **Better copies:** "Check only the failed" now checks the scenes in the Failed list. ([#116](https://github.com/mrnogood356/stashboard/pull/116))
* **Better copies:** only one replacement is sent per scene, whether you choose it, grab a listed match or the background search finds one. A release that failed before can't be sent again under another name, and a replacement never goes through Prowlarr. ([#120](https://github.com/mrnogood356/stashboard/pull/120))
* **Better copies:** the background search leaves a scene alone while its replacement is downloading, so its record isn't written over. ([#120](https://github.com/mrnogood356/stashboard/pull/120))
* **Drop-ins:** a file matched later, or by you, is still put in its folder, even when that's interrupted or many newer files have come in since. Its match note is kept through each step. ([#119](https://github.com/mrnogood356/stashboard/pull/119), [#120](https://github.com/mrnogood356/stashboard/pull/120))
* **Find a match** opens Edit for the scene it's for, even when you were on another scene. It won't open when you've already left, or for a scene you moved away from before it loaded. ([#120](https://github.com/mrnogood356/stashboard/pull/120))


## [1.7.3](https://github.com/mrnogood356/stashboard/compare/v1.7.2...v1.7.3) (2026-11-21)


### Features

* Better copies: "Look for another" now sits on failed tries, where it's wanted, and no longer on "Kept both" ones
* Better copies: "Check N failed again" looks again at only the scenes whose last try failed, next to "Check all again"
* Better copies: a "Kept both" try whose download landed on its own scene has "See what it grabbed", to open that scene, and "Remove it", which deletes that scene and its file after a second tap. Your old file always stays

### Bug Fixes

* Better copies grabs the wrong scene far less often:
  * a release must name the scene's title, or its studio and day; a studio and a performer alone (like "ManyVids.2023.Performer…") fits every clip they put up
  * packs, site rips and compilations are never grabbed
  * a performer's name no longer counts as the title, so a scene called "Jenna Ivory" no longer matches "The Seduction Of Jenna Ivory"; this also sharpens matching for requests and downloads
* Better copies leaves room above your size floor, so a release right at it no longer comes in just under, and the floor and cap messages show two decimals (1.47, not "1.5, under the 1.5 floor")

## [1.7.2](https://github.com/mrnogood356/stashboard/compare/v1.7.1...v1.7.2) (2026-11-21)


### Features

* You may enjoy is smarter: it learns the categories you watch, adds popular scenes in them, finds performers who often appear with the ones you watch, and spreads the list so no studio or person fills a screen
* Studio and performer pages show scenes sent to StashDB that aren't accepted yet, under "Waiting to be added", each opening its edit on StashDB
* Renaming a performer or studio, or editing a tag, in Stash shows up in Stashboard within about 30 seconds

### Bug Fixes

* Scenes you add yourself are renamed once matched again: a scene you'd requested (so Whisparr had it as wanted, with no file yet) was skipped by "Rename after matching" and Rename files. Only scenes Whisparr has a file for are left alone now, and the log says why when a rename changes nothing
* A performer, studio or scene opened from Search goes "Back to Search", and results opened from the search box go back to Search for the same words
* Library performer and studio pages say where their back link goes

### Performance Improvements

* Faster first load on phones: about 28% less to download before the first page shows, and Home's own code is half the size
* Pages preload in quiet moments, and not at all on Data Saver or 2G
* The full re-read of your Stash library runs about 60% less often, skipping itself while another sync ran recently

## [1.7.1](https://github.com/mrnogood356/stashboard/compare/v1.7.0...v1.7.1) (2026-11-20)


### Features

* Edit a library scene's details like Stash's Edit tab: title, date, studio, people, tags, links and, on Stash 0.32, its production date
* Edit many library scenes at once: set a studio, add or take off performers and tags
* Add a performer or studio to Stash right from the edit sheet, and fill in an unmatched scene from StashDB
* Subtitles in the player, picked under More, staying in your language from one scene to the next
* The library can filter by resolution, and each row of Stats → By resolution opens it
* Studios get "In my library", like Performers, and Home's catalog rows can leave out scenes you already have
* One scene a row in the library on phones, if you like
* Finished downloads show where they'll be filed
* Find downloads marks a release SABnzbd couldn't download before, says why, and lists it last
* An "On this device" check on the Privacy page
* Broken files follows the Stash job it starts

### Bug Fixes

* Better copies no longer grabs a release that already failed, even when an indexer gives it a new name
* Dragging the seek bar on phones is smooth: no flicker, no getting stuck, the preview stays on screen
* The player's controls stay up while a menu is open and hide again after
* The logs are much quieter: routine background work is at debug, and a service that's down is warned about once, with a line when it's back
* A health refresh answers within seconds even when a service hangs
* Generate answers as soon as Stash starts it, and the page follows the preview rescan after
* The phone app keeps the eye (blur) setting, and covers the screen sooner in the app switcher
* App Lock writes what it did on the phone to the log, for tracing a lock that didn't happen
* What's new shows once per update, and About no longer calls a release "behind"
* Back links return to the page as you left it
* Home rows show a match or other library change on the next visit
* In my library lists page through one ranking, so a studio or performer isn't missed or shown twice
* Security: lifts the `effect` package (used by Prisma) to 3.22.x, past its security fix

## [1.7.0](https://github.com/mrnogood356/stashboard/compare/v1.6.0...v1.7.0) (2026-11-15)

### Features

* Better copies swaps big files for smaller ones a few scenes an hour, checks each new file before replacing anything, shows the space given back, and keeps a Tried tab with Check again
* Follow performers and studios to get their new scenes, only with the tags you choose
* Watch later with a play queue, a History page, and better related scenes
* Chapter playlists: play a scene's chapters back to back or shuffled
* The player can loop a part or a chapter, mirror the picture, and skip to the next chapter
* Colourful themes, and an accent colour that matches the artwork
* One Browse page and one Wanted page, with a filter bar that puts every choice one tap away
* A Search tab on phones, for finding anything from one place
* Performer and studio pages look the same for catalog and library, with photos one at a time and a studio's performers listed and searchable
* Scene cards show quality and length on the picture, and Stash 0.32's production date
* Match scenes and Rename files, with renames that follow Whisparr's naming and never touch Whisparr's files
* Merge performers and studios, keeping details from the ones removed, and mark performers who've died
* Broken files checks files on disk and everything Generate makes, says what's wrong with each, fixes what Stash skips, and lets you skip scenes you want to keep
* Duplicates lets you choose which copy to keep, not only the suggested best one
* Requests are now called Wanted, like Whisparr, and each card shows its download
* Pull to refresh rebuilds the page in place
* Stash jobs says which jobs Stashboard started
* You may enjoy can be picked by category, and shuffled

### Bug Fixes

* Hover previews are made for every new scene, including on Stash 0.32 development builds
* Automation never scans the whole library on its own
* Downloads are tied to the right scene, and a release matching only the studio and date is no longer a strong match
* Failed downloads are cleaned up, including their _FAILED_ folders
* Better copies never grabs a failed release again, settles stuck tries, and looks for another release by itself
* A stuck library sync can no longer leave every page waiting, and a server that doesn't answer shows "Can't reach Stashboard"
* A Stash 403 says how to let Stashboard in, after Stash 0.32's new public-address rule
* Backups keep Better copies and Schedules settings
* Quick hide and the app-switcher cover work reliably on iPhone
* Phone screens no longer scroll sideways, and the page behind menus and sheets stays put
* Settings ask before dropping unsaved changes
* Merge no longer suggests different people who only share an alias

## [1.6.0](https://github.com/mrnogood356/stashboard/compare/v1.5.1...v1.6.0) (2026-11-05)


### Features

* 1.6 — Quick hide, instant Home, health history, library cleanup tools and schedules ([040b010](https://github.com/mrnogood356/stashboard/commit/040b0100890f58553db82c16f2b74d0fde0df39b))
* **about:** Last 7 days: how each service answered, hour by hour ([d3bde44](https://github.com/mrnogood356/stashboard/commit/d3bde441242f94afef76467a9c87c51fc55d3979))
* **activity:** see which files a rename or move run moved ([523c472](https://github.com/mrnogood356/stashboard/commit/523c4724ce59c3f5571b4e0d9f25122e80bbdebf))
* **duplicates:** a smarter best copy, why it was picked, and removing every extra copy at once ([9570bad](https://github.com/mrnogood356/stashboard/commit/9570badedae979699fb5ee3742dd977cedcd60b6))
* **home:** rows open at once, kept on the server and refreshed behind ([9356944](https://github.com/mrnogood356/stashboard/commit/93569448a12e6d7fd9ddc0b152ff720a54c01213))
* **player:** a Next chapter button, for phones without a ] key ([3cce014](https://github.com/mrnogood356/stashboard/commit/3cce0149d66fc3d99c802214e49f51ae3e13998a))
* **privacy:** Quick hide, blur on open or when idle, and nothing left unblurred ([bca2d5c](https://github.com/mrnogood356/stashboard/commit/bca2d5c0d0ffe276a82f71494b02c9013176ace5))
* **requests:** say why a download failed, in plain words, and what to do ([6f27e29](https://github.com/mrnogood356/stashboard/commit/6f27e29d16fcd96da2bd740b833414627a0e8725))
* **schedules:** choose when jobs run, and schedule Stash's Scan, Generate and Clean ([b8bab55](https://github.com/mrnogood356/stashboard/commit/b8bab550ec4efe30729db804e00056bee1ffbf85))
* **tools:** Tag cleanup and Broken files ([bdc555f](https://github.com/mrnogood356/stashboard/commit/bdc555fcc8267c321c8237a4adbf643b26bb0758))


### Bug Fixes

* address review on duplicates, broken files, Quick hide, Home rows and activity ([8933293](https://github.com/mrnogood356/stashboard/commit/89332935ebe54f6e7d6926ed98a759b76215de2e))
* keep the best duplicate the same in any order, and say what a scheduled organizer job did ([81549b5](https://github.com/mrnogood356/stashboard/commit/81549b5144429da5385d3a28b2ca928ed6323827))

## [1.5.1](https://github.com/mrnogood356/stashboard/compare/v1.5.0...v1.5.1) (2026-11-05)


### Features

* **suggestions:** a You may enjoy page with every pick; the Home row's See all opens it ([e08ed91](https://github.com/mrnogood356/stashboard/commit/e08ed91ef4b5fd26a56d349383e64d4718efe8af))


### Bug Fixes

* **about:** show What's new after an update even when the browser forgot its version, and open it from About ([ce9b425](https://github.com/mrnogood356/stashboard/commit/ce9b4257c63a267ef759761f6acd14e4dc2bf8f4))
* address review on What's new and the obscured feed ([9f344d8](https://github.com/mrnogood356/stashboard/commit/9f344d8967f9c3d6f109ec7869f24a2c9d4efe9a))
* no preview clips while images are obscured; What's new after an update; You may enjoy page ([0129d24](https://github.com/mrnogood356/stashboard/commit/0129d246b893fc4d3459c30b8c299c8cbb0add1c))
* **previews:** no preview clips while images are obscured ([70cf882](https://github.com/mrnogood356/stashboard/commit/70cf882cfd77595ad51ce92ab7b89005e6a18b25))

## [1.5.0](https://github.com/mrnogood356/stashboard/compare/v1.4.0...v1.5.0) (2026-11-05)


### Features

* 1.5 — You may enjoy, Library stats, FansDB ownership, stall watchdog, release checks, and fixes ([2c0736a](https://github.com/mrnogood356/stashboard/commit/2c0736a594977b689b1ff16d8a21358c0fc1a4bb))
* **about:** say whether Stash transcodes video with the GPU or the CPU ([36b4f55](https://github.com/mrnogood356/stashboard/commit/36b4f5543c9312c69b32b4be961b529a9a2695cf))
* **downloads:** clear finished and failed downloads, or the whole history ([36b4f55](https://github.com/mrnogood356/stashboard/commit/36b4f5543c9312c69b32b4be961b529a9a2695cf))
* **downloads:** show the scene's picture instead of a large download icon ([36b4f55](https://github.com/mrnogood356/stashboard/commit/36b4f5543c9312c69b32b4be961b529a9a2695cf))
* **downloads:** Waiting in Whisparr lists downloads that need a manual import, with Import and Remove ([36b4f55](https://github.com/mrnogood356/stashboard/commit/36b4f5543c9312c69b32b4be961b529a9a2695cf))
* **fansdb:** scenes you have show as yours by their file too ([4ef1cf4](https://github.com/mrnogood356/stashboard/commit/4ef1cf445a51f52af82b9635c2094b0ae1e5e9a8))
* **home:** Customize Home as rows, with a look per row and ready-made rows ([03fa183](https://github.com/mrnogood356/stashboard/commit/03fa183909197e8eb828aece4a93fa6fcee71ab0))
* **logs:** say when the server stops answering, and what it was doing ([146c0bc](https://github.com/mrnogood356/stashboard/commit/146c0bc3e561de5f3f966f779c89977e3a93f96b))
* **organizer:** Overview, Review and Settings tabs instead of stacked cards, with "Stuck in Whisparr's import" on the Overview ([36b4f55](https://github.com/mrnogood356/stashboard/commit/36b4f5543c9312c69b32b4be961b529a9a2695cf))
* **organizer:** say why renaming after import or cleaning up empty folders did nothing ([36b4f55](https://github.com/mrnogood356/stashboard/commit/36b4f5543c9312c69b32b4be961b529a9a2695cf))
* **organizer:** send scenes Whisparr added that you already have, once a day after the nightly match ([36b4f55](https://github.com/mrnogood356/stashboard/commit/36b4f5543c9312c69b32b4be961b529a9a2695cf))
* **player:** chapters play each marker's preview clip, and the chapter list shows each marker's picture ([36b4f55](https://github.com/mrnogood356/stashboard/commit/36b4f5543c9312c69b32b4be961b529a9a2695cf))
* **previews:** on phones, the scene card in the middle of the screen plays its preview, as in Stash ([36b4f55](https://github.com/mrnogood356/stashboard/commit/36b4f5543c9312c69b32b4be961b529a9a2695cf))
* **requests:** You may enjoy, on Requests and as a Home row ([cfff105](https://github.com/mrnogood356/stashboard/commit/cfff105b23269d474bfb5956727cd0faf16b03b5))
* **scenes:** the studio under a library scene opens the studio's catalog page, with every scene and the ones you have marked ([36b4f55](https://github.com/mrnogood356/stashboard/commit/36b4f5543c9312c69b32b4be961b529a9a2695cf))
* **search:** finds catalog studios and performers the catalog's own search misses, like Blacked Raw for "blackedraw" ([36b4f55](https://github.com/mrnogood356/stashboard/commit/36b4f5543c9312c69b32b4be961b529a9a2695cf))
* **search:** one list of performers, studios and scenes from your library and the catalog, with filters and a top result, in Search and Ctrl+K ([36b4f55](https://github.com/mrnogood356/stashboard/commit/36b4f5543c9312c69b32b4be961b529a9a2695cf))
* **suggestions:** pick catalog scenes from what you watch most ([7c56914](https://github.com/mrnogood356/stashboard/commit/7c569147e5bfb6b496145a26d6ebbe35ab7c8adc))
* **tools:** Library stats: what takes up the space, and what re-encoding could save ([126042b](https://github.com/mrnogood356/stashboard/commit/126042bd0fdc43494b48ea4bc2983ccb7065b2cf))
* **web:** tidier phone layouts for tabs, performer and studio pages, Calendar, Settings, Requests and Downloads ([36b4f55](https://github.com/mrnogood356/stashboard/commit/36b4f5543c9312c69b32b4be961b529a9a2695cf))


### Bug Fixes

* address review on suggestions, stats, watchdog, transcoding and the commit check ([6e89873](https://github.com/mrnogood356/stashboard/commit/6e89873b232fb1d9732d9ef25785d7a9c41d4dc0))
* address the second review on stats, the watchdog and GPU steps ([20799f9](https://github.com/mrnogood356/stashboard/commit/20799f906c8b12dd2e437c9b42886a9fe4ab3091))
* **ci:** keep every release image, so there's always one to roll back to ([8c4edaa](https://github.com/mrnogood356/stashboard/commit/8c4edaa66716b72a26be6bb1c466de1e4442d522))
* **deps:** pin patched glob and minimatch ([21a457e](https://github.com/mrnogood356/stashboard/commit/21a457e09ba6f4c92f6644af7eb986500c3ac8ff))
* **home:** rows open at their first scene ([3ddf13b](https://github.com/mrnogood356/stashboard/commit/3ddf13bacb719854e33fcca97a6875c907a7eba5))
* **logs:** a player that moves on isn't a stream failure, and slow-by-nature requests aren't slow ([cc7e7e2](https://github.com/mrnogood356/stashboard/commit/cc7e7e2c13bb91caa6adfe58a502b4a4324ddd57))
* **organizer:** matching sends the fingerprints of every file in a scene, not just the first ([36b4f55](https://github.com/mrnogood356/stashboard/commit/36b4f5543c9312c69b32b4be961b529a9a2695cf))
* **organizer:** Move to Unmatched and Rename no longer move the same files back and forth ([36b4f55](https://github.com/mrnogood356/stashboard/commit/36b4f5543c9312c69b32b4be961b529a9a2695cf))
* **organizer:** stricter name matching: a strong match needs the title or the date to agree, not just length, studio and performers ([36b4f55](https://github.com/mrnogood356/stashboard/commit/36b4f5543c9312c69b32b4be961b529a9a2695cf))
* **player:** a click on the picture shows the controls instead of pausing ([36b4f55](https://github.com/mrnogood356/stashboard/commit/36b4f5543c9312c69b32b4be961b529a9a2695cf))
* scenes you have show as yours when browsing FansDB ([9462b6e](https://github.com/mrnogood356/stashboard/commit/9462b6e0d036dcbd601aa65f659a05675639698a))
* **web:** About says why there's no Install on an http:// address ([6858eae](https://github.com/mrnogood356/stashboard/commit/6858eae50a9d4bcda7e54aa5660896230f43ab90))
* **web:** copy buttons work on http:// addresses ([1b184b2](https://github.com/mrnogood356/stashboard/commit/1b184b26e938a8094e9511fa873956948c0a6273))
* **web:** dropdown menus open without a flash in the Glass style ([36b4f55](https://github.com/mrnogood356/stashboard/commit/36b4f5543c9312c69b32b4be961b529a9a2695cf))

## [1.4.0](https://github.com/mrnogood356/stashboard/compare/v1.3.0...v1.4.0) (2026-10-30)


### Features

* a bug report form, and Report a problem in About & health ([5440bfc](https://github.com/mrnogood356/stashboard/commit/5440bfc433abf29a788578d3534cf9e95d10b287))
* **notifications:** send to Pushover, and to protected ntfy topics ([a7f318f](https://github.com/mrnogood356/stashboard/commit/a7f318fae2c834c0be3fcb10c88de346580481ec))
* say what's new the first time Stashboard opens after an update ([ba22b9b](https://github.com/mrnogood356/stashboard/commit/ba22b9ba0ff9bbe99f9c64aa6908e98ca2c1ba31))
* **security:** encrypt saved API keys, tokens and secret links ([e65ea51](https://github.com/mrnogood356/stashboard/commit/e65ea5124c2f8a0b9c5f569665982171abd29216))
* **settings:** back up every setting to a file, and restore it ([a6f7840](https://github.com/mrnogood356/stashboard/commit/a6f784008c2b8a6004a088822ccb9e9b992198be))


### Bug Fixes

* address review on notifications, Report a problem and What's new ([40dba06](https://github.com/mrnogood356/stashboard/commit/40dba062bc6a27b6ddeacea8359e82613250f41e))
* **security:** address review on secret encryption ([f9534b7](https://github.com/mrnogood356/stashboard/commit/f9534b7b475fdc2ded37a604a81af1dcc2fb7ca0))
* **web:** back links say Requests and Downloads, not Acquisition ([048fd3f](https://github.com/mrnogood356/stashboard/commit/048fd3f5abc736231bbfedb5273ff7415044793c))
* **web:** channel chips fit a phone; What's new names the release ([c150249](https://github.com/mrnogood356/stashboard/commit/c1502493572c7d0e2c5fc1bd5a7c5dd6091ee2a3))

## [1.3.0](https://github.com/mrnogood356/stashboard/compare/v1.2.0...v1.3.0) (2026-10-29)


### Features

* **appearance:** make the artwork backdrop its own Adaptive glass style ([cc7adac](https://github.com/mrnogood356/stashboard/commit/cc7adac7468ff09703ebe0152cc1b9dc029068ca))
* show Whisparr's scenes on the calendar too ([51c1608](https://github.com/mrnogood356/stashboard/commit/51c1608978116ce28b7cc5a8a93d7d8d2fe2be8c))
* **web:** bring Downloads and the Tools hub in line with Requests and Settings ([1eb92d9](https://github.com/mrnogood356/stashboard/commit/1eb92d9c2c0e7cf26c09361fc6fd1d03c5deabaa))
* **web:** give each suggested match its own card ([45aecc0](https://github.com/mrnogood356/stashboard/commit/45aecc033ce7811fa63ee5d53ddc253a9d5ff3d6))
* **web:** tidy Duplicates, Samples, Fix and Match & rename lists ([8f9169c](https://github.com/mrnogood356/stashboard/commit/8f9169c03c3b69095328cdb03b1a9c2feec07ad2))


### Bug Fixes

* address review on the calendar, Tools hub and match cards ([74cd7e9](https://github.com/mrnogood356/stashboard/commit/74cd7e9f29ced72e8a1640e96809a540d96f362f))
* **appearance:** keep the scene hero's backdrop in plain Glass ([c8b40e3](https://github.com/mrnogood356/stashboard/commit/c8b40e34b7735d4acdadbc00ee42b6d3507f4abb))
* **calendar:** ask the catalog for the month instead of paging to it ([9d68337](https://github.com/mrnogood356/stashboard/commit/9d68337e09c0b52f8f7da3b8a813336a6b52df9b))

## [1.2.0](https://github.com/mrnogood356/stashboard/compare/v1.1.1...v1.2.0) (2026-10-29)


### Features

* "Scenes you already have" is one setting in Settings → Hidden ([1bc1a2b](https://github.com/mrnogood356/stashboard/commit/1bc1a2bb6e63c9755a9222464fb198ec5ff2fed1))
* a Glass style for any theme ([70b8cba](https://github.com/mrnogood356/stashboard/commit/70b8cba16d37ca9374fd73e15475ca21a27dcc1e))
* a Glass style for any theme ([3f5a85a](https://github.com/mrnogood356/stashboard/commit/3f5a85a9a98effc4de0314e4a263b95433509561))
* a release calendar ([a6d5294](https://github.com/mrnogood356/stashboard/commit/a6d529438c296fd298372e3869e50b8e9bcbcea1))
* Find my services in setup ([8421974](https://github.com/mrnogood356/stashboard/commit/8421974d5498f40e02621ce082da160e3ce07bb8))
* one "Scenes you already have" setting, a UI tidy-up and eight new themes ([7b347ef](https://github.com/mrnogood356/stashboard/commit/7b347ef133d76d401880ef4a8e4a9aee1cc94010))
* release calendar, Find my services, safer defaults and an Unraid template ([d6c9389](https://github.com/mrnogood356/stashboard/commit/d6c9389d8711ff392263b812f1cdd589db3cd17d))
* Requests everywhere, loading placeholders, plainer scene and Settings pages ([a6b0748](https://github.com/mrnogood356/stashboard/commit/a6b07482708a884a49b338011f1d7ae84f310515))
* Requests in the phone tab bar, with a count of what failed ([14dbd58](https://github.com/mrnogood356/stashboard/commit/14dbd589ab81a296e356d6f1b756cdccbfbd072d))
* Requests shows the downloads you started yourself ([dddd3f0](https://github.com/mrnogood356/stashboard/commit/dddd3f0d5ce5ade3f9e1482b8f0602003941314b))
* Requests shows where each request is, like Seerr ([d2cd2c6](https://github.com/mrnogood356/stashboard/commit/d2cd2c606f83ca60442d47a871cd94df7dc21899))
* Requests shows where each request is; Home updates faster ([29d98c1](https://github.com/mrnogood356/stashboard/commit/29d98c1b2e4d6d431504f3d5aecb7227bfceffe6))
* safer defaults for exposed installs ([eeb1762](https://github.com/mrnogood356/stashboard/commit/eeb1762f01f2cf36cad8b220e21b88503364713c))
* **web:** a fuller player: speed, volume, jumps, chapters and hold for 2× ([88e8f1e](https://github.com/mrnogood356/stashboard/commit/88e8f1ecf61c9e7328c381c6ea49445279fcf6d7))
* **web:** calmer look, tidier Integrations and tools ([a245b1b](https://github.com/mrnogood356/stashboard/commit/a245b1bc4ad37be767dabe6aacf3620fe1a571b9))
* **web:** calmer, more consistent look ([6b12784](https://github.com/mrnogood356/stashboard/commit/6b12784d9ea1dfe6cbacbf434b98be44d28d0a5c))
* **web:** install Stashboard as an app, and open it offline ([cea19db](https://github.com/mrnogood356/stashboard/commit/cea19db4c38a6816397cc408374641543baad83f))
* **web:** installable app, Ctrl+K search, a fuller player, instant scene pages ([74b2510](https://github.com/mrnogood356/stashboard/commit/74b2510d88c25d7fd5a4b5f2ba02a8195381a0d5))
* **web:** placeholder cards while pages load ([0979d57](https://github.com/mrnogood356/stashboard/commit/0979d573bf7cbe947016b600d50c29b36d49abf0))
* **web:** plainer Settings pages ([8910a38](https://github.com/mrnogood356/stashboard/commit/8910a387c4e204dc0850ca6c2fa64042aca7a567))
* **web:** scene pages open instantly: their details load as you point at them ([204ed85](https://github.com/mrnogood356/stashboard/commit/204ed855614c32277e412319b94f2c39bc45f534))
* **web:** search everything from anywhere with Ctrl+K ([57aab42](https://github.com/mrnogood356/stashboard/commit/57aab42ea28dca17209c0857adb84ddf776fea6c))
* **web:** tidier Integrations and tool pages ([73c4e8e](https://github.com/mrnogood356/stashboard/commit/73c4e8ee597c01ae008d3f50f9e57874bf554c6b))
* **web:** tidier scene page ([dc3896d](https://github.com/mrnogood356/stashboard/commit/dc3896dac4a9410fdd20704e1a01a2f0727691f6))


### Bug Fixes

* address review on setup code, calendar dates, discovery and Unraid docs ([338a71e](https://github.com/mrnogood356/stashboard/commit/338a71e9295e5de5da76e7880b44bbda5139d683))
* **api:** new Stash scenes reach Home within half a minute ([ea156ae](https://github.com/mrnogood356/stashboard/commit/ea156aeb532889363003e767b6feab426408c679))
* **logs:** one line when a service or the database is down ([a8e6451](https://github.com/mrnogood356/stashboard/commit/a8e64511c6629018787989ceae19e1bb34ed93bc))
* Requests refresh can't drop cards; Added tab queries once ([846836c](https://github.com/mrnogood356/stashboard/commit/846836c2650c6a06c3b3472c667455e3b884df07))
* review fixes for Requests, the scene page and Settings ([6765656](https://github.com/mrnogood356/stashboard/commit/6765656a05195c72bbc421394f390ac0d7486f84))
* **web:** a back button on every section the phone opens from More ([959a9c8](https://github.com/mrnogood356/stashboard/commit/959a9c8d612c952a6732f130176ea66060fedcbb))
* **web:** address review on the UI refresh ([a16116f](https://github.com/mrnogood356/stashboard/commit/a16116f135f8f7200b9b35fdae5ee275e421ef27))
* **web:** calmer Requests cards ([a2eac11](https://github.com/mrnogood356/stashboard/commit/a2eac117ab53324588c690309e7f6959d8d9058a))
* **web:** glass leaves scene cards solid ([888a3ba](https://github.com/mrnogood356/stashboard/commit/888a3ba1abef8bbeb64f003c78e6064a3371441c))
* **web:** leave the browser's bare "Script error." out of the log ([1913653](https://github.com/mrnogood356/stashboard/commit/1913653357830742736b42e0d6e0ad16bec996e8))
* **web:** page headers stop squeezing on phones ([d0a0638](https://github.com/mrnogood356/stashboard/commit/d0a0638ec8afe0b4b17c67cc9d967a660d39ea42))
* **web:** plain words in empty pages and outage notices ([6b5098b](https://github.com/mrnogood356/stashboard/commit/6b5098be12b9988e5531c9e1879a3fa1407f3d93))
* **web:** review fixes for offline, search and the player ([ea48d96](https://github.com/mrnogood356/stashboard/commit/ea48d96d6d5f4282e3e33f53ea5cdec2d9fe1912))
* **web:** review fixes for switches, downloads and the hide-owned move ([86ac6ed](https://github.com/mrnogood356/stashboard/commit/86ac6ed945b93331443111203201839a96fce80f))
* **web:** section buttons keep their size on phones ([1f4fb51](https://github.com/mrnogood356/stashboard/commit/1f4fb51528947b9150e9eed424c602a302cfe391))


### Performance Improvements

* **web:** cheaper scene card layout ([e517079](https://github.com/mrnogood356/stashboard/commit/e517079ce63b2ca503800ce478c24e901a0b64a4))

## [1.1.1](https://github.com/mrnogood356/stashboard/compare/v1.1.0...v1.1.1) (2026-10-28)


### Bug Fixes

* **deps:** patched undici and multer ([aca2d44](https://github.com/mrnogood356/stashboard/commit/aca2d445b7c21449af8d835ef18d6e5f48df25d9))
* **deps:** patched undici and multer ([99997d9](https://github.com/mrnogood356/stashboard/commit/99997d95bfbd7bd066cf9158e844efb44438eb9e))

## [1.1.0](https://github.com/mrnogood356/stashboard/compare/v1.0.2...v1.1.0) (2026-10-28)


### Features

* catalog search fallback, catalog studio links, lighter app, hide scenes you have ([b0b47ac](https://github.com/mrnogood356/stashboard/commit/b0b47ac220a54f159e121f7cb8196c9bcddd3617))
* **catalog:** hide scenes you already have ([7e143a9](https://github.com/mrnogood356/stashboard/commit/7e143a9d485bfdcdf07ce8376920bd9af96750cd))
* **releases:** search Prowlarr when Whisparr finds nothing ([e52b90b](https://github.com/mrnogood356/stashboard/commit/e52b90ba5a6a4db876f820ced4813e55a8a3f03b))
* **web:** say on Search when the catalog couldn't be searched ([aa4798f](https://github.com/mrnogood356/stashboard/commit/aa4798f2ac08e85bf830e1f274368156b8aebca1))
* **web:** studios on catalog scenes open the studio on the catalog ([260dae1](https://github.com/mrnogood356/stashboard/commit/260dae15a3f036f81abd56211b63ce37331bc958))


### Bug Fixes

* address review on catalog search, studio links and pauses ([25a7896](https://github.com/mrnogood356/stashboard/commit/25a7896a0af9536169b952bf46692e8bf36086bd))
* **api:** catalog limiter only waits when a server asks ([e031fc7](https://github.com/mrnogood356/stashboard/commit/e031fc7d898abc5110cdbaee60c93ff27f08d6f4))
* **api:** lighter catalog limiter, only what the servers ask ([ce970b5](https://github.com/mrnogood356/stashboard/commit/ce970b55de9831f729268f7f76a7eaa1bd5fec1f))
* **catalog:** keep searching when the catalog's search fails on its side ([a59c5f9](https://github.com/mrnogood356/stashboard/commit/a59c5f92afd97e1086d7faee97dc75d0cb6a7af2))
* **catalog:** keep StashDB and FansDB requests polite ([4f14709](https://github.com/mrnogood356/stashboard/commit/4f14709c4ca2987beb3263372e41149205b1d1c5))
* **downloads:** bring in every video of a finished download, and tidy emptied folders ([587637b](https://github.com/mrnogood356/stashboard/commit/587637b6a405f2f49b2ad6455d05a0c64f363999))
* **downloads:** bring in every video of a finished download, and tidy emptied folders ([6063446](https://github.com/mrnogood356/stashboard/commit/60634464042dd32595a2ec3b5d144ab878b394c4))
* **drop-ins:** quieter extras, fair sweep, per-catalog refusals ([b02d582](https://github.com/mrnogood356/stashboard/commit/b02d582f524b8ee5aeb2eb16fb17e198fd7dda6e))
* **web:** even Settings groups, three sections each ([145d4ee](https://github.com/mrnogood356/stashboard/commit/145d4eea177d022421779795732c52ea55f99a9f))


### Performance Improvements

* gzip responses and card-size studio logos ([eb41e7b](https://github.com/mrnogood356/stashboard/commit/eb41e7b820d3dcd3dae619329d5de7c496619964))

## [1.0.2](https://github.com/mrnogood356/stashboard/compare/v1.0.1...v1.0.2) (2026-10-23)


### Bug Fixes

* **downloads:** don't wait again for a scan another file is waiting on ([4a95f31](https://github.com/mrnogood356/stashboard/commit/4a95f31b292684ba7b50cefd8f65b5dfb0778f9e))
* **organizer:** never clean up the downloads destination; add folders to keep ([c4544e4](https://github.com/mrnogood356/stashboard/commit/c4544e4dee71114af33c16925ac1b1427007ee25))
* **organizer:** never clean up the downloads destination; add folders to keep ([0c9e7a9](https://github.com/mrnogood356/stashboard/commit/0c9e7a93b37cc3c25160418baf216236a2637b69))
* **stash:** stop queuing the same Stash job again while it waits ([e5402e1](https://github.com/mrnogood356/stashboard/commit/e5402e1965ec8ec71d948dea5bbb0bd884a08b9e))
* **stash:** stop queuing the same Stash job again while it waits ([f1a9ce0](https://github.com/mrnogood356/stashboard/commit/f1a9ce0f730a7217d62644e8d85ab5ffc68c6a6e))

## [1.0.1](https://github.com/mrnogood356/stashboard/compare/v1.0.0...v1.0.1) (2026-10-22)


### Bug Fixes

* **api:** drop bracketed groups from release titles in one pass ([99295b8](https://github.com/mrnogood356/stashboard/commit/99295b82c938d5e8dcbc48ef42977cd30fa7a9ad))
* **api:** drop bracketed groups from release titles in one pass ([4c2ba52](https://github.com/mrnogood356/stashboard/commit/4c2ba52bdc86bbb402fc8a34e462f7ad7277262d))
* **api:** trim path separators and quotes without backtracking regexes ([7ccf545](https://github.com/mrnogood356/stashboard/commit/7ccf545c88679955594361b30d7a0074ed0aca4d))
* **api:** trim path separators and quotes without backtracking regexes ([9e69bf9](https://github.com/mrnogood356/stashboard/commit/9e69bf95879dad7d22cad41ebc0dc44818dd1743))

## [1.0.0](https://github.com/mrnogood356/stashboard/compare/v0.2.0...v1.0.0) (2026-10-22)


### Features

* **api:** keep-me-signed-in sessions and Face ID sign-in ([5427cb8](https://github.com/mrnogood356/stashboard/commit/5427cb8c7f53c3ac21ef0016a3cd1abf177097d2))
* **downloads:** bring in SABnzbd jobs added by hand to Stashboard's category ([6754ea1](https://github.com/mrnogood356/stashboard/commit/6754ea1aed8960c73064c8722ff0a4f00540911d))
* **downloads:** bring in SABnzbd jobs added by hand to Stashboard's category ([fd85d04](https://github.com/mrnogood356/stashboard/commit/fd85d044e52a938226e028a6208351b83f9e03bd))
* new icon, and the two dependency updates Dependabot couldn't make ([e769e92](https://github.com/mrnogood356/stashboard/commit/e769e92a79580bc2e20b0ec8be958675614ec76c))
* redesigned sign-in with keep-me-signed-in and Face ID ([020902f](https://github.com/mrnogood356/stashboard/commit/020902fe821ce83a177f4049fc137218bc6791f5))
* Stashboard ([c54c967](https://github.com/mrnogood356/stashboard/commit/c54c96753f6e75876a76fdf70d0c607f423e323c))
* **web:** add See all links to search result sections ([2c3c36d](https://github.com/mrnogood356/stashboard/commit/2c3c36da54c1cf53ef40b12889c38f103a5fe270))
* **web:** new Stashboard icon ([e5541e9](https://github.com/mrnogood356/stashboard/commit/e5541e9854b5b8e6ab41e90d83206f0d3a61f593))
* **web:** redesign the sign-in and first-run pages ([5bef6cf](https://github.com/mrnogood356/stashboard/commit/5bef6cfcc4a95f8576715811c4399eb3e30610a8))
* **web:** replace the settings tab row with a grouped section picker ([bfc3c78](https://github.com/mrnogood356/stashboard/commit/bfc3c789a88007e122d08935689a6b4c14175317))
* **web:** Settings opens on grouped cards like Library tools ([8c5fd68](https://github.com/mrnogood356/stashboard/commit/8c5fd68526dcc889b62449465ce66cf4f5e9e40b))
* **web:** Settings opens on grouped cards like Library tools ([8383be7](https://github.com/mrnogood356/stashboard/commit/8383be74c7fefd7f7e7ead4af1b7128d7c236ae3))
* **web:** switch and label for downloads added in SABnzbd ([6cdc83e](https://github.com/mrnogood356/stashboard/commit/6cdc83e99825d0ae10251e17647620a8b4a931e7))


### Bug Fixes

* **downloads:** retry failed identification and page SABnzbd history for manual jobs ([dd2eb49](https://github.com/mrnogood356/stashboard/commit/dd2eb49f6c6e5081ed95895601df2a9463217403))
* **web:** theme native select option lists and use p-select for acquisition sort ([acbce8c](https://github.com/mrnogood356/stashboard/commit/acbce8c5af172c317caefb7487008c79a18b6315))
* **web:** themed dropdowns, settings section picker, search "See all" ([0df44ff](https://github.com/mrnogood356/stashboard/commit/0df44ff250338a0af5a19d72fb78f490b96b3837))
* **web:** use the app icon for the sidebar logo ([c3a15b5](https://github.com/mrnogood356/stashboard/commit/c3a15b50b31c2b8ca749f67c713527b7ba40a6bb))
* **web:** use the app icon for the sidebar logo ([b8b7630](https://github.com/mrnogood356/stashboard/commit/b8b76301608a567c6b808d60938e8c570e8542bc))

## Changelog
