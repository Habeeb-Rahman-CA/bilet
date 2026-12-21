<div align="center">
  <img src="./src-tauri/icons/bilet-icon.png" width="128" height="128" alt="bilet icon">
  <h1>bilet</h1>
  <p><strong>A clean, distraction-free, keyboard-first desktop notepad and code scratchpad.</strong></p>
</div>

---

## Overview

Bilet is a minimalist desktop editor designed for focused writing and coding. Out of the box, it ships with a quiet monochromatic workspace, instant startup, and zero bloat—while staying **open and deeply customizable** through `config.json`, external themes, custom fonts, Vim motions, and CLI integrations whenever you choose to enable them.

All notes and version history are transparently encrypted at rest (AES-256-GCM in local SQLite) on your machine—with no accounts, no telemetry, and no forced cloud sync.

---

## Key Highlights

### Focused Writing & Code Editing
- Pure monochromatic interface in both Light and Dark themes (default untouched unless you customize it).
- Bundled offline developer fonts: **Cascadia Code**, **Fira Code**, and **JetBrains Mono**.
- Optional **Vim Mode** (`Alt + Shift + V`) with Normal/Insert/Visual/Replace modes, configurable escape (`Esc`, `jk`, `jj`), custom Vim mappings, Bilet Ex commands (`:w`, `:q`, `:wq`, `:new`, `:bn`), and configurable **Relative Line Numbers** (`Alt + Shift + R`).
- Instant Find & Replace (`Ctrl + F`) with Match Case (`Alt + C`), Whole Word (`Alt + W`), Previous Match (`Shift + Enter`), and Replace All (`Ctrl + Enter`).
- Always-on-Top pin directly in the topbar (`Alt + Shift + P`).

### Multi-Tab Workspace & Archival
- Multi-tab management with quick jump (`Ctrl + 1–9`), forward/reverse cycling (`Ctrl + Space` / `Ctrl + Shift + Space`), middle-click to close, and unsaved indicators.
- **All Workspace Notes** (`Ctrl + O`) with live search, keyboard navigation (`↑/↓`, `j/k`, `Enter`), and archive-to-history (`Del` / `Ctrl + D`).
- **History / Trash** (`Ctrl + Shift + B`) with live filtering, one-click restore, and permanent delete.

### Version History & Milestones
- Automatic background snapshots recorded continuously as you write (configurable retention and interval, or disable in `config.json`).
- Named milestone checkpoints (`C` to create, `E` to rename), line-by-line diff (`D`), one-click restore (`R`), and snapshot delete (`Del`).

---

## Open Integrations & Customization

Bilet keeps its default experience minimal and never forces extra features on you—every integration below is **opt-in** and controlled by you.

### 1. Full JSON Customization (`config.json`)
Press **`Ctrl + Shift + ,`** (or **Settings → Edit config.json**) to open the built-in syntax-highlighted JSON editor, or edit `$APPDATA/config.json` directly in any external editor (Neovim, VS Code, etc.)—**external edits auto-reload live**.

- **Complete UI Styling (`theme.colors.dark` / `theme.colors.light`)**: Override 43 granular color tokens across the topbar, tab bar, editor, gutter, cursor, status bar, scrollbars, modals, drawers, inputs, buttons, and toasts. Leave any value `null` to keep Bilet's default theme.
- **Layout & Typography**: Customize `titlebarHeightPx`, `statusBarHeightPx`, `modalRadiusPx`, `editorPaddingX/Y`, `fontFamily`, `fontSize`, `lineHeight`, `tabSize`, `letterSpacingPx`, `ligatures`, and `fontFeatureSettings`.
- **UI Chrome Toggles**: Show or hide the `titlebar`, `tabBar`, `statusBar`, individual topbar buttons, individual status bar metrics, or splash screen.
- **Shortcuts & Vim**: Rebind or disable (`""` / `null`) any shortcut, and define custom `vim.customMappings` for `normal`, `insert`, and `visual` modes.

