All notable changes to **[MindStream](https://github.com/Abdulla-Aldosari/MindStream)** are documented here.<br>

## [1.1.0](https://github.com/Abdulla-Aldosari/MindStream/compare/v1.0.0..v1.1.0) - 2026-12-23

### 🚀 Features

- _(categoriesRegistry)_ Support default note types per category - ([1ed3653](https://github.com/Abdulla-Aldosari/MindStream/commit/1ed36531bdbaf46802e9c15ce594d75479855518))
- _(emoji)_ Add restore action for the default emoji palette - ([e7df906](https://github.com/Abdulla-Aldosari/MindStream/commit/e7df906f6bba3c3c05237baa64494e6088403880))
- _(emoji)_ Add global palette and webview emoji picker - ([38cabad](https://github.com/Abdulla-Aldosari/MindStream/commit/38cabad18608960ea393c3275e1c4d554bd14f9a))
- _(export)_ Choose notes to export and warn about hidden Markdown - ([4bb26e7](https://github.com/Abdulla-Aldosari/MindStream/commit/4bb26e7d4b8dc2969678aa13391581556dd76ee5))
- _(links)_ Add notes linked to a code line from the editor menu - ([5f2d9e6](https://github.com/Abdulla-Aldosari/MindStream/commit/5f2d9e647f6496dbcf3e481d21d126a957fcc59f))
- _(mcp)_ Let AI agents read and record project notes over MCP - ([b1a4533](https://github.com/Abdulla-Aldosari/MindStream/commit/b1a45334de93b9a968b38b7778e3d92201ddeb15))
- _(notes)_ Restore missing default note types from Manage Types - ([870f00a](https://github.com/Abdulla-Aldosari/MindStream/commit/870f00a9e899b5a083f4e63b247d7e266a435eb5))
- _(notes)_ Ask before closing a note with unsaved changes - ([e6d7e67](https://github.com/Abdulla-Aldosari/MindStream/commit/e6d7e676d7a7e1fb87d605d9313935a60f0c4fac))
- _(notes)_ Add a Canceled status for rejected ideas - ([44053a2](https://github.com/Abdulla-Aldosari/MindStream/commit/44053a20bbc37d7da5d8cf572b56ba3b6f19f792))
- _(notes)_ Make archived notes read-only - ([46cb655](https://github.com/Abdulla-Aldosari/MindStream/commit/46cb655c4a058bc8a5314ee59189611ef3d59ae9))
- _(notes)_ Add interactive task checklists - ([6a177cc](https://github.com/Abdulla-Aldosari/MindStream/commit/6a177ccce6ae65dba5475328628ef1f1c2d91e5f))
- _(priority)_ Add note priority with card styles and view menu - ([ef3c9a4](https://github.com/Abdulla-Aldosari/MindStream/commit/ef3c9a4826d96a40b0dec64b7a1457d1462cf789))
- _(sidebar)_ Open a note's description in the Markdown preview - ([63f213f](https://github.com/Abdulla-Aldosari/MindStream/commit/63f213ffc3be2b1cd2ffe7721652c14f12711555))
- _(sidebar)_ Edit a note's description in an editor tab - ([30b6334](https://github.com/Abdulla-Aldosari/MindStream/commit/30b63347cc43cd9e7e81312a2398dfa8c1029567))
- _(sidebar)_ Add note viewer options menu with copy actions - ([2122eaf](https://github.com/Abdulla-Aldosari/MindStream/commit/2122eaf41155439505ea80286d1ae36c527b2582))
- _(sidebar)_ Refactor and add card flash on modal close - ([8fa6c19](https://github.com/Abdulla-Aldosari/MindStream/commit/8fa6c193b4e4b354bf2c1fd72fe73494a6663525))
- _(sidebar)_ Add type filter to sidebar - ([057f977](https://github.com/Abdulla-Aldosari/MindStream/commit/057f9777d7476bf6ebb67e50d5928b489377efd4))
- _(sidebar)_ Add active state for type icon buttons - ([6a03a38](https://github.com/Abdulla-Aldosari/MindStream/commit/6a03a38fdbb4e685518d6449a482777927076667))
- _(sidebarProvider)_ Add emoji hint button to the note editor - ([0d6e8e8](https://github.com/Abdulla-Aldosari/MindStream/commit/0d6e8e8b618549fa6e291421fdace41ed79a7429))
- _(storage)_ Watch data file for external changes - ([4f8065a](https://github.com/Abdulla-Aldosari/MindStream/commit/4f8065a5908f37cd37b370fa1556c975a2225eaf))
- _(webview)_ Add a reusable data-tooltip system - ([457ee3b](https://github.com/Abdulla-Aldosari/MindStream/commit/457ee3bcefcc0e861d6399b1db874c4451386d61))
- _(workPause)_ Add Work Pause note with lock guard and sidebar UI - ([86e1433](https://github.com/Abdulla-Aldosari/MindStream/commit/86e1433acbdc6e2102be338e748b01f0e299a8a2))

### 🐛 Bug Fixes

- _(commands)_ Stop JSON import merge duplicating types and categories - ([254a7c8](https://github.com/Abdulla-Aldosari/MindStream/commit/254a7c8fa1ece8619e9ac3422110a2be5d0f3fd4))
- _(sidebar)_ Show the sidebar and ask before replacing an open note - ([27ecd23](https://github.com/Abdulla-Aldosari/MindStream/commit/27ecd23f555a8cf821f513a84c6c83ec914f307e))
- _(sidebar)_ Validate icon name before use - ([e231157](https://github.com/Abdulla-Aldosari/MindStream/commit/e2311576fe8640a3b5f681c038d4080b7297c934))
- _(storage)_ Refuse to overwrite an unreadable or invalid data file - ([44f4f34](https://github.com/Abdulla-Aldosari/MindStream/commit/44f4f34e198a186c9152f0e7f367575bc610fee4))
- _(ui)_ Improve sidebar menu UI and theme-specific fixes - ([920b820](https://github.com/Abdulla-Aldosari/MindStream/commit/920b820bf89e5d8498b75ea5f1777c2b17b1b601))
- _(webview)_ Fill status badges in light themes so they stay readable - ([2e08aef](https://github.com/Abdulla-Aldosari/MindStream/commit/2e08aef6302d914e331e707150c9b72fe8220e8d))

### ⚡ Performance

- _(ui)_ Optimize tooltip position updates - ([b011de4](https://github.com/Abdulla-Aldosari/MindStream/commit/b011de441d7fcaf3ccf3ffa2340b998c2a01068b))

## [1.0.0] - 2026-09-25

- Initial release
