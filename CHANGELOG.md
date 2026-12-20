# Changelog

## [1.7.9](https://github.com/mrnogood356/stashboard/compare/v1.7.8...v1.7.9) (2026-12-20)


### Features

* check doubtful downloads side by side ([219dcd4](https://github.com/mrnogood356/stashboard/commit/219dcd4e67128faa2d7027b817af4109c64330eb))
* check doubtful downloads side by side before trusting them ([a3ea8a3](https://github.com/mrnogood356/stashboard/commit/a3ea8a32529adaf4bbf0e5acf063f2d04d715041))
* find missing wanted scenes through Prowlarr ([ce8de4f](https://github.com/mrnogood356/stashboard/commit/ce8de4f5f64d0ce8c5bcda474a9b146cbac720b6))
* find missing wanted scenes through Prowlarr, a few an hour ([3ce1dd0](https://github.com/mrnogood356/stashboard/commit/3ce1dd0dd62996f04ec3e130b719593ecfb101ee))
* **find-missing:** say when Grabbed shows only the newest of them ([61eb986](https://github.com/mrnogood356/stashboard/commit/61eb986b3a512373917e3bfe47f72f921291a758))
* **find-missing:** Show older pages through every grab under a filter ([a432e9f](https://github.com/mrnogood356/stashboard/commit/a432e9f48df42aa9cf9b1f4996562abd22143b11))
* **find-missing:** show what it's searching, what's left and what each grab really was ([37e9b4c](https://github.com/mrnogood356/stashboard/commit/37e9b4c54caaf2dc2fa41c1f6c6636b49a52974e))
* **find-missing:** size limits are plain file sizes in GB ([64fee28](https://github.com/mrnogood356/stashboard/commit/64fee28a0a4b84e40d44992cb34af2cac4ac9fd5))
* **find-missing:** smallest and largest release size ([445948b](https://github.com/mrnogood356/stashboard/commit/445948b653df8820d8f44163bf7de1e04eb06187))
* **find-missing:** smallest and largest release size, per hour of the scene ([e0ff2bc](https://github.com/mrnogood356/stashboard/commit/e0ff2bc74fc50c054b6e407e1170209603f98ee9))
* open a performer from a studio's list on their scenes for that studio ([eeca5dd](https://github.com/mrnogood356/stashboard/commit/eeca5dda08d2b8e714ce2a5987d139f2e94e9a89))
* pick how each Home row is sorted ([3813420](https://github.com/mrnogood356/stashboard/commit/3813420e8aa1a4c6b47d195ad1c5c36c63ab2306))
* studio performers open on that studio's scenes, and sort each Home row ([0e9e8f0](https://github.com/mrnogood356/stashboard/commit/0e9e8f00fe90b8e9163073e785f975904af06fc3))
* switch between your library and all scenes on performer and studio pages ([1e58f16](https://github.com/mrnogood356/stashboard/commit/1e58f16a68d17a8772e7b77582ca7087f68eeeb5))
* switch between your library and all scenes on performer and studio pages ([1c068e9](https://github.com/mrnogood356/stashboard/commit/1c068e9add368a8af274a2e11afe1f40f3c3c8ba))
* **tools:** Find missing in Tools, with its own activity view ([6f914e7](https://github.com/mrnogood356/stashboard/commit/6f914e745fef7423dd8680f0f03ce114bcf8f906))
* **tools:** move Find missing into Tools, beside Better copies ([11d8572](https://github.com/mrnogood356/stashboard/commit/11d85720cd8361c7669b0fff6c5a19cbe958eec7))
* **web:** answer wrong-scene grabs right on Find missing ([4c9855e](https://github.com/mrnogood356/stashboard/commit/4c9855e9bda233c551c180ab9e5c55a4bf193c6a))
* **web:** answer wrong-scene grabs right on Find missing ([f34aa28](https://github.com/mrnogood356/stashboard/commit/f34aa28bc2c4bcba1479bd784fa7dcfef131c72f))
* **web:** log when the app stops getting answers ([d2164f6](https://github.com/mrnogood356/stashboard/commit/d2164f696cd65a77a121a9b094bc5eac0a883013))
* **web:** To do page for everything waiting on you; badges clear right after a change ([ecf58bc](https://github.com/mrnogood356/stashboard/commit/ecf58bcac4f6fba3ca87d1c24a39f79130b987f1))
* **web:** To do page; badge clears right after a change ([6185823](https://github.com/mrnogood356/stashboard/commit/6185823ba11cdf21fd0c1ae8832389462df74f02))


### Bug Fixes

* a finished Dismiss takes away only the card version it sent ([2b58a3d](https://github.com/mrnogood356/stashboard/commit/2b58a3debc44407bcd45b123d85feeb8be8c28c9))
* a reload doesn't bring back cards answered while it was on its way ([51457ef](https://github.com/mrnogood356/stashboard/commit/51457eff7a6848d9fe1102c6aa6e85326143cd2b))
* a stale reload still shows a new card for a dismissed scene ([3169c94](https://github.com/mrnogood356/stashboard/commit/3169c9441666b7c8034b7676c38b28fe7dd66ca1))
* an older list can't replace a newer one on the review page ([db43b84](https://github.com/mrnogood356/stashboard/commit/db43b84fd7fc0372db09328f8f94c4fe742fb611))
* answer CodeRabbit on frames and dismissed matches ([1d08b03](https://github.com/mrnogood356/stashboard/commit/1d08b03413ed87eb8db6d6f5272b7ad77ac5b4d6))
* answer CodeRabbit's review of the take-turns change ([87a5724](https://github.com/mrnogood356/stashboard/commit/87a5724a876c37e0cb58ce12b661c0f2e5e0f48e))
* answer moved downloads, and delete just a duplicate's own file ([7d1d149](https://github.com/mrnogood356/stashboard/commit/7d1d1498f1ecce191ddbe545f378cacc1013c101))
* answered cards stay gone, and a new card keeps its pick ([f7e990d](https://github.com/mrnogood356/stashboard/commit/f7e990d133536b46af6b3f290f2d5018634abdb1))
* **api:** don't let the cleanup's Stash answer undo a newer one ([625fce5](https://github.com/mrnogood356/stashboard/commit/625fce585e9f80b7c150d516519b9b46df7867d6))
* **api:** don't take an empty Stash reply as "not in Stash" ([faa6ffd](https://github.com/mrnogood356/stashboard/commit/faa6ffda60a70d84b6e57378ea2c0bcc0e4b3f57))
* **api:** drop a request when its scene is deleted in Whisparr ([a779837](https://github.com/mrnogood356/stashboard/commit/a7798370be62fdf98a701957a3daf2b84ca411e0)), refs [#180](https://github.com/mrnogood356/stashboard/issues/180)
* **api:** follow every link between merged scenes and need Stash's answer for all ([1b9e117](https://github.com/mrnogood356/stashboard/commit/1b9e117ba3c1bb77296c45551a87100f4f496a21))
* **api:** follow merged scenes and keep request cleanup in one index write ([c016f99](https://github.com/mrnogood356/stashboard/commit/c016f99202f346afa2cece6b726083ee7b982521))
* **api:** go by Stash's answers from this lookup, not saved times ([67cb90c](https://github.com/mrnogood356/stashboard/commit/67cb90c084537fd2bc28c67955828f96005a4845))
* **api:** keep idle connections open for two minutes ([dd228a6](https://github.com/mrnogood356/stashboard/commit/dd228a63b4dc872372beb9d92250ddc0330948fb))
* **api:** keep idle connections open for two minutes ([0e83b71](https://github.com/mrnogood356/stashboard/commit/0e83b71640be110997089bc4a798aedcc7525c53))
* **api:** lock a Home row while saving it instead of comparing its timestamp ([9410359](https://github.com/mrnogood356/stashboard/commit/94103594c12e79e889e0aaab568ef71a53c5df81))
* **api:** only drop a Whisparr-deleted request once Stash confirms it isn't there ([aa4deca](https://github.com/mrnogood356/stashboard/commit/aa4deca4ebb32f10993f374cd087c6a48cf5f7ad))
* **api:** only drop a Whisparr-deleted request once Stash confirms it isn't there ([a66acd8](https://github.com/mrnogood356/stashboard/commit/a66acd8b2a229a526fc7979d4c802956591b0924))
* **api:** recheck Stash just before dropping a Whisparr-deleted request ([1734638](https://github.com/mrnogood356/stashboard/commit/1734638c0b70085d97cb9208384dd381c60aa945))
* **api:** two saves of the same Home row can't undo each other ([c2c0302](https://github.com/mrnogood356/stashboard/commit/c2c03026e655933435e2efe5e21383990bb5fffb))
* **app-lock:** keep a pending lock until the server has it ([6b2fa47](https://github.com/mrnogood356/stashboard/commit/6b2fa478040ba71f9b457605f97dd70e5d7a6a2b))
* **app-lock:** let the phone lock as it leaves, and log open connections ([166a4e0](https://github.com/mrnogood356/stashboard/commit/166a4e0111f2db7b32e721ab66d7d97f9e53aa6d))
* **app-lock:** let the phone lock as it leaves, and log open connections ([6d18346](https://github.com/mrnogood356/stashboard/commit/6d1834667885c3981097dedeb6ed064bf04af738))
* **app-lock:** lock when the phone app is opened again after being closed ([a0cf889](https://github.com/mrnogood356/stashboard/commit/a0cf88980713924f15c684981ec50dc1a54fe67f))
* **app-lock:** lock when the phone app is opened again after being closed ([c45b886](https://github.com/mrnogood356/stashboard/commit/c45b886c419043c9889030604f405da9f02ff0b1))
* **app-lock:** retry an unanswered unlock, and log when the app gets stuck ([6ba6450](https://github.com/mrnogood356/stashboard/commit/6ba6450d16a1ca2956354b315b3bcdae37a03a11))
* **app-lock:** try the PIN unlock again when the first try gets no answer ([7403e55](https://github.com/mrnogood356/stashboard/commit/7403e557cc86e08937484b5fe3ef140c1a0f08df))
* ask each link's own catalog, and only offer Follow on the main one ([ef248e9](https://github.com/mrnogood356/stashboard/commit/ef248e937a4ed58376db149683edd14de17d4a53))
* check the saved file is the same one by its oshash ([f4a5932](https://github.com/mrnogood356/stashboard/commit/f4a59322984229305ae7a62887e032eeced4cb26))
* close the last gaps in dismissed matches and saved-path frames ([cda7151](https://github.com/mrnogood356/stashboard/commit/cda71515e25161091bd0d2eed3245703dc32f135))
* CodeRabbit review on moved downloads and duplicate file deletes ([a784164](https://github.com/mrnogood356/stashboard/commit/a784164587c44bdfd3bdf79ea7eb791f7c48564e))
* Coming Soon leaves out scenes linked in Stash; Find missing rows keep their shape ([2c1882e](https://github.com/mrnogood356/stashboard/commit/2c1882e0ac5591522f405f6cb3cf9e5a1af7aa76))
* Coming Soon leaves out scenes linked in Stash; Find missing rows keep their shape ([6390c64](https://github.com/mrnogood356/stashboard/commit/6390c64820c9a4f1f9fde6024b2a21a526be818e))
* **deps:** patch css-what and minimatch security alerts ([c344195](https://github.com/mrnogood356/stashboard/commit/c344195d21027c303171803dd0152560efea4a68))
* **deps:** patch semver security alert ([d0f3a68](https://github.com/mrnogood356/stashboard/commit/d0f3a684a7ab1008559fbd8893d160d87dcf9601))
* **deps:** patch semver security alert ([bb30d9e](https://github.com/mrnogood356/stashboard/commit/bb30d9ecdf541d46e6a82ad5c3106d678d434c57))
* **deps:** patch tar, cross-spawn, minimatch, glob and terser ([e5d14ac](https://github.com/mrnogood356/stashboard/commit/e5d14ac19822a2b307c303bb65c737de82b0f521))
* **deps:** patch tar, cross-spawn, minimatch, glob and terser ([eb7a921](https://github.com/mrnogood356/stashboard/commit/eb7a9216ccc457cc02000b4c4f50df190b648773))
* **downloads:** answer a download Stash moved, and settle one it deleted ([a008e92](https://github.com/mrnogood356/stashboard/commit/a008e921dd5adb5ae87d3b57de149b52f4a7b7f1))
* **downloads:** Better copies waits for an answer being applied; clear finished rows again ([c4c972f](https://github.com/mrnogood356/stashboard/commit/c4c972ffd6f4a4fe22576eb87a19237cea265bce))
* **downloads:** check a download is the scene it was grabbed for ([c9a94f5](https://github.com/mrnogood356/stashboard/commit/c9a94f570753f6ddc082760cada1f8977f0b3e26))
* **downloads:** check a download is the scene it was grabbed for ([5d4b554](https://github.com/mrnogood356/stashboard/commit/5d4b554d8565693643edd268caa495813f406e6c))
* **downloads:** check only the downloaded file, not the scene's others ([0b77bf0](https://github.com/mrnogood356/stashboard/commit/0b77bf065f630f9b9ea2cfbb2edeaf20b4560ee9))
* **downloads:** Check these downloads fits a phone screen ([65c9321](https://github.com/mrnogood356/stashboard/commit/65c9321c50829a6908d389b5632c3ed993f77d69))
* **downloads:** Check these downloads fits a phone screen ([af0e2dd](https://github.com/mrnogood356/stashboard/commit/af0e2dd3c93e2dd73a2e27f4289226f36f8aadae))
* **downloads:** claim a review only on the row it was decided on ([536b7b6](https://github.com/mrnogood356/stashboard/commit/536b7b68a5363804b8cfc506ba4b0c0a57beda1d))
* **downloads:** close the gaps left in checking a download ([c2bdd26](https://github.com/mrnogood356/stashboard/commit/c2bdd2617ec65020b78a3b185b6e3c84f66bea4f))
* **downloads:** delete and show the download by its saved file id ([56dfa52](https://github.com/mrnogood356/stashboard/commit/56dfa52318650b6263b96fe64e7081b63c5a4f68))
* **downloads:** find a moved download only by its saved file id, once there is one ([610ea43](https://github.com/mrnogood356/stashboard/commit/610ea43e45071d393284d4a289ef4ae66824bbcd))
* **downloads:** finish a started delete by the Stash file it picked ([296d2bf](https://github.com/mrnogood356/stashboard/commit/296d2bf8c030a5768260f4f881e4891a753bfb17))
* **downloads:** follow the saved file first, and keep Better copies' record right ([a73485d](https://github.com/mrnogood356/stashboard/commit/a73485db5baf5272ba616d09fea1aa5873dc3350))
* **downloads:** hold a download when its fingerprints can't be looked up ([68e0eed](https://github.com/mrnogood356/stashboard/commit/68e0eedb7774efd0036c1e37288d2a36663cad41))
* **downloads:** hold a file the catalog knows as several scenes, and resume by file id ([b33fbf7](https://github.com/mrnogood356/stashboard/commit/b33fbf75bc8ce68fbcecd932bc64a6fb706a1cb5))
* **downloads:** hold any download whose check couldn't be finished ([569c889](https://github.com/mrnogood356/stashboard/commit/569c889b90ea5ba4cf5d6f40ac20ae27b4ad8c20))
* **downloads:** keep a review answer from being overtaken or changed halfway ([7530d1f](https://github.com/mrnogood356/stashboard/commit/7530d1fd7c836ee61c1a38c34cb27da2ef2f5dae))
* **downloads:** keep a saved file id when saving where a download is ([dcf6282](https://github.com/mrnogood356/stashboard/commit/dcf6282bc2305ddf3a9b26bced0deac1e8eed294))
* **downloads:** keep links right after answers that fail halfway ([229a6d8](https://github.com/mrnogood356/stashboard/commit/229a6d8d42af639ce000ad8dd5995d0c995d60c2))
* **downloads:** label the scene's picture so it isn't taken for a frame of the download ([3bb1e17](https://github.com/mrnogood356/stashboard/commit/3bb1e1738178cdbe75923897b17b9b2369637b83))
* **downloads:** leave the old copy's scene alone for a doubtful replacement ([cd697d7](https://github.com/mrnogood356/stashboard/commit/cd697d79bc9569f474ccaac91e230cbc7b88fdde))
* **downloads:** leave the old copy's scene alone for a doubtful replacement ([19e322a](https://github.com/mrnogood356/stashboard/commit/19e322a33a9a9d99dfe10e7858c36d5b1c7670c7))
* **downloads:** make checking a download safe to answer twice or at once ([5ff8151](https://github.com/mrnogood356/stashboard/commit/5ff8151cfa4523843265fdd313f2aedccf43c21d))
* **downloads:** one answer at a time per download, and only on its own scene ([e5effef](https://github.com/mrnogood356/stashboard/commit/e5effef19123e0463576eb06a78d57fde57dbe13))
* **downloads:** recheck a Right answer's claim between unlink and link ([bce6e75](https://github.com/mrnogood356/stashboard/commit/bce6e75c25454bc67daf781b33735fe2cfe940a0))
* **downloads:** recoverable answers and a truer review list ([d370a46](https://github.com/mrnogood356/stashboard/commit/d370a4689b057b0a0d0a7a3d5528fc147a324379))
* **downloads:** say when a held download keeps its link ([963ab12](https://github.com/mrnogood356/stashboard/commit/963ab12453066cc62bacc08b5be311e3f2c7d904))
* **downloads:** scene picture and release name on review cards; take hand-added downloads SABnzbd names by file ([f022e60](https://github.com/mrnogood356/stashboard/commit/f022e60196e4fe3ecd07cbd19a9d5942e0434957))
* **downloads:** show a frame of the download on its check card ([7f86dfa](https://github.com/mrnogood356/stashboard/commit/7f86dfac47c5e08ed9e662daf7a4ad8ab0deab2d))
* **downloads:** show the scene's picture and the release name when the file can't be told ([483fc81](https://github.com/mrnogood356/stashboard/commit/483fc811623d7de55f58515cff159f785ac5f04a))
* **downloads:** take a hand-added download when SABnzbd names its video ([4326804](https://github.com/mrnogood356/stashboard/commit/4326804d271d02d4e09f71ad02d43aec42aebb0a))
* **downloads:** tap the file name to show all of it, on any phone ([0b47990](https://github.com/mrnogood356/stashboard/commit/0b47990b207c18b5cb469985823704d91dfd7b56))
* **downloads:** tighter checks and safer recovery for grabbed downloads ([4c40262](https://github.com/mrnogood356/stashboard/commit/4c40262e4a34714cf41f6e1d528b46289f7c1d03))
* **downloads:** trust the saved Stash scene first and note kept-both at once ([bc775f6](https://github.com/mrnogood356/stashboard/commit/bc775f6d9b43ff2ae37c78cd6d3523ff696ae6e4))
* **downloads:** wrap review buttons at any width; tap to see the file name ([27d3405](https://github.com/mrnogood356/stashboard/commit/27d340554be42c22697709dee3203953e0545ffa))
* drop each Dismiss batch's cards as soon as it's done ([32cc285](https://github.com/mrnogood356/stashboard/commit/32cc2854f9d229b57260cd29eed1453ef0e20aca))
* **drop-ins:** don't offer Retry for a download cleared from Downloads ([ed1bfee](https://github.com/mrnogood356/stashboard/commit/ed1bfee87f5f2e21e26c4b70a9251465b183df33))
* **drop-ins:** don't say you cleared a download Finished downloads cleared itself ([7af58c0](https://github.com/mrnogood356/stashboard/commit/7af58c0bc51370fa8372ac67f0c536be8e491691))
* **drop-ins:** log an original that still can't be removed, once ([0d1e6c8](https://github.com/mrnogood356/stashboard/commit/0d1e6c896a02547170b092d19638eb65f0606863))
* **drop-ins:** only count an original gone when it's really gone ([7ec6fe3](https://github.com/mrnogood356/stashboard/commit/7ec6fe37ad6dcb396aa4a4ec64032524878655a2))
* **drop-ins:** say why a finished download's original stays, drop-ins off too ([d37c902](https://github.com/mrnogood356/stashboard/commit/d37c9024e315e2d5a1f75ce04e7083e8c5ff7218))
* **drop-ins:** say why a SABnzbd download Finished downloads couldn't bring in ([987522d](https://github.com/mrnogood356/stashboard/commit/987522d735002417b2d2951fc7070ae6f9e3de6d))
* **drop-ins:** tidy away originals and .html leftovers a move left behind ([2fd3c7a](https://github.com/mrnogood356/stashboard/commit/2fd3c7abe2f3797ef6116defd9cce3484cc4d65c))
* **drop-ins:** tidy away originals and .html leftovers a move left behind ([b003b34](https://github.com/mrnogood356/stashboard/commit/b003b34a0a2c48a1ae5eef163e139bd56e96d103))
* **duplicates:** count a zero fingerprint and require the match within accuracy ([358d710](https://github.com/mrnogood356/stashboard/commit/358d710bfc8c18efcb04be5e332b357099596a58))
* **duplicates:** delete a file only when it's a copy of the kept scene ([d071a73](https://github.com/mrnogood356/stashboard/commit/d071a73295264f79a2c1df539d9affd3074d3409))
* **duplicates:** delete a scene whose files are all copies of the kept one ([cf5cad7](https://github.com/mrnogood356/stashboard/commit/cf5cad78716034819098faad20325d4784566c87))
* **duplicates:** delete a scene whose files are all copies of the kept one ([e459c96](https://github.com/mrnogood356/stashboard/commit/e459c96846c479ede831a56c996f1139349f9bf2))
* **duplicates:** delete just the copy's file when its scene has others ([71ed377](https://github.com/mrnogood356/stashboard/commit/71ed3772621a2b9cbad9a9ceccc966be8e565855))
* **duplicates:** load the list again when a scene's files changed ([f9a45c6](https://github.com/mrnogood356/stashboard/commit/f9a45c67c4b2334e6ec06e962d453f4918110dc8))
* **duplicates:** never delete a file added to a scene after it was checked ([eb1b0e8](https://github.com/mrnogood356/stashboard/commit/eb1b0e893a66863037bdbd84e34d7848dc347070))
* **duplicates:** never delete a file that may not be the copy ([59c100b](https://github.com/mrnogood356/stashboard/commit/59c100b0b42fabf4aa9f5b504e8ad994fd6d5b51))
* **duplicates:** say what deleting from disk will and did delete ([d15fee4](https://github.com/mrnogood356/stashboard/commit/d15fee46853008d640333ff92c67f5abc17e4632))
* **find-missing:** count a grab it couldn't note towards the cap ([fcf228d](https://github.com/mrnogood356/stashboard/commit/fcf228d4e77d4d76bd11ab42427bcd2bdc6936b6))
* **find-missing:** count every good grab in space added; tighter pack check ([ae5f382](https://github.com/mrnogood356/stashboard/commit/ae5f382fd124f7230252e23c60f6e0d9a5fa708d))
* **find-missing:** don't let the read after a failed grab undo a later action ([c6b34a7](https://github.com/mrnogood356/stashboard/commit/c6b34a7220b69657b0cdb614b291249a622c4653))
* **find-missing:** drop answered wrong scenes from the wrong count and list ([e0ab7df](https://github.com/mrnogood356/stashboard/commit/e0ab7dfd87d6707d1b8802bda45696aaf269ba2e))
* **find-missing:** drop answered wrong scenes from the wrong count and list ([15db82c](https://github.com/mrnogood356/stashboard/commit/15db82cabcbe3a91c36865b951e21509927b928f))
* **find-missing:** fairer listing, safer grabs and the right counts ([1f24988](https://github.com/mrnogood356/stashboard/commit/1f249881b1afd6393a79bd3b0470cf6c12386355))
* **find-missing:** filter grabs after taking the newest copy of each ([a37aeb2](https://github.com/mrnogood356/stashboard/commit/a37aeb2cee87efda7a3c045c3e68bc676509dbe4))
* **find-missing:** Grab and Skip hold the same guard from their first read ([2f75f5a](https://github.com/mrnogood356/stashboard/commit/2f75f5a2359b2c5de3139690d6cbed96d85f41ed))
* **find-missing:** keep old wrong grabs listed; show only the latest status read ([69ca5a9](https://github.com/mrnogood356/stashboard/commit/69ca5a9eedda70eab301f3ce7894b31dedecd6e9))
* **find-missing:** keep rows a refresh drops while older ones are loading ([3394f20](https://github.com/mrnogood356/stashboard/commit/3394f20f16d098b1deab6e791ff4922643bb96ea))
* **find-missing:** keep rows already shown when a refresh moves the newest on ([ba7be4f](https://github.com/mrnogood356/stashboard/commit/ba7be4f1acb9a54228ee0a70c304baad6be8b458))
* **find-missing:** keep which downloads it grabbed on the download itself ([3c68a43](https://github.com/mrnogood356/stashboard/commit/3c68a43586e1256bc55fb640b855b213aad2557e))
* **find-missing:** number the read after a failed grab or skip too ([6c3a6b9](https://github.com/mrnogood356/stashboard/commit/6c3a6b9c6e81472c5108274a58354855a0b4256d))
* **find-missing:** only send through Finished downloads; Grab and Skip don't cross ([cdffc65](https://github.com/mrnogood356/stashboard/commit/cdffc6531a191c184de40e61e1467d80fe99e56b))
* **find-missing:** read wrong scenes and ones to check with their own limits ([9f9a854](https://github.com/mrnogood356/stashboard/commit/9f9a854db30128f10d36d0c470abd215d4423fae))
* **find-missing:** size limits apply to a running search and to waiting matches ([e713d11](https://github.com/mrnogood356/stashboard/commit/e713d11cb1175104db948c6c396529198bd47e75))
* **find-missing:** stop grabbing other scenes; show space added ([ac56cd0](https://github.com/mrnogood356/stashboard/commit/ac56cd0c976c8a2646b1a93d5ef5b7d1f86bbed3))
* **find-missing:** stop grabbing other scenes; show space added ([668810f](https://github.com/mrnogood356/stashboard/commit/668810fdc7125fe7d719359da1fb06ee37fe5fb1))
* four review fixes for row sorting and studio names ([fdd513f](https://github.com/mrnogood356/stashboard/commit/fdd513f74d5e44c909165d03856dd83a1a1c09b9))
* give no oshash to a file of 8 bytes or less, as Stash does ([d1f2239](https://github.com/mrnogood356/stashboard/commit/d1f22391a5b480a4d494b78647db08a171184ce5))
* **home:** a row that loads empty replaces last visit's scenes ([9ebc44b](https://github.com/mrnogood356/stashboard/commit/9ebc44b51fdde2f9f3705c5a1d0b8d6ccb0191c0))
* **home:** a row that loads empty replaces last visit's scenes ([0109c46](https://github.com/mrnogood356/stashboard/commit/0109c463a205714c9bc7e9af633260dec17087b1))
* **home:** Coming Soon leaves out scenes you already have ([07d5296](https://github.com/mrnogood356/stashboard/commit/07d529635c72a1be073b67ba338c66bd25cf2356))
* **home:** Coming Soon leaves out scenes you already have ([8334865](https://github.com/mrnogood356/stashboard/commit/8334865492e7fabe1e69cec10baf2523748e5f39))
* **home:** leave out linked scenes before Coming Soon's limit ([d983598](https://github.com/mrnogood356/stashboard/commit/d9835983021330c20c4c0a9414c19e26b9aa62ee))
* keep a card that changed before you said no to it ([b96e86a](https://github.com/mrnogood356/stashboard/commit/b96e86a7b329d87ccfaaf9712d52388584457c4a))
* **library:** count only matched scenes as not organized ([e824c50](https://github.com/mrnogood356/stashboard/commit/e824c50e9ba72695e5cd6ca2d7474ee2d5e795f4))
* **organizer:** don't offer a match again after you mark it wrong ([2841b81](https://github.com/mrnogood356/stashboard/commit/2841b81547443e845ae92d56eb45947175d7b04e))
* **organizer:** leave out dismissed matches before any is picked ([2ce1bf8](https://github.com/mrnogood356/stashboard/commit/2ce1bf8f939f99198993ec6016f12a296ebc4204))
* rebuild a Home row when its look changes, and keep a library pick if storage stops reading ([74a08b0](https://github.com/mrnogood356/stashboard/commit/74a08b0aaae93c95350dae6807eff557adcea094))
* remember only the matches the card showed when you say no ([72d8ede](https://github.com/mrnogood356/stashboard/commit/72d8edec29c36db6c2301d7fd51b3dd666888c4b))
* saying no to a match and listing one take turns per scene ([ee9dffc](https://github.com/mrnogood356/stashboard/commit/ee9dffca83046b626438fe831c3a17563dbbb910))
* send a big Dismiss 100 cards at a time ([afe4ae9](https://github.com/mrnogood356/stashboard/commit/afe4ae9b97d397c7bee664b4cbcd86a7162771d2))
* **stash:** a path lookup listing a scene without an id is no answer ([b8d1610](https://github.com/mrnogood356/stashboard/commit/b8d1610640576deded2bc7a7f3a15bf23449bdff))
* **stash:** follow Stash's Identify settings; Not organized counts matched scenes ([2b3c747](https://github.com/mrnogood356/stashboard/commit/2b3c74756d1b873a16b92ebfc8be32970eee3616))
* **stash:** follow the Identify settings saved in Stash ([7e403ab](https://github.com/mrnogood356/stashboard/commit/7e403ab3898ecf058a5640363ac11cb147dda8b5))
* tie your answer to the card the page showed ([69fd2ab](https://github.com/mrnogood356/stashboard/commit/69fd2ab647b22d806bb0e5868d1a909da90c1664))
* **todo:** label the scene's picture on wrong-scene cards ([9adf4ef](https://github.com/mrnogood356/stashboard/commit/9adf4ef96f29460230151c9569d08d9b5ec1a6b3))
* **web:** bring a match back when its save is still going after a long wait ([236d05b](https://github.com/mrnogood356/stashboard/commit/236d05ba938dc562e47b3db933dde4dbeee6f862))
* **web:** cancel a row's reload when Home closes or a newer one starts ([4239485](https://github.com/mrnogood356/stashboard/commit/423948574f0834b9b0459b5d6233ad0116b66968))
* **web:** count answers to older Find missing rows straight away ([d8ce8b9](https://github.com/mrnogood356/stashboard/commit/d8ce8b923cab06c0431a5dc9a54d7d0699ce81d2))
* **web:** don't let an older row list undo a row saved in the editor ([9076c14](https://github.com/mrnogood356/stashboard/commit/9076c14b67d2176305cad90b1e41cb835184192f))
* **web:** don't show another save's error message on To do ([facc872](https://github.com/mrnogood356/stashboard/commit/facc87222eb3e735f8739e70592e34db3103c8bc))
* **web:** follow match saves past leaving To do; keep stuck downloads up while more load ([2da3df4](https://github.com/mrnogood356/stashboard/commit/2da3df40eaed507c076995bdedd676fde2d0e42d))
* **web:** forget a row's saved scenes when its sort changes ([aced129](https://github.com/mrnogood356/stashboard/commit/aced129c19d62a080a76b50b070545becd799bac))
* **web:** keep every page within the phone screen on iPhone ([7b81c67](https://github.com/mrnogood356/stashboard/commit/7b81c676652aa61fd7d5ccd310516f2123029b8a))
* **web:** keep Find missing answers through late reads; own their busy state ([2ac925b](https://github.com/mrnogood356/stashboard/commit/2ac925baeb29b73f5f873bcfab8e61e8c99a2168))
* **web:** keep Find missing within the phone screen ([ac8947e](https://github.com/mrnogood356/stashboard/commit/ac8947efdd6cb168918a9fa78108b0bc9dd1b3dd))
* **web:** keep pages within the phone screen on iPhone ([878a040](https://github.com/mrnogood356/stashboard/commit/878a040c4de9e999d367409ad5d3dfaeb883ae02))
* **web:** keep the focus ring whole on narrow segmented rows ([3660875](https://github.com/mrnogood356/stashboard/commit/3660875c6ebc14efd270a3f017489aa0a9a6e76c))
* **web:** name a picked studio the performer facets miss ([e3b55db](https://github.com/mrnogood356/stashboard/commit/e3b55db390dd91b006f60641e9e45c4b91e82961))
* **web:** name an address studio picked after the facets failed ([1158aa7](https://github.com/mrnogood356/stashboard/commit/1158aa7b53825200ff6750b2efc6da60083139d7))
* **web:** only fall back to this visit's library/catalog pick when storage fails ([5292c8a](https://github.com/mrnogood356/stashboard/commit/5292c8a35f0965f0c4274e4545d92451a1319f5a))
* **web:** send match saves from the app-wide watch so leaving To do can't cut them short ([2169fdb](https://github.com/mrnogood356/stashboard/commit/2169fdbdf1040d76f1761bbe060e5267c3e1348c))
* **web:** show a failed sort reload, retry a failed studio name ([8508f3a](https://github.com/mrnogood356/stashboard/commit/8508f3a436c790fa4e719ebdca35a3ee787ca62d))
* **web:** tab and filter rows only scroll sideways ([8418429](https://github.com/mrnogood356/stashboard/commit/8418429597de319e63fab98e19069b2b19600c2b))
* **web:** tab and filter rows only scroll sideways ([227d5e3](https://github.com/mrnogood356/stashboard/commit/227d5e3e741026d2f86fca21c772b215e8e878a9))
* **web:** To do follows match saves, refills stuck downloads, says what it couldn't read ([e21568e](https://github.com/mrnogood356/stashboard/commit/e21568e847e124f3a0f88be38dba98406bf7c843))
* **web:** To do waits for slow run checks, trusts the proposals over run status, looks past stale stuck rows ([6b04058](https://github.com/mrnogood356/stashboard/commit/6b0405888383d55795e0b116f38ea3d2e9804bbb))
* **web:** wrap long Keep it as labels and line up the wrong-scene pictures ([d6ff9c2](https://github.com/mrnogood356/stashboard/commit/d6ff9c273ba030dfba8dae0a90b3536a6e72454c))
* **web:** wrap long Keep it as labels and line up the wrong-scene pictures ([e7b44c8](https://github.com/mrnogood356/stashboard/commit/e7b44c8e9988ea4a2ec31a715fa8805c71333db6))
* wrong matches stay gone; download checks show a frame of the file ([768de3b](https://github.com/mrnogood356/stashboard/commit/768de3bcac86ce5b340c5fe17ac34ab5d530b1e3))


### Performance Improvements

* take a download's frame once when asked for it twice ([efc1a19](https://github.com/mrnogood356/stashboard/commit/efc1a19e01d26ba696443eb914e03e63f5f91e12))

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