### 2. External Theme Integrations
- **Drop-in Theme Files (`$APPDATA/themes/*.json`)**: Place any `.json` theme file (Bilet format, Base16/Base24, or Pywal/Wallust format) in `$APPDATA/themes/` and set `"theme": { "externalTheme": "your-theme-name" }` in `config.json`.
- **Dynamic Wallpaper Theme Sync (`pywal` / `wallust` / `matugen`)**: Point `"theme": { "externalColorFile": "~/.cache/wal/colors.json" }` (or any compatible JSON palette file) to sync Bilet's colors with your Linux/Hyprland/desktop palette.
- **Custom CSS (`$APPDATA/user.css`)**: Enable `"theme": { "userCss": true }` to load your own stylesheet for full CSS-level customization.

### 3. Font Integrations
- **Custom Font Uploads**: Import `.ttf`, `.otf`, or `.woff2` fonts via the Font Picker (`Alt + F`).
- **System Monospace Fonts**: Reference any installed system font (e.g., Iosevka, Nerd Fonts, Berkeley Mono, Maple Mono) directly in `config.json` (`typography.fontFamily`).
- **Font Ligatures & OpenType Features**: Opt in via `typography.ligatures: true` and `typography.fontFeatureSettings`.

### 4. CLI, Stdin Piping & Local Files
- **Open Local Files**: Press **`Ctrl + Shift + O`** to open any local `.txt`, `.md`, or code file into a tab linked to disk (`Ctrl + S` saves back in place).
- **CLI Launch**:
  ```bash
  bilet path/to/file.md        # Open a local file directly in a tab
  bilet --new "quick thought"  # Open a new tab pre-filled with text
  cat app.log | bilet          # Pipe stdin directly into a new scratchpad tab
  ```
- **Optional Local Folder Mirror (Git / Syncthing / Obsidian)**: Set `"sync": { "folderPath": "~/notes-mirror", "extension": "md" }` in `config.json` to automatically mirror saved notes as plain `.md` or `.txt` files into a local folder for Git, Syncthing, or Nextcloud—100% offline.

### 5. Custom URI Protocol (`bilet://`)
Trigger Bilet directly from browsers, bookmarks, Hyprland keybinds, Rofi/Wofi, Raycast, or shell scripts:
```bash
bilet "bilet://new?title=Meeting&content=Action%20items"
bilet "bilet://open?file=~/notes/todo.md"
bilet "bilet://append?text=Follow+up+tomorrow"
```

### 6. Custom Shell / Pipe Commands & Lifecycle Hooks
Pipe your selection or entire note through **any CLI tool** (`jq`, `prettier`, `pandoc`, `sort`, `ollama`, Python/Bash scripts) via `commands` in `config.json`, trigger them from the **Command Palette (`Ctrl + K`)**, a custom shortcut, or a Vim Ex command:
```json
"commands": [
  { "name": "Format JSON", "cmd": "jq .", "input": "selection", "output": "replace", "shortcut": "Alt + Shift + J", "ex": "fmtjson" },
  { "name": "Sort Lines", "cmd": "sort", "input": "document", "output": "replace" }
],
"hooks": {
  "onSave": "git -C ~/notes-mirror add -A && git -C ~/notes-mirror commit -m \"update $BILET_NOTE_TITLE\"",
  "onCreate": null,
  "onArchive": null
}
```
Hook environment variables: `BILET_NOTE_ID`, `BILET_NOTE_TITLE`, `BILET_NOTE_FILE`, `BILET_SYNC_DIR`.

### 7. Drop-In Templates & VS Code-Compatible Snippets
- **Templates (`$APPDATA/templates/*.md` or `*.txt`)**: Drop template files using `{{date}}`, `{{time}}`, `{{datetime}}`, `{{title}}`, and `{{clipboard}}` placeholders, then insert or create notes from the Command Palette (`Ctrl + K`).
- **VS Code Snippets (`$APPDATA/snippets/*.json` or `*.code-snippets`)**: Drop standard VS Code snippet files and expand prefixes at cursor with **`Alt + E`** (supporting `$1`, `$0`, and `${1:default}` tabstops) or via `Ctrl + K`.

### 8. Opt-In Localhost HTTP API (Web Clippers & Launchers)
Disabled by default. Enable in `config.json` (`api.enabled: true`, `api.port: 27184`, optional `api.token`):
- `GET http://127.0.0.1:27184/health`
- `POST http://127.0.0.1:27184/notes` with `{"title": "...", "content": "..."}`
- `POST http://127.0.0.1:27184/append` with `{"content": "..."}`
- Send `Authorization: Bearer <token>` when `api.token` is configured.

### 9. Lightweight JS Plugin System (`$APPDATA/plugins/`)
Disabled by default (`plugins.enabled: false`). When enabled, drop folders containing `manifest.json` + `index.js` into `$APPDATA/plugins/`:
```js
// $APPDATA/plugins/hello/index.js
BiletAPI.registerCommand({
  id: 'insert-timestamp',
  label: 'Insert ISO Timestamp',
  run: () => {
    const note = BiletAPI.getActiveNote();
    if (note) BiletAPI.setActiveNote(note.content + '\n' + new Date().toISOString());
    BiletAPI.showToast('Timestamp inserted', 'success');
  }
});
```
Available `BiletAPI` methods: `registerCommand`, `registerExCommand`, `addStatusBarItem`, `showToast`, `getActiveNote`, `setActiveNote`, `createNote`, `on('save' | 'tab-change' | 'create')`, and `version`.

### 10. Portable Format Import & Export
- **Import Markdown / Obsidian Folder** (automatically parses YAML frontmatter `title:`)
- **Export / Import Portable JSON Bundle** (`bilet-portable-v1`)
- **Bulk Export `.txt`** & **Encrypted SQLite Backup (`.db`)**

---

## Keyboard Shortcuts

Every primary shortcut can be customized via **Help & Shortcuts** (`Ctrl + H`) or `config.json` (`Ctrl + Shift + ,`).

### Global & Navigation
| Shortcut | Action |
|:---|:---|
| `Ctrl + K` | Open Command Palette (commands, templates, snippets, plugins, import/export) |
| `Ctrl + O` | Open All Workspace Notes (live search + `↑/↓`, `Enter`, `Del`) |
| `Ctrl + Shift + O` | Open Local File from Disk |
| `Ctrl + F` | Toggle Find & Replace (`Alt+C` Case, `Alt+W` Whole Word, `Shift+Enter` Prev, `Ctrl+Enter` All) |
| `Ctrl + Shift + B` | Open History / Trash |
| `Ctrl + ,` | Open Settings Drawer |
| `Ctrl + Shift + ,` | Open `config.json` Editor |
| `Ctrl + H` | Open Help & Keyboard Shortcuts |
| `Ctrl + Shift + L` | Toggle Dark / Light Theme |
| `Alt + F` | Open Font Picker |
| `Alt + V` | Open Vim Configuration |
| `Alt + Shift + V` | Toggle Vim Mode |
| `Alt + Shift + P` | Toggle Always on Top (Pin Window) |
| `F11` | Maximize / Restore Window |
| `Esc` | Close Active Modal / Drawer / Overlay |

### Editor & Tabs
| Shortcut | Action |
|:---|:---|
| `Ctrl + N` | Create New Note Tab |
| `Ctrl + S` | Save Current Note (or `config.json` when editor modal is open) |
| `Ctrl + 1–9` | Jump to Open Tab 1–9 |
| `Ctrl + Space` / `Ctrl + Shift + Space` | Cycle Next / Previous Open Tab |
| `Ctrl + Shift + D` | Close Current Tab |
| `Ctrl + T` | Toggle Version History (`C` Checkpoint, `E` Rename, `D` Diff, `R` Restore, `Del` Delete) |
| `Alt + Z` | Toggle Word Wrap |
| `Alt + Shift + S` | Toggle Status Bar |
| `Alt + Shift + R` | Toggle Relative Line Numbers |
| `Ctrl + =` / `Ctrl + -` / `Ctrl + 0` | Increase / Decrease / Reset Font Size |
| `Alt + ↑ / ↓` | Move Current Line Up or Down |
| `Alt + Shift + ↑ / ↓` | Duplicate Current Line Up or Down |
| `Ctrl + B` / `I` / `U` | Format Selection Bold / Italic / Underline |

---

## Platform Support

- **Windows** (`.msi` / `.exe`)
- **Linux** — Native Fedora `.rpm`, Debian/Ubuntu `.deb`, and `.AppImage` (Wayland/Hyprland & X11 supported)
- **macOS** (Apple Silicon & Intel `.dmg`)

---

## Author

**Habrmnc** — [habrhmnc.dev](https://habrhmnc.dev)

## License

This project is private and proprietary.
