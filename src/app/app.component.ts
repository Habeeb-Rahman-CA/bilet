import {
  Component,
  HostListener,
  ViewChild,
  ElementRef,
  AfterViewChecked,
  OnInit,
  OnDestroy,
  ViewEncapsulation,
} from "@angular/core";
import { CommonModule } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { TauriService } from "./services/tauri.service";
import { ConfigService } from "./services/config.service";
import { IntegrationsService, PaletteCommand } from "./services/integrations.service";
import { Pad, PadVersion, AuthStatus, AppShortcut, BinItem, VimConfig } from "./models/app.models";
import { BiletConfig, ThemeColorOverrides, UserShellCommand } from "./models/config.models";
import { StudioModalComponent } from "./components/studio-modal.component";
import { StudioDialogComponent } from "./components/studio-dialog.component";
import { StudioToggleRowComponent } from "./components/studio-toggle-row.component";
import { StudioSearchInputComponent } from "./components/studio-search-input.component";
import {
  computeLineDiff,
  extractFirstLineTitle,
  formatSqliteDate,
  formatTimeAgo,
  getFileBasename,
  scrollElementIntoView,
  stripHtmlToPlainText,
} from "./utils/editor.utils";
import { vim, Vim, getCM } from "@replit/codemirror-vim";
import { json } from "@codemirror/lang-json";

import { EditorState, Compartment, EditorSelection } from "@codemirror/state";
import {
  EditorView,
  lineNumbers as cmLineNumbers,
  highlightActiveLineGutter,
  highlightSpecialChars,
  drawSelection,
  dropCursor,
  rectangularSelection,
  crosshairCursor,
  highlightActiveLine,
  keymap,
  placeholder as cmPlaceholder,
} from "@codemirror/view";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  copyLineUp,
  copyLineDown,
  moveLineUp,
  moveLineDown,
} from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { oneDark } from "@codemirror/theme-one-dark";

@Component({
  selector: "app-root",
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    StudioModalComponent,
    StudioDialogComponent,
    StudioToggleRowComponent,
    StudioSearchInputComponent,
  ],
  encapsulation: ViewEncapsulation.None,
  templateUrl: "./app.component.html",
  styleUrl: "./app.component.css",
})
export class AppComponent implements AfterViewChecked, OnInit, OnDestroy {
  constructor(
    private tauri: TauriService,
    private configService: ConfigService,
    public integrations: IntegrationsService
  ) { }
  autoStartEnabled = false;
  showHelp = false;
  activeHelpTab: 'guide' | 'shortcuts' = 'guide';
  showBin = false;
  showSettings = false;
  skipSplashScreen = localStorage.getItem('skipSplashScreen') === 'true';
  showSplash = localStorage.getItem('skipSplashScreen') !== 'true';
  splashFading = false;
  binItems: {
    id: number;
    type: "pad";
    content: string;
    timestamp: string;
  }[] = [];
  selectedBinItemId: { id: number; type: "pad" } | null = null;
  isConfirmingBinDeleteId: { id: number; type: "pad" } | null = null;
  isConfirmingRestoreId: { id: number; type: "pad" } | null = null;
  isConfirmingClearAll = false;
  @ViewChild("searchInput") searchInput?: ElementRef;
  @ViewChild("cmEditorContainer") cmEditorContainer?: ElementRef<HTMLDivElement>;
  @ViewChild("drawerSearchInput") drawerSearchInput?: StudioSearchInputComponent;
  @ViewChild("binSearchInput") binSearchInput?: StudioSearchInputComponent;
  @ViewChild("configEditorContainer") configEditorContainer?: ElementRef<HTMLDivElement>;
  @ViewChild("paletteSearchInput") paletteSearchInput?: StudioSearchInputComponent;
  private searchNeedsFocus = false;
  private ctrlPKeydownListener?: (e: KeyboardEvent) => void;
  private unlistenConfigChanged?: () => void;
  private unlistenBiletUri?: () => void;
  private configEditorView?: EditorView;
  private appliedCustomVimMaps: { ctx: string; lhs: string }[] = [];

  // Command Palette
  showCommandPalette = false;
  paletteSearchTerm = '';
  focusedPaletteIndex = 0;

  // Unified JSON Configuration
  appConfig: BiletConfig = this.configService.cloneDefaults();
  showConfigEditor = false;
  configEditorError: string | null = null;
  configFilePath = '';
  isConfirmingResetConfig = false;

  // In-app Toast Notification
  toastMessage: string | null = null;
  toastType: 'info' | 'success' | 'error' = 'info';
  private toastTimer: any = null;

  // Modal Search Filters
  drawerSearchTerm = '';
  binSearchTerm = '';
  private cmEditorView?: EditorView;
  private cmThemeCompartment = new Compartment();
  private cmWrapCompartment = new Compartment();
  private cmFontCompartment = new Compartment();
  private cmVimCompartment = new Compartment();
  private cmLineNumbersCompartment = new Compartment();
  private cmTabSizeCompartment = new Compartment();
  private cmActiveLineCompartment = new Compartment();
  private cmPlaceholderCompartment = new Compartment();
  private isUpdatingEditorFromApp = false;
  private vimExRegistered = false;

  // Vim Mode State & Configuration
  vimConfig: VimConfig = this.loadVimConfig();
  vimModeLabel: 'NORMAL' | 'INSERT' | 'VISUAL' | 'V-LINE' | 'V-BLOCK' | 'REPLACE' = 'NORMAL';
  showVimConfig = false;
  activeVimConfigTab: 'settings' | 'reference' = 'settings';
  isConfirmingPadCloseId: number | null = null;
  isConfirmingClearVersions = false;
  appDataDirPath = '';


  // Notepad state
  pads: Pad[] = [];
  activeTabId: number | null = null;
  activePad: Pad | null = null;
  padContent = "";
  padText = ""; // plain-text mirror, always in sync with padEditor.innerText
  lineNumbers: number[] = [1];
  get exactLineHeight(): number {
    const fs = this.fontSize || 13;
    const lh = this.lineHeight || 1.7;
    return Math.round(fs * lh);
  }
  selectedPadText = ""; // currently selected text in the pad editor
  private autoSaveTimer: any = null;

  // Version History (Time Travel Notebook)
  showVersionHistory = false;
  padVersions: PadVersion[] = [];
  selectedVersionId: number | null = null;
  previewingVersion: PadVersion | null = null;
  showVersionDiff = false;
  versionDiffLines: { type: 'same' | 'added' | 'removed'; text: string }[] = [];
  editingLabelId: number | null = null;
  editingLabelText = '';
  private versionSaveTimer: any = null;
  private lastVersionContent = '';

  // Find & Replace
  showFindReplace = false;
  searchTerm = '';
  replaceTerm = '';
  matchCase = false;
  matchWholeWord = false;
  findMatches: { start: number; end: number }[] = [];
  currentFindIndex = 0;
  @ViewChild('findInputRef') findInputRef?: ElementRef<HTMLInputElement>;

  // Bookmarking/Marking lines
  padLineMarks: { [padId: number]: Set<number> } = {};

  isLineMarked(num: number): boolean {
    if (!this.activeTabId) return false;
    const marks = this.padLineMarks[this.activeTabId];
    return marks ? marks.has(num) : false;
  }

  toggleLineMark(num: number) {
    if (!this.activeTabId) return;
    if (!this.padLineMarks[this.activeTabId]) {
      this.padLineMarks[this.activeTabId] = new Set<number>();
    }
    const marks = this.padLineMarks[this.activeTabId];
    if (marks.has(num)) {
      marks.delete(num);
    } else {
      marks.add(num);
    }
  }

  // Vault Status
  authStatus: AuthStatus = "Unlocked";
  errorMessage = "";
  isDarkMode = false;
  appVersion = "1.5.0";
  isSticky = localStorage.getItem('isSticky') === 'true';

  async toggleStickyMode() {
    this.isSticky = !this.isSticky;
    localStorage.setItem('isSticky', String(this.isSticky));
    this.appConfig.window.alwaysOnTop = this.isSticky;
    this.persistConfigSilently();
    try {
      await this.tauri.setAlwaysOnTop(this.isSticky);
    } catch (e) {
      console.error("Failed to toggle sticky mode:", e);
    }
  }

  private async saveSession() {
    // Deprecated
  }

  private async loadSession() {
    // Session is now part of loadPads -> auto-select active pad
    if (this.pads.length === 0) {
      await this.createPad();
    } else {
      const activePad = this.pads.find(p => p.is_active);
      if (activePad) {
        this.openTab(activePad.id, true);
      } else {
        const firstOpen = this.pads.find(p => p.is_open);
        if (firstOpen) {
          this.openTab(firstOpen.id);
        } else {
          // Migration/Cleanup: if nothing open but pads exist, open first
          this.openTab(this.pads[0].id);
        }
      }
    }
  }
  availableFonts: { name: string; family: string; isCustom?: boolean }[] = [
    { name: "Cascadia Code", family: "'Cascadia Code', monospace" },
    { name: "Fira Code", family: "'Fira Code', monospace" },
    { name: "JetBrains Mono", family: "'JetBrains Mono', monospace" },
  ];
  selectedFont = localStorage.getItem('selectedFont') || "Cascadia Code";
  showFontSettings = false;
  focusedFontIndex = 0;
  spellCheckEnabled = localStorage.getItem('spellcheck') === 'true';
  fontSize = Number(localStorage.getItem('fontSize')) || 13;
  lineHeight = Number(localStorage.getItem('lineHeight')) || 1.7;
  wordWrap = localStorage.getItem('wordWrap') !== 'false'; // Default to true
  autoSaveDelay = Number(localStorage.getItem('autoSaveDelay')) || 500;
  versionRetention = Number(localStorage.getItem('versionRetention')) || 50;
  versionAutoSaveInterval = Number(localStorage.getItem('versionAutoSaveInterval')) || 1000;

  // New Appearance & Editor settings
  accentColor = localStorage.getItem('accentColor') || '#ffffffff';
  showStatusBar = localStorage.getItem('showStatusBar') !== 'false';
  minimizeToTray = localStorage.getItem('minimizeToTray') !== 'false';
  animationSpeed = (localStorage.getItem('animationSpeed') as 'none' | 'reduced' | 'normal') || 'normal';
  openCustomSelect: 'animationSpeed' | 'versionRetention' | null = null;

  toggleCustomSelect(name: 'animationSpeed' | 'versionRetention', event?: MouseEvent) {
    if (event) event.stopPropagation();
    this.openCustomSelect = this.openCustomSelect === name ? null : name;
  }

  selectAnimationSpeed(val: 'none' | 'reduced' | 'normal') {
    this.updateAnimationSpeed(val);
    this.openCustomSelect = null;
  }

  selectVersionRetention(val: number) {
    this.updateVersionRetention(val);
    this.openCustomSelect = null;
  }

  getAnimationSpeedLabel(): string {
    if (this.animationSpeed === 'none') return 'None';
    if (this.animationSpeed === 'reduced') return 'Reduced';
    return 'Normal';
  }

  getVersionRetentionLabel(): string {
    return `${this.versionRetention} vers.`;
  }
  activeLineIndex = 0;
  private currentCaretLine = 0;


  // Customizable Keyboard Shortcuts
  shortcuts: AppShortcut[] = [
    { id: 'app.workspace_notes', label: 'All Workspace Notes', category: 'Global Navigation', defaultKeyStr: 'Ctrl + O', currentKeyStr: 'Ctrl + O' },
    { id: 'app.command_palette', label: 'Command Palette', category: 'Global Navigation', defaultKeyStr: 'Ctrl + K', currentKeyStr: 'Ctrl + K' },
    { id: 'app.search', label: 'Global Search', category: 'Global Navigation', defaultKeyStr: 'Ctrl + F', currentKeyStr: 'Ctrl + F' },
    { id: 'app.history', label: 'History / Bin', category: 'Global Navigation', defaultKeyStr: 'Ctrl + Shift + B', currentKeyStr: 'Ctrl + Shift + B' },
    { id: 'app.settings', label: 'Settings Drawer', category: 'Global Navigation', defaultKeyStr: 'Ctrl + ,', currentKeyStr: 'Ctrl + ,' },
    { id: 'app.open_config', label: 'Edit config.json', category: 'Global Navigation', defaultKeyStr: 'Ctrl + Shift + ,', currentKeyStr: 'Ctrl + Shift + ,' },
    { id: 'app.help', label: 'Keyboard Shortcuts', category: 'Global Navigation', defaultKeyStr: 'Ctrl + H', currentKeyStr: 'Ctrl + H' },
    { id: 'app.toggle_sticky', label: 'Toggle Always on Top', category: 'Global Navigation', defaultKeyStr: 'Alt + Shift + P', currentKeyStr: 'Alt + Shift + P' },
    { id: 'app.toggle_theme', label: 'Toggle Dark / Light Theme', category: 'Global Navigation', defaultKeyStr: 'Ctrl + Shift + L', currentKeyStr: 'Ctrl + Shift + L' },
    { id: 'app.font_picker', label: 'Typography & Font Picker', category: 'Global Navigation', defaultKeyStr: 'Alt + F', currentKeyStr: 'Alt + F' },
    { id: 'app.vim_config', label: 'Vim Configuration', category: 'Global Navigation', defaultKeyStr: 'Alt + V', currentKeyStr: 'Alt + V' },
    { id: 'app.maximize', label: 'Maximize / Restore Window', category: 'Global Navigation', defaultKeyStr: 'F11', currentKeyStr: 'F11' },

    { id: 'notepad.new_tab', label: 'New Tab', category: 'Notepad', defaultKeyStr: 'Ctrl + N', currentKeyStr: 'Ctrl + N' },
    { id: 'notepad.open_file', label: 'Open Local File', category: 'Notepad', defaultKeyStr: 'Ctrl + Shift + O', currentKeyStr: 'Ctrl + Shift + O' },
    { id: 'notepad.save', label: 'Save Tab', category: 'Notepad', defaultKeyStr: 'Ctrl + S', currentKeyStr: 'Ctrl + S' },
    { id: 'notepad.cycle_tabs', label: 'Cycle Tabs', category: 'Notepad', defaultKeyStr: 'Ctrl + Space', currentKeyStr: 'Ctrl + Space' },
    { id: 'notepad.delete_tab', label: 'Delete Tab', category: 'Notepad', defaultKeyStr: 'Ctrl + Shift + D', currentKeyStr: 'Ctrl + Shift + D' },
    { id: 'notepad.time_travel', label: 'Version History', category: 'Notepad', defaultKeyStr: 'Ctrl + T', currentKeyStr: 'Ctrl + T' },
    { id: 'notepad.bold', label: 'Bold', category: 'Notepad', defaultKeyStr: 'Ctrl + B', currentKeyStr: 'Ctrl + B' },
    { id: 'notepad.italic', label: 'Italic', category: 'Notepad', defaultKeyStr: 'Ctrl + I', currentKeyStr: 'Ctrl + I' },
    { id: 'notepad.underline', label: 'Underline', category: 'Notepad', defaultKeyStr: 'Ctrl + U', currentKeyStr: 'Ctrl + U' },
    { id: 'notepad.dup_line', label: 'Duplicate Line', category: 'Notepad', defaultKeyStr: 'Alt + Shift + Up', currentKeyStr: 'Alt + Shift + Up' },
    { id: 'notepad.move_line', label: 'Move Line', category: 'Notepad', defaultKeyStr: 'Alt + Up', currentKeyStr: 'Alt + Up' },
    { id: 'app.toggle_vim', label: 'Toggle Vim Mode', category: 'Notepad', defaultKeyStr: 'Alt + Shift + V', currentKeyStr: 'Alt + Shift + V' },
    { id: 'editor.word_wrap', label: 'Toggle Word Wrap', category: 'Editor', defaultKeyStr: 'Alt + Z', currentKeyStr: 'Alt + Z' },
    { id: 'editor.status_bar', label: 'Toggle Status Bar', category: 'Editor', defaultKeyStr: 'Alt + Shift + S', currentKeyStr: 'Alt + Shift + S' },
    { id: 'editor.relative_lines', label: 'Toggle Relative Line Numbers', category: 'Editor', defaultKeyStr: 'Alt + Shift + R', currentKeyStr: 'Alt + Shift + R' },
    { id: 'editor.expand_snippet', label: 'Expand Snippet at Cursor', category: 'Editor', defaultKeyStr: 'Alt + E', currentKeyStr: 'Alt + E' },
    { id: 'editor.zoom_in', label: 'Increase Font Size', category: 'Editor', defaultKeyStr: 'Ctrl + =', currentKeyStr: 'Ctrl + =' },
    { id: 'editor.zoom_out', label: 'Decrease Font Size', category: 'Editor', defaultKeyStr: 'Ctrl + -', currentKeyStr: 'Ctrl + -' },
    { id: 'editor.zoom_reset', label: 'Reset Font Size', category: 'Editor', defaultKeyStr: 'Ctrl + 0', currentKeyStr: 'Ctrl + 0' }
  ];
  editingShortcutId: string | null = null;
  capturedKeyString: string = '';
  shortcutSearchTerm = '';
  isConfirmingResetShortcuts = false;
  shortcutConflictMessage: string | null = null;

  async ngOnInit() {
    this.dismissSplashScreen();

    // Intercept Ctrl+P / Cmd+P in capture phase so browser default Print never steals it
    this.ctrlPKeydownListener = (e: KeyboardEvent) => {
      const isP = e.key.toLowerCase() === 'p' || e.code === 'KeyP';
      if ((e.ctrlKey || e.metaKey) && isP && !e.altKey) {
        e.preventDefault();
      }
    };
    window.addEventListener('keydown', this.ctrlPKeydownListener, { capture: true });

    await this.loadCustomFonts();
    this.loadShortcuts();
    try {
      this.autoStartEnabled = await this.tauri.isAutostartEnabled();
    } catch (err) {
      console.warn("Autostart plugin not available:", err);
    }

    try {
      this.authStatus = await this.tauri.checkAuthStatus();
      await this.loadPads();
      this.loadSession();

      // Open file or piped stdin passed via CLI on startup (e.g. `bilet notes.md` or `cat log | bilet`)
      try {
        const payload = await this.tauri.takeStartupPayload();
        if (payload) {
          const newId = await this.tauri.addPad(payload.title || 'Untitled', payload.content || '');
          if (payload.file_path) {
            await this.tauri.updatePadFilePath(newId, payload.file_path);
          }
          await this.loadPads();
          await this.openTab(newId);
        }
      } catch (cliErr) {
        console.warn('Startup payload note:', cliErr);
      }

      this.triggerPadEditorFocus();

      const win = this.tauri.getWindow();

      const isMax = await win.isMaximized();
      if (isMax) document.body.classList.add("maximized");

      await win.onResized(async () => {
        const currentlyMax = await win.isMaximized();
        if (currentlyMax) {
          document.body.classList.add("maximized");
        } else {
          document.body.classList.remove("maximized");
        }
      });

      win.onFocusChanged(({ payload }: { payload: boolean }) => {
        if (payload && this.authStatus === "Unlocked") {
          this.triggerPadEditorFocus();
        }
      });
    } catch (err) {
      console.error(err);
    }
    this.loadFont();
    this.loadDarkMode();
    this.applyEditorSettings();

    // Load unified config.json (migrating from localStorage on first run) and watch for external edits
    try {
      const { config } = await this.configService.load();
      await this.applyFullConfig(config, false);
      this.configFilePath = await this.tauri.getConfigPath();
      this.unlistenConfigChanged = await this.tauri.onConfigChanged(async (rawContent) => {
        const res = this.configService.parseAndValidate(rawContent);
        if (res.valid && res.config) {
          await this.applyFullConfig(res.config, false);
          if (this.showConfigEditor && this.configEditorView) {
            const current = this.configEditorView.state.doc.toString();
            if (current !== rawContent) {
              this.configEditorView.dispatch({
                changes: { from: 0, to: current.length, insert: rawContent },
              });
            }
            this.configEditorError = null;
          }
          this.showToast('config.json reloaded', 'info');
        } else {
          this.showToast('External config.json has invalid JSON', 'error', 3500);
        }
      });

      this.unlistenBiletUri = await this.tauri.onBiletUri(async (payload) => {
        await this.handleUriOrApiPayload(payload);
      });
    } catch (e) {
      console.warn('Config initialization note:', e);
    }

    if (this.isSticky) {
      this.tauri.setAlwaysOnTop(true).catch(e => console.error("Initial sticky failed:", e));
    }
    this.tauri.setMinimizeToTray(this.minimizeToTray).catch(e => console.error("Initial tray setting failed:", e));
  }

  ngOnDestroy() {
    if (this.ctrlPKeydownListener) {
      window.removeEventListener('keydown', this.ctrlPKeydownListener, { capture: true });
    }
    if (this.autoSaveTimer) {
      clearTimeout(this.autoSaveTimer);
      this.autoSaveTimer = null;
      this.savePadNow();
    }
    if (this.versionSaveTimer) {
      clearTimeout(this.versionSaveTimer);
      this.versionSaveTimer = null;
    }
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    if (this.unlistenConfigChanged) {
      this.unlistenConfigChanged();
      this.unlistenConfigChanged = undefined;
    }
    if (this.unlistenBiletUri) {
      this.unlistenBiletUri();
      this.unlistenBiletUri = undefined;
    }
    if (this.configEditorView) {
      this.configEditorView.destroy();
      this.configEditorView = undefined;
    }
    if (this.cmEditorView) {
      this.cmEditorView.destroy();
      this.cmEditorView = undefined;
    }
    this.saveSession();
  }

  showToast(message: string, type: 'info' | 'success' | 'error' = 'info', durationMs = 2600) {
    this.toastMessage = message;
    this.toastType = type;
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastMessage = null;
      this.toastTimer = null;
    }, durationMs);
  }

  @HostListener("window:beforeunload")
  onBeforeUnload() {
    if (this.autoSaveTimer) {
      this.savePadNow();
    }
  }

  toggleSettings() {
    this.showSettings = !this.showSettings;
    if (this.showSettings) {
      this.showVersionHistory = false;
      this.isConfirmingClearVersions = false;
      this.loadAppDataPath();
    } else {
      this.triggerPadEditorFocus();
    }
  }

  async resetSettings() {
    // 1. Reset Appearance
    this.isDarkMode = false;
    localStorage.setItem("darkMode", "false");
    document.documentElement.classList.remove("dark-mode");

    this.selectedFont = "Cascadia Code";
    localStorage.setItem("selectedFont", "Cascadia Code");
    this.setFont("Cascadia Code");

    this.fontSize = 13;
    localStorage.removeItem('fontSize');

    // 2. Reset Editor
    this.wordWrap = true;
    this.showStatusBar = true;
    localStorage.removeItem('wordWrap');
    localStorage.removeItem('showStatusBar');

    this.vimConfig = {
      enabled: false,
      relativeLineNumbers: false,
      escapeKey: 'esc',
      startInInsertMode: false,
    };
    localStorage.removeItem('bilet_vim_config');
    this.applyVimKeyMappings();
    this.reconfigureVim();
    this.reconfigureLineNumbers();

    // 3. Reset Window
    this.isSticky = false;
    localStorage.setItem('isSticky', 'false');
    await this.tauri.setAlwaysOnTop(false);

    this.applyEditorSettings();
    const defaults = this.configService.cloneDefaults();
    await this.applyFullConfig(defaults, true);
    this.showToast('Settings reset to defaults', 'info');
  }

  toggleFontSettings() {
    this.showFontSettings = !this.showFontSettings;
    if (this.showFontSettings) {
      this.focusedFontIndex = this.availableFonts.findIndex(
        (f) => f.name === this.selectedFont,
      );
      if (this.focusedFontIndex === -1) this.focusedFontIndex = 0;
    }
  }

  loadFont() {
    const saved = localStorage.getItem("selectedFont");
    if (saved && (this.availableFonts.some(f => f.name === saved) || saved.startsWith('Custom-'))) {
      this.setFont(saved);
    } else {
      this.setFont("Cascadia Code");
    }
  }

  getCurrentFontFamily(): string {
    const font = this.availableFonts.find((f) => f.name === this.selectedFont);
    return font ? font.family : `'${this.selectedFont}', monospace`;
  }

  getFontTheme(family: string) {
    return EditorView.theme({
      "&": {
        fontFamily: `${family} !important`
      },
      ".cm-scroller": {
        fontFamily: `${family} !important`
      },
      ".cm-content": {
        fontFamily: `${family} !important`
      },
      ".cm-line": {
        fontFamily: `${family} !important`
      },
      ".cm-gutters": {
        fontFamily: `${family} !important`
      },
      ".cm-gutterElement": {
        fontFamily: `${family} !important`
      }
    });
  }

  setFont(fontName: string) {
    this.selectedFont = fontName;
    localStorage.setItem("selectedFont", fontName);
    const font = this.availableFonts.find((f) => f.name === fontName);
    const family = font ? font.family : `'${fontName}', monospace`;
    document.documentElement.style.setProperty("--main-font", family);
    document.body.style.setProperty("--main-font", family);
    if (this.cmEditorContainer?.nativeElement) {
      this.cmEditorContainer.nativeElement.style.setProperty("--main-font", family);
      this.cmEditorContainer.nativeElement.style.fontFamily = family;
    }
    if (this.cmEditorView) {
      this.cmEditorView.dispatch({
        effects: this.cmFontCompartment.reconfigure(this.getFontTheme(family))
      });
      this.cmEditorView.requestMeasure();
    }
    if (this.appConfig.typography.fontFamily !== fontName) {
      this.appConfig.typography.fontFamily = fontName;
      this.persistConfigSilently();
    }
  }

  loadDarkMode() {
    const saved = localStorage.getItem("darkMode");
    if (saved === "true" || (saved === null && window.matchMedia("(prefers-color-scheme: dark)").matches)) {
      this.isDarkMode = true;
      document.documentElement.classList.add("dark-mode");
    }
  }

  toggleDarkMode() {
    this.isDarkMode = !this.isDarkMode;
    localStorage.setItem("darkMode", this.isDarkMode.toString());
    if (this.isDarkMode) {
      document.documentElement.classList.add("dark-mode");
    } else {
      document.documentElement.classList.remove("dark-mode");
    }
    this.updateCodeMirrorTheme();
    this.appConfig.theme.mode = this.isDarkMode ? 'dark' : 'light';
    this.applyThemeColorOverrides();
    this.persistConfigSilently();
  }

  ngAfterViewChecked() {
    if (this.searchNeedsFocus && this.searchInput) {
      this.searchInput.nativeElement.focus();
      this.searchNeedsFocus = false;
    }
  }

  applyEditorSettings() {
    const fs = this.fontSize || 13;
    const lh = this.lineHeight || 1.7;
    const lhExact = Math.round(fs * lh);
    
    document.documentElement.style.setProperty("--editor-font-size", fs + "px");
    document.documentElement.style.setProperty("--editor-line-height", String(lh));
    document.documentElement.style.setProperty("--editor-line-height-exact", lhExact + "px");
    document.documentElement.style.setProperty("--editor-word-wrap", this.wordWrap ? "pre-wrap" : "pre");
    document.documentElement.style.setProperty("--accent-color", this.accentColor);
    
    let transitionTime = '0.3s';
    if (this.animationSpeed === 'none') transitionTime = '0s';
    if (this.animationSpeed === 'reduced') transitionTime = '0.1s';
    document.documentElement.style.setProperty("--transition-speed", transitionTime);
    setTimeout(() => this.updateLineNumbers(), 0);
  }

  updateFontSize(size: any) {
    this.fontSize = Number(size);
    localStorage.setItem('fontSize', String(this.fontSize));
    this.applyEditorSettings();
    this.appConfig.typography.fontSize = this.fontSize;
    this.persistConfigSilently();
  }

  updateLineHeight(height: any) {
    this.lineHeight = Number(height);
    localStorage.setItem('lineHeight', String(this.lineHeight));
    this.applyEditorSettings();
    this.appConfig.typography.lineHeight = this.lineHeight;
    this.persistConfigSilently();
  }

  toggleWordWrap() {
    this.wordWrap = !this.wordWrap;
    localStorage.setItem('wordWrap', String(this.wordWrap));
    this.applyEditorSettings();
    this.updateCodeMirrorWordWrap();
    this.appConfig.editor.wordWrap = this.wordWrap;
    this.persistConfigSilently();
  }

  updateAutoSaveDelay(ms: any) {
    this.autoSaveDelay = Number(ms);
    localStorage.setItem('autoSaveDelay', String(this.autoSaveDelay));
  }

  updateVersionRetention(count: any) {
    this.versionRetention = Number(count);
    localStorage.setItem('versionRetention', String(this.versionRetention));
  }

  updateVersionAutoSaveInterval(ms: any) {
    this.versionAutoSaveInterval = Number(ms);
    localStorage.setItem('versionAutoSaveInterval', String(this.versionAutoSaveInterval));
  }

  updateAccentColor(color: string) {
    this.accentColor = color;
    localStorage.setItem('accentColor', color);
    this.applyEditorSettings();
  }

  toggleStatusBar() {
    this.showStatusBar = !this.showStatusBar;
    localStorage.setItem('showStatusBar', String(this.showStatusBar));
    this.appConfig.ui.showStatusBar = this.showStatusBar;
    this.persistConfigSilently();
  }

  toggleSkipSplash() {
    this.skipSplashScreen = !this.skipSplashScreen;
    localStorage.setItem('skipSplashScreen', String(this.skipSplashScreen));
    this.appConfig.ui.skipSplashScreen = this.skipSplashScreen;
    this.persistConfigSilently();
  }

  dismissSplashScreen() {
    if (this.skipSplashScreen || !this.showSplash) {
      this.showSplash = false;
      this.splashFading = false;
      return;
    }

    setTimeout(() => {
      this.splashFading = true;
      setTimeout(() => {
        this.showSplash = false;
      }, 500);
    }, 700);
  }

  dismissSplashScreenImmediately() {
    this.splashFading = true;
    setTimeout(() => {
      this.showSplash = false;
    }, 150);
  }

  updateAnimationSpeed(speed: any) {
    this.animationSpeed = speed;
    localStorage.setItem('animationSpeed', speed);
    this.applyEditorSettings();
  }

  toggleMinimizeToTray() {
    this.minimizeToTray = !this.minimizeToTray;
    localStorage.setItem('minimizeToTray', String(this.minimizeToTray));
    this.tauri.setMinimizeToTray(this.minimizeToTray).catch(console.error);
    this.appConfig.window.minimizeToTray = this.minimizeToTray;
    this.persistConfigSilently();
  }

  async checkForUpdates() {
    try {
      this.showToast('Checking for updates...', 'info', 2000);
      await this.tauri.checkForUpdates();
      this.showToast('You are on the latest version', 'success');
    } catch (e) {
      console.error("Update check failed:", e);
      this.showToast('Unable to check for updates', 'error');
    }
  }



  // --- Data Management Methods ---
  async loadAppDataPath() {
    try {
      this.appDataDirPath = await this.tauri.getAppDataDir();
    } catch (e) {
      console.error("Failed to load app data path:", e);
    }
  }

  async clearAllVersionHistory() {
    if (!this.isConfirmingClearVersions) {
      this.isConfirmingClearVersions = true;
      return;
    }
    
    try {
      await this.tauri.clearAllVersionHistory();
      this.isConfirmingClearVersions = false;
      this.showToast('All version history cleared', 'success');
      if (this.showVersionHistory && this.activeTabId) {
        this.loadVersions(this.activeTabId);
      }
    } catch (e) {
      console.error("Failed to clear version history:", e);
      this.showToast('Failed to clear version history', 'error');
    }
  }

  async startBulkExport() {
    try {
      const selected = await this.tauri.openDialog({
        directory: true,
        multiple: false,
        title: 'Select Destination for Export'
      });
      
      if (selected && typeof selected === 'string') {
        const res = await this.tauri.exportAllPads(selected);
        this.showToast(res || 'Notes exported', 'success');
      }
    } catch (e) {
      console.error("Bulk export failed:", e);
      this.showToast('Bulk export failed', 'error');
    }
  }

  async openAppDataDir() {
    if (this.appDataDirPath) {
      try {
        await this.tauri.openPath(this.appDataDirPath);
      } catch (e) {
        console.error("Failed to open app data dir:", e);
      }
    }
  }


  triggerPadEditorFocus() {
    setTimeout(() => {
      if (this.cmEditorView) {
        this.cmEditorView.focus();
      }
    }, 0);
  }

  clearHighlights() {
    this.findMatches = [];
  }

  getCleanPlainText(content: string): string {
    return stripHtmlToPlainText(content);
  }

  initCodeMirrorEditor() {
    if (!this.cmEditorContainer || !this.cmEditorContainer.nativeElement) return;
    const parentEl = this.cmEditorContainer.nativeElement;

    if (this.cmEditorView) {
      this.cmEditorView.destroy();
      this.cmEditorView = undefined;
    }

    const initialText = this.getCleanPlainText(this.padContent);
    this.padText = initialText;

    const baseTheme = EditorView.theme({
      "&": {
        height: "100%",
        fontSize: "var(--editor-font-size, 13px)",
        fontFamily: "var(--main-font, monospace)",
        backgroundColor: "var(--bg-color, #0d0d0d)",
        color: "var(--text-color, #f0f0f0)"
      },
      "&.cm-focused": {
        outline: "none"
      },
      ".cm-scroller": {
        fontFamily: "inherit",
        lineHeight: "var(--editor-line-height-exact, 24px)"
      },
      ".cm-content": {
        fontFamily: "inherit",
        padding: "16px 24px 60px 24px",
        caretColor: "var(--text-color, #f0f0f0)"
      },
      ".cm-line": {
        fontFamily: "inherit"
      },
      ".cm-gutters": {
        backgroundColor: "#000000 !important",
        color: "#ffffff !important",
        borderRight: "1px solid var(--border-color, #1e1e1e) !important",
        minWidth: "44px !important",
        flexShrink: "0 !important"
      },
      ".cm-lineNumbers": {
        minWidth: "44px !important"
      },
      ".cm-gutterElement": {
        color: "#ffffff !important",
        opacity: "0.85",
        fontFamily: "inherit",
        minWidth: "38px !important",
        textAlign: "right !important",
        padding: "0 10px 0 6px !important",
        boxSizing: "border-box !important",
        fontVariantNumeric: "tabular-nums !important"
      },
      ".cm-activeLineGutter": {
        backgroundColor: "transparent !important",
        color: "#ffffff !important",
        opacity: "1 !important",
        fontWeight: "700"
      },
      ".cm-activeLine": {
        backgroundColor: "transparent !important"
      },
      "&.cm-focused .cm-selectionBackground, .cm-selectionBackground": {
        backgroundColor: "var(--selection-bg, rgba(255, 255, 255, 0.22)) !important"
      },
      ".cm-selectionMatch": {
        backgroundColor: "var(--selection-match-bg, rgba(255, 255, 255, 0.12)) !important"
      },
      ".cm-content ::selection, .cm-line ::selection": {
        backgroundColor: "var(--selection-bg, rgba(255, 255, 255, 0.22)) !important",
        color: "var(--selection-color, #ffffff) !important"
      }
    });

    const updateListener = EditorView.updateListener.of((update) => {
      if (update.docChanged && !this.isUpdatingEditorFromApp) {
        const newText = update.state.doc.toString();
        this.padText = newText;
        this.padContent = newText;

        const pad = this.pads.find(p => p.id === this.activeTabId);
        if (pad) pad.isDirty = true;
        if (this.activePad) this.activePad.isDirty = true;

        this.onPadContentChange();
        this.scheduleVersionSave();

        if (this.showFindReplace && this.searchTerm) {
          this.updateFindMatches();
        }
      }

      if (update.selectionSet) {
        const ranges = update.state.selection.ranges;
        if (ranges && ranges.length > 0) {
          const main = ranges[0];
          this.selectedPadText = update.state.sliceDoc(main.from, main.to);
          const line = update.state.doc.lineAt(main.head);
          this.activeLineIndex = line.number - 1;
        }
      }
    });

    const startState = EditorState.create({
      doc: initialText,
      extensions: [
        this.cmVimCompartment.of(this.vimConfig.enabled ? vim() : []),
        this.cmLineNumbersCompartment.of(this.getLineNumbersExtension()),
        this.cmTabSizeCompartment.of(EditorState.tabSize.of(this.appConfig.typography.tabSize)),
        this.cmActiveLineCompartment.of(
          this.appConfig.editor.highlightActiveLine
            ? [highlightActiveLine(), highlightActiveLineGutter()]
            : [highlightActiveLineGutter()]
        ),
        highlightSpecialChars(),
        history(),
        drawSelection(),
        dropCursor(),
        rectangularSelection(),
        crosshairCursor(),
        markdown(),
        this.cmPlaceholderCompartment.of(cmPlaceholder(this.appConfig.editor.placeholder)),
        keymap.of([
          ...defaultKeymap,
          ...historyKeymap,
          indentWithTab,
          { key: "Alt-ArrowUp", run: moveLineUp },
          { key: "Alt-ArrowDown", run: moveLineDown },
          { key: "Shift-Alt-ArrowUp", run: copyLineUp },
          { key: "Shift-Alt-ArrowDown", run: copyLineDown },
          { key: "Mod-b", run: () => this.isVimNormalMode() ? false : this.toggleMarkdownWrap("**") },
          { key: "Mod-i", run: () => this.isVimNormalMode() ? false : this.toggleMarkdownWrap("*") },
          { key: "Mod-u", run: () => this.isVimNormalMode() ? false : this.toggleMarkdownWrap("<u>", "</u>") },
        ]),
        this.cmThemeCompartment.of(this.isDarkMode ? oneDark : []),
        this.cmWrapCompartment.of(this.wordWrap ? EditorView.lineWrapping : []),
        this.cmFontCompartment.of(this.getFontTheme(this.getCurrentFontFamily())),
        baseTheme,
        updateListener
      ]
    });

    this.cmEditorView = new EditorView({
      state: startState,
      parent: parentEl
    });

    this.registerVimExCommands();
    this.applyVimKeyMappings();
    this.attachVimModeListener(true);

    this.updateLineNumbers();
  }

  // ===== Vim Mode & Configuration Methods =====

  private loadVimConfig(): VimConfig {
    const defaults: VimConfig = {
      enabled: false,
      relativeLineNumbers: false,
      escapeKey: 'esc',
      startInInsertMode: false,
    };
    try {
      const saved = localStorage.getItem('bilet_vim_config');
      if (!saved) return defaults;
      const parsed = JSON.parse(saved);
      return {
        enabled: parsed.enabled === true,
        relativeLineNumbers: parsed.relativeLineNumbers === true,
        escapeKey: ['esc', 'jk', 'jj'].includes(parsed.escapeKey) ? parsed.escapeKey : 'esc',
        startInInsertMode: parsed.startInInsertMode === true,
      };
    } catch {
      return defaults;
    }
  }

  private saveVimConfig() {
    localStorage.setItem('bilet_vim_config', JSON.stringify(this.vimConfig));
  }

  isVimNormalMode(): boolean {
    return this.vimConfig.enabled && this.vimModeLabel === 'NORMAL';
  }

  private getLineNumbersExtension() {
    if (!this.appConfig.editor.lineNumbers) {
      return [];
    }
    if (!this.vimConfig.relativeLineNumbers) {
      return cmLineNumbers();
    }
    return cmLineNumbers({
      formatNumber: (lineNo, state) => {
        const activeLine = state.doc.lineAt(state.selection.main.head).number;
        const diff = Math.abs(lineNo - activeLine);
        return diff === 0 ? String(lineNo) : String(diff);
      },
    });
  }

  private registerVimExCommands() {
    if (this.vimExRegistered) return;
    this.vimExRegistered = true;

    Vim.defineEx('write', 'w', () => {
      if (this.activeTabId) {
        this.downloadPadToLocal(this.activeTabId, false);
      }
    });

    Vim.defineEx('quit', 'q', () => {
      if (this.activeTabId) {
        this.closeTab(this.activeTabId);
      }
    });

    Vim.defineEx('wq', 'wq', () => {
      if (this.activeTabId) {
        this.downloadPadToLocal(this.activeTabId, true);
      }
    });

    Vim.defineEx('new', 'new', () => {
      this.createPad();
    });

    Vim.defineEx('tabnew', 'tabn', () => {
      this.createPad();
    });

    Vim.defineEx('bnext', 'bn', () => {
      this.cycleTab();
    });
  }

  private applyVimKeyMappings() {
    try {
      Vim.unmap('jk', 'insert');
    } catch { /* ignore if not mapped */ }
    try {
      Vim.unmap('jj', 'insert');
    } catch { /* ignore if not mapped */ }

    for (const prev of this.appliedCustomVimMaps) {
      try {
        Vim.unmap(prev.lhs, prev.ctx);
      } catch { /* ignore */ }
    }
    this.appliedCustomVimMaps = [];

    if (this.vimConfig.escapeKey === 'jk' || this.vimConfig.escapeKey === 'jj') {
      Vim.map(this.vimConfig.escapeKey, '<Esc>', 'insert');
    }

    const custom = this.appConfig.vim.customMappings;
    for (const ctx of ['normal', 'insert', 'visual'] as const) {
      const mapObj = custom[ctx] || {};
      for (const [lhs, rhs] of Object.entries(mapObj)) {
        if (lhs && rhs) {
          try {
            Vim.map(lhs, rhs, ctx);
            this.appliedCustomVimMaps.push({ ctx, lhs });
          } catch { /* ignore invalid mapping */ }
        }
      }
    }
  }

  private attachVimModeListener(applyInitialMode = false) {
    if (!this.cmEditorView || !this.vimConfig.enabled) {
      this.vimModeLabel = 'NORMAL';
      return;
    }

    const cm = getCM(this.cmEditorView);
    if (!cm) return;

    this.vimModeLabel = 'NORMAL';
    cm.on('vim-mode-change', (e: { mode?: string; subMode?: string }) => {
      const mode = (e?.mode || 'normal').toLowerCase();
      const sub = (e?.subMode || '').toLowerCase();
      if (mode === 'insert') {
        this.vimModeLabel = 'INSERT';
      } else if (mode === 'replace') {
        this.vimModeLabel = 'REPLACE';
      } else if (mode === 'visual') {
        if (sub === 'linewise') this.vimModeLabel = 'V-LINE';
        else if (sub === 'blockwise') this.vimModeLabel = 'V-BLOCK';
        else this.vimModeLabel = 'VISUAL';
      } else {
        this.vimModeLabel = 'NORMAL';
      }
    });

    if (applyInitialMode && this.vimConfig.startInInsertMode) {
      try {
        Vim.handleKey(cm, 'i', 'user');
      } catch { /* ignore */ }
    }
  }

  reconfigureVim() {
    if (!this.cmEditorView) return;
    this.cmEditorView.dispatch({
      effects: this.cmVimCompartment.reconfigure(
        this.vimConfig.enabled ? vim() : []
      ),
    });
    this.attachVimModeListener(false);
    this.cmEditorView.requestMeasure();
  }

  reconfigureLineNumbers() {
    if (!this.cmEditorView) return;
    this.cmEditorView.dispatch({
      effects: this.cmLineNumbersCompartment.reconfigure(this.getLineNumbersExtension()),
    });
    this.cmEditorView.requestMeasure();
  }

  toggleVimMode() {
    this.vimConfig.enabled = !this.vimConfig.enabled;
    this.saveVimConfig();
    this.appConfig.vim.enabled = this.vimConfig.enabled;
    this.applyVimKeyMappings();
    this.reconfigureVim();
    this.persistConfigSilently();
  }

  toggleRelativeLineNumbers() {
    this.vimConfig.relativeLineNumbers = !this.vimConfig.relativeLineNumbers;
    this.saveVimConfig();
    this.appConfig.editor.relativeLineNumbers = this.vimConfig.relativeLineNumbers;
    this.reconfigureLineNumbers();
    this.persistConfigSilently();
  }

  setVimEscapeKey(key: 'esc' | 'jk' | 'jj') {
    this.vimConfig.escapeKey = key;
    this.saveVimConfig();
    this.appConfig.vim.escapeKey = key;
    this.applyVimKeyMappings();
    this.persistConfigSilently();
  }

  toggleVimStartInInsertMode() {
    this.vimConfig.startInInsertMode = !this.vimConfig.startInInsertMode;
    this.saveVimConfig();
    this.appConfig.vim.startInInsertMode = this.vimConfig.startInInsertMode;
    this.persistConfigSilently();
  }

  openVimConfig() {
    this.showSettings = false;
    this.activeVimConfigTab = 'settings';
    this.showVimConfig = true;
  }

  closeVimConfig() {
    this.showVimConfig = false;
    this.triggerPadEditorFocus();
  }

  // ===== Unified JSON Config Engine & Editor =====

  private persistConfigSilently() {
    this.configService.save(this.appConfig).catch((e) =>
      console.warn('Failed to persist config.json:', e)
    );
  }

  private applyThemeColorOverrides() {
    const root = document.documentElement.style;
    const palette: ThemeColorOverrides = this.isDarkMode
      ? this.appConfig.theme.colors.dark
      : this.appConfig.theme.colors.light;

    const varMap: [keyof ThemeColorOverrides, string][] = [
      ['background', '--bg-color'],
      ['foreground', '--text-color'],
      ['accent', '--accent-color'],
      ['border', '--border-color'],
      ['hover', '--hover-color'],
      ['selection', '--selection-bg'],
      ['selectionText', '--selection-color'],
      ['selectionMatch', '--selection-match-bg'],
      ['scrollbarThumb', '--scrollbar-thumb'],
      ['scrollbarTrack', '--scrollbar-track'],
      ['titlebarBg', '--titlebar-bg'],
      ['titlebarText', '--titlebar-text'],
      ['titlebarBorder', '--titlebar-border'],
      ['tabBarBg', '--tabbar-bg'],
      ['tabBg', '--tab-bg'],
      ['tabActiveBg', '--tab-active-bg'],
      ['tabText', '--tab-text'],
      ['tabActiveText', '--tab-active-text'],
      ['tabBorder', '--tab-border'],
      ['dirtyIndicator', '--dirty-indicator'],
      ['editorBg', '--editor-bg'],
      ['editorText', '--editor-text'],
      ['gutterBg', '--gutter-bg'],
      ['gutterText', '--gutter-text'],
      ['activeLineBg', '--active-line-bg'],
      ['activeLineGutterText', '--active-line-gutter-text'],
      ['cursorColor', '--cursor-color'],
      ['statusBarBg', '--statusbar-bg'],
      ['statusBarText', '--statusbar-text'],
      ['statusBarBorder', '--statusbar-border'],
      ['modalBg', '--modal-bg'],
      ['modalText', '--modal-text'],
      ['modalBorder', '--modal-border'],
      ['modalBackdrop', '--modal-backdrop'],
      ['drawerBg', '--drawer-bg'],
      ['inputBg', '--input-bg'],
      ['inputBorder', '--input-border'],
      ['buttonPrimaryBg', '--btn-primary-bg'],
      ['buttonPrimaryText', '--btn-primary-text'],
      ['buttonSecondaryBg', '--btn-secondary-bg'],
      ['buttonSecondaryText', '--btn-secondary-text'],
      ['dangerColor', '--danger-color'],
      ['successColor', '--success-color'],
    ];

    for (const [key, cssVar] of varMap) {
      const val = palette[key];
      if (val) {
        root.setProperty(cssVar, val);
      } else {
        root.removeProperty(cssVar);
      }
    }

    const layout = this.appConfig.theme.layout;
    root.setProperty('--titlebar-height', `${layout.titlebarHeightPx}px`);
    root.setProperty('--statusbar-height', `${layout.statusBarHeightPx}px`);
    root.setProperty('--modal-radius', `${layout.modalRadiusPx}px`);
    root.setProperty('--editor-padding-x', `${layout.editorPaddingX}px`);
    root.setProperty('--editor-padding-y', `${layout.editorPaddingY}px`);
    root.setProperty('--editor-letter-spacing', `${this.appConfig.typography.letterSpacingPx}px`);
    root.setProperty('--editor-ligatures', this.appConfig.typography.ligatures ? 'normal' : 'none');
    if (this.appConfig.typography.fontFeatureSettings) {
      root.setProperty('--editor-font-features', this.appConfig.typography.fontFeatureSettings);
    } else {
      root.removeProperty('--editor-font-features');
    }
  }

  private parseExternalColorPalette(rawJson: string): Partial<ThemeColorOverrides> {
    try {
      const data = JSON.parse(rawJson);
      if (!data || typeof data !== 'object') return {};

      // Format 1: Bilet theme file ({ colors: { dark/light } } or flat ThemeColorOverrides)
      if (data.colors && (data.colors.dark || data.colors.light)) {
        return (this.isDarkMode ? data.colors.dark : data.colors.light) || {};
      }
      if (data.background || data.foreground || data.editorBg) {
        return data as Partial<ThemeColorOverrides>;
      }

      // Format 2: Pywal / Wallust / Matugen ({ special: { background, foreground, cursor }, colors: { color0..color15 } })
      if (data.special && data.colors) {
        const bg = data.special.background;
        const fg = data.special.foreground;
        const accent = data.colors.color4 || data.colors.color2 || fg;
        return {
          background: bg || null,
          foreground: fg || null,
          titlebarBg: bg || null,
          editorBg: bg || null,
          gutterBg: bg || null,
          statusBarBg: bg || null,
          modalBg: bg || null,
          drawerBg: bg || null,
          hover: data.colors.color0 || null,
          border: data.colors.color8 || null,
          accent: accent || null,
          cursorColor: data.special.cursor || accent || fg || null,
          dangerColor: data.colors.color1 || null,
          successColor: data.colors.color2 || null,
        };
      }

      // Format 3: Base16 / Base24 ({ base00..base0F })
      if (data.base00 && data.base05) {
        const hex = (v: string) => (v && !v.startsWith('#') ? `#${v}` : v);
        return {
          background: hex(data.base00),
          foreground: hex(data.base05),
          titlebarBg: hex(data.base00),
          editorBg: hex(data.base00),
          gutterBg: hex(data.base00),
          gutterText: data.base03 ? hex(data.base03) : null,
          hover: data.base01 ? hex(data.base01) : null,
          selection: data.base02 ? hex(data.base02) : null,
          border: data.base02 ? hex(data.base02) : null,
          accent: data.base0D ? hex(data.base0D) : null,
          dangerColor: data.base08 ? hex(data.base08) : null,
          successColor: data.base0B ? hex(data.base0B) : null,
        };
      }
    } catch { /* ignore invalid external theme JSON */ }
    return {};
  }

  private async applyExternalIntegrations(cfg: BiletConfig) {
    // 1. External theme file ($APPDATA/themes/<name>.json) or external color file (e.g. ~/.cache/wal/colors.json)
    let externalPalette: Partial<ThemeColorOverrides> = {};
    if (cfg.theme.externalTheme) {
      try {
        const raw = await this.tauri.readExternalTheme(cfg.theme.externalTheme);
        externalPalette = { ...externalPalette, ...this.parseExternalColorPalette(raw) };
      } catch (e) {
        console.warn('External theme load failed:', e);
      }
    }
    if (cfg.theme.externalColorFile) {
      try {
        const raw = await this.tauri.readExternalFile(cfg.theme.externalColorFile);
        externalPalette = { ...externalPalette, ...this.parseExternalColorPalette(raw) };
      } catch (e) {
        console.warn('External color file load failed:', e);
      }
    }

    if (Object.keys(externalPalette).length > 0) {
      const activeOverrides = this.isDarkMode ? cfg.theme.colors.dark : cfg.theme.colors.light;
      const merged: ThemeColorOverrides = { ...activeOverrides };
      for (const [k, v] of Object.entries(externalPalette)) {
        const key = k as keyof ThemeColorOverrides;
        if (!merged[key] && typeof v === 'string' && v.trim()) {
          merged[key] = v.trim();
        }
      }
      const prev = this.isDarkMode ? this.appConfig.theme.colors.dark : this.appConfig.theme.colors.light;
      if (this.isDarkMode) this.appConfig.theme.colors.dark = merged;
      else this.appConfig.theme.colors.light = merged;
      this.applyThemeColorOverrides();
      if (this.isDarkMode) this.appConfig.theme.colors.dark = prev;
      else this.appConfig.theme.colors.light = prev;
    }

    // 2. Optional $APPDATA/user.css injection
    const styleId = 'bilet-user-css';
    const existingEl = document.getElementById(styleId);
    if (cfg.theme.userCss) {
      try {
        const css = await this.tauri.readUserCss();
        if (css) {
          const el = existingEl || document.createElement('style');
          el.id = styleId;
          el.textContent = css;
          if (!existingEl) document.head.appendChild(el);
        } else if (existingEl) {
          existingEl.remove();
        }
      } catch (e) {
        console.warn('Failed to load user.css:', e);
      }
    } else if (existingEl) {
      existingEl.remove();
    }
  }

  async openLocalFile() {
    try {
      const selected = await this.tauri.openDialog({
        multiple: false,
        title: 'Open Local File in Bilet',
      });
      if (!selected || typeof selected !== 'string') return;
      const content = await this.tauri.readExternalFile(selected);
      const fileName = getFileBasename(selected);
      const newId = await this.tauri.addPad(fileName, content);
      await this.tauri.updatePadFilePath(newId, selected);
      await this.loadPads();
      await this.openTab(newId);
      this.showToast(`Opened ${fileName}`, 'success');
    } catch (e) {
      console.error('Failed to open local file:', e);
      this.showToast('Failed to open file', 'error');
    }
  }

  async applyFullConfig(cfg: BiletConfig, persist = false) {
    this.appConfig = cfg;

    // 1. Theme mode
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    this.isDarkMode =
      cfg.theme.mode === 'dark' || (cfg.theme.mode === 'system' && prefersDark);
    localStorage.setItem('darkMode', String(this.isDarkMode));
    if (this.isDarkMode) document.documentElement.classList.add('dark-mode');
    else document.documentElement.classList.remove('dark-mode');
    this.animationSpeed = cfg.theme.animationSpeed;
    localStorage.setItem('animationSpeed', this.animationSpeed);
    this.updateCodeMirrorTheme();

    // 2. Typography & layout
    this.fontSize = cfg.typography.fontSize;
    this.lineHeight = cfg.typography.lineHeight;
    localStorage.setItem('fontSize', String(this.fontSize));
    localStorage.setItem('lineHeight', String(this.lineHeight));
    this.setFont(cfg.typography.fontFamily);

    // 3. Editor behavior
    this.wordWrap = cfg.editor.wordWrap;
    this.spellCheckEnabled = cfg.editor.spellCheck;
    this.autoSaveDelay = cfg.editor.autoSaveDelayMs;
    localStorage.setItem('wordWrap', String(this.wordWrap));
    this.applyEditorSettings();
    this.applyThemeColorOverrides();
    await this.applyExternalIntegrations(cfg);
    this.updateCodeMirrorWordWrap();

    // 4. Vim & line numbers
    this.vimConfig = {
      enabled: cfg.vim.enabled,
      relativeLineNumbers: cfg.editor.relativeLineNumbers,
      escapeKey: cfg.vim.escapeKey,
      startInInsertMode: cfg.vim.startInInsertMode,
    };
    this.saveVimConfig();
    this.applyVimKeyMappings();
    this.reconfigureVim();
    this.reconfigureLineNumbers();

    if (this.cmEditorView) {
      this.cmEditorView.dispatch({
        effects: [
          this.cmTabSizeCompartment.reconfigure(EditorState.tabSize.of(cfg.typography.tabSize)),
          this.cmActiveLineCompartment.reconfigure(
            cfg.editor.highlightActiveLine
              ? [highlightActiveLine(), highlightActiveLineGutter()]
              : [highlightActiveLineGutter()]
          ),
          this.cmPlaceholderCompartment.reconfigure(cmPlaceholder(cfg.editor.placeholder)),
        ],
      });
    }

    // 5. UI visibility & history
    this.showStatusBar = cfg.ui.showStatusBar;
    this.skipSplashScreen = cfg.ui.skipSplashScreen;
    localStorage.setItem('showStatusBar', String(this.showStatusBar));
    localStorage.setItem('skipSplashScreen', String(this.skipSplashScreen));

    this.versionAutoSaveInterval = cfg.history.autoSaveIntervalMs;
    this.versionRetention = cfg.history.retention;

    // 6. Window
    this.isSticky = cfg.window.alwaysOnTop;
    this.minimizeToTray = cfg.window.minimizeToTray;
    localStorage.setItem('isSticky', String(this.isSticky));
    localStorage.setItem('minimizeToTray', String(this.minimizeToTray));
    this.tauri.setAlwaysOnTop(this.isSticky).catch(() => {});
    this.tauri.setMinimizeToTray(this.minimizeToTray).catch(() => {});
    if (cfg.window.launchAtStartup !== this.autoStartEnabled) {
      const targetAutostart = cfg.window.launchAtStartup;
      (targetAutostart ? this.tauri.enableAutostart() : this.tauri.disableAutostart())
        .then(() => this.tauri.isAutostartEnabled())
        .then((enabled) => {
          this.autoStartEnabled = enabled;
        })
        .catch(() => {});
    }

    // 7. Shortcuts
    this.shortcuts.forEach((sc) => {
      if (Object.prototype.hasOwnProperty.call(cfg.shortcuts, sc.id)) {
        const val = cfg.shortcuts[sc.id];
        sc.currentKeyStr = val ? val : '';
      } else {
        sc.currentKeyStr = sc.defaultKeyStr;
      }
    });
    this.saveShortcuts();

    // 8. Opt-in Localhost API, Templates, Snippets, User Shell Ex Commands & JS Plugins
    this.tauri
      .configureLocalApi(cfg.api.enabled, cfg.api.port, cfg.api.token)
      .catch((e) => console.warn('Local API config note:', e));

    this.integrations.refreshTemplates();
    this.integrations.refreshSnippets();

    for (const cmd of cfg.commands) {
      if (cmd.ex) {
        try {
          Vim.defineEx(cmd.ex, cmd.ex, () => {
            this.executeUserShellCommand(cmd);
          });
        } catch { /* ignore */ }
      }
    }

    await this.integrations.loadAndInitPlugins(cfg.plugins.enabled, cfg.plugins.disabled, {
      version: this.appVersion,
      getActiveNote: () =>
        this.activePad
          ? {
              id: this.activePad.id,
              title: this.activePad.title,
              content: this.padText,
              file_path: this.activePad.file_path,
            }
          : null,
      setActiveNote: (content: string) => {
        this.updateCodeMirrorEditorContent(content);
        this.onPadContentChange();
      },
      createNote: async (title: string, content: string) => {
        const id = await this.tauri.addPad(title || 'Untitled', content || '');
        await this.loadPads();
        await this.openTab(id);
      },
      showToast: (msg, type) => this.showToast(msg, type),
      registerExCommand: (name, fn) => {
        try {
          Vim.defineEx(name, name, fn);
        } catch { /* ignore */ }
      },
    });

    if (persist) {
      await this.configService.save(cfg);
    }
  }

  // ===== Open Integration Handlers (URI, Shell Commands, Hooks, Templates, Snippets, Import/Export, Palette) =====

  private async handleUriOrApiPayload(payload: {
    action: string;
    title?: string | null;
    content?: string | null;
    file?: string | null;
  }) {
    try {
      if (payload.action === 'open' && payload.file) {
        const content = await this.tauri.readExternalFile(payload.file);
        const name = getFileBasename(payload.file);
        const id = await this.tauri.addPad(name, content);
        await this.tauri.updatePadFilePath(id, payload.file);
        await this.loadPads();
        await this.openTab(id);
        this.showToast(`Opened ${name}`, 'success');
      } else if (payload.action === 'append' && payload.content) {
        if (this.activePad && this.cmEditorView) {
          const cur = this.cmEditorView.state.doc.toString();
          const sep = cur.endsWith('\n') || cur.length === 0 ? '' : '\n';
          this.updateCodeMirrorEditorContent(cur + sep + payload.content);
          this.onPadContentChange();
          this.showToast('Appended to active note', 'info');
        }
      } else if (payload.action === 'new') {
        const content = payload.content || '';
        const title = payload.title || content.split('\n')[0]?.trim() || 'Untitled';
        const id = await this.tauri.addPad(title, content);
        await this.loadPads();
        await this.openTab(id);
        this.showToast(`Created "${title}"`, 'success');
      }
    } catch (e) {
      console.error('Failed to handle URI/API action:', e);
      this.showToast('External action failed', 'error');
    }
  }

  private buildHookEnvVars(pad?: Pad | null): [string, string][] {
    const vars: [string, string][] = [];
    if (pad) {
      vars.push(['BILET_NOTE_ID', String(pad.id)]);
      vars.push(['BILET_NOTE_TITLE', pad.title || 'Untitled']);
      if (pad.file_path) vars.push(['BILET_NOTE_FILE', pad.file_path]);
    }
    if (this.appConfig.sync.folderPath) {
      vars.push(['BILET_SYNC_DIR', this.appConfig.sync.folderPath]);
    }
    return vars;
  }

  private triggerLifecycleHook(hookName: 'onSave' | 'onCreate' | 'onArchive', pad?: Pad | null) {
    const cmd = this.appConfig.hooks[hookName];
    if (!cmd) return;
    this.tauri.runLifecycleHook(cmd, this.buildHookEnvVars(pad)).catch(() => {});
  }

  async executeUserShellCommand(cmd: UserShellCommand) {
    try {
      let stdinText: string | null = null;
      if (cmd.input === 'selection') {
        stdinText = this.selectedPadText || this.padText;
      } else if (cmd.input === 'document') {
        stdinText = this.padText;
      }

      const out = await this.tauri.runUserCommand(
        cmd.cmd,
        stdinText,
        this.buildHookEnvVars(this.activePad)
      );

      if (cmd.output === 'replace' && this.cmEditorView) {
        const sel = this.cmEditorView.state.selection.main;
        if (cmd.input === 'selection' && !sel.empty) {
          this.cmEditorView.dispatch({
            changes: { from: sel.from, to: sel.to, insert: out },
          });
        } else {
          this.updateCodeMirrorEditorContent(out);
        }
        this.onPadContentChange();
        this.showToast(`${cmd.name} applied`, 'success');
      } else if (cmd.output === 'new_tab') {
        const id = await this.tauri.addPad(cmd.name, out);
        await this.loadPads();
        await this.openTab(id);
        this.showToast(`Created tab from ${cmd.name}`, 'success');
      } else if (cmd.output === 'toast') {
        this.showToast(out.trim().slice(0, 120) || `${cmd.name} done`, 'success');
      } else {
        this.showToast(`${cmd.name} completed`, 'success');
      }
    } catch (err: any) {
      this.showToast(`${cmd.name}: ${String(err).slice(0, 100)}`, 'error', 4000);
    }
  }

  async applyTemplate(name: string, asNewTab: boolean) {
    try {
      const raw = await this.tauri.readTemplate(name);
      const baseTitle = name.replace(/\.(md|txt)$/i, '');
      const expanded = await this.integrations.expandTemplate(raw, baseTitle);
      if (asNewTab || !this.cmEditorView) {
        const id = await this.tauri.addPad(baseTitle, expanded);
        await this.loadPads();
        await this.openTab(id);
      } else {
        const sel = this.cmEditorView.state.selection.main;
        this.cmEditorView.dispatch({
          changes: { from: sel.from, to: sel.to, insert: expanded },
          selection: { anchor: sel.from + expanded.length },
        });
        this.onPadContentChange();
      }
      this.showToast(`Template "${baseTitle}" applied`, 'success');
    } catch {
      this.showToast(`Failed to apply template "${name}"`, 'error');
    }
  }

  expandSnippetAtCursor(): boolean {
    if (!this.cmEditorView || this.integrations.snippets.length === 0) return false;
    const view = this.cmEditorView;
    const head = view.state.selection.main.head;
    const line = view.state.doc.lineAt(head);
    const beforeCursor = line.text.slice(0, head - line.from);
    const tokenMatch = /(\S+)$/.exec(beforeCursor);
    if (!tokenMatch) return false;

    const token = tokenMatch[1];
    const snippet = this.integrations.snippets.find((s) => s.prefix === token);
    if (!snippet) return false;

    const { text, cursorOffset } = this.integrations.expandSnippetBody(snippet.body);
    const replaceFrom = head - token.length;
    view.dispatch({
      changes: { from: replaceFrom, to: head, insert: text },
      selection: { anchor: replaceFrom + cursorOffset },
    });
    this.onPadContentChange();
    return true;
  }

  insertSnippetByName(body: string) {
    if (!this.cmEditorView) return;
    const { text, cursorOffset } = this.integrations.expandSnippetBody(body);
    const sel = this.cmEditorView.state.selection.main;
    this.cmEditorView.dispatch({
      changes: { from: sel.from, to: sel.to, insert: text },
      selection: { anchor: sel.from + cursorOffset },
    });
    this.onPadContentChange();
  }

  async importMarkdownFolder() {
    try {
      const selected = await this.tauri.openDialog({
        directory: true,
        multiple: false,
        title: 'Select Markdown / Obsidian Folder to Import',
      });
      if (!selected || typeof selected !== 'string') return;
      const count = await this.tauri.importMarkdownFolder(selected);
      await this.loadPads();
      this.showToast(`Imported ${count} note${count === 1 ? '' : 's'}`, 'success');
    } catch {
      this.showToast('Failed to import Markdown folder', 'error');
    }
  }

  async exportJsonBundle() {
    try {
      const dest = await this.tauri.saveDialog({
        defaultPath: 'bilet_notes.json',
        filters: [{ name: 'JSON Bundle', extensions: ['json'] }],
      });
      if (!dest) return;
      const count = await this.tauri.exportJsonBundle(dest);
      this.showToast(`Exported ${count} note${count === 1 ? '' : 's'} to JSON`, 'success');
    } catch {
      this.showToast('Failed to export JSON bundle', 'error');
    }
  }

  async importJsonBundle() {
    try {
      const selected = await this.tauri.openDialog({
        multiple: false,
        filters: [{ name: 'JSON Bundle', extensions: ['json'] }],
        title: 'Import Bilet JSON Bundle',
      });
      if (!selected || typeof selected !== 'string') return;
      const count = await this.tauri.importJsonBundle(selected);
      await this.loadPads();
      this.showToast(`Imported ${count} note${count === 1 ? '' : 's'} from JSON`, 'success');
    } catch {
      this.showToast('Failed to import JSON bundle', 'error');
    }
  }

  openCommandPalette() {
    this.showSettings = false;
    this.showVimConfig = false;
    this.showHelp = false;
    this.paletteSearchTerm = '';
    this.focusedPaletteIndex = 0;
    this.showCommandPalette = true;
    this.integrations.refreshTemplates();
    this.integrations.refreshSnippets();
    setTimeout(() => this.paletteSearchInput?.focus(), 20);
  }

  closeCommandPalette() {
    this.showCommandPalette = false;
    this.triggerPadEditorFocus();
  }

  get allPaletteCommands(): PaletteCommand[] {
    const cmds: PaletteCommand[] = [
      { id: 'core:config', label: 'Edit config.json', category: 'Config', hint: 'Ctrl+Shift+,', run: () => this.openConfigEditor() },
      { id: 'core:open_file', label: 'Open Local File', category: 'File', hint: 'Ctrl+Shift+O', run: () => this.openLocalFile() },
      { id: 'core:save_file', label: 'Save Note to Disk', category: 'File', hint: 'Ctrl+S', run: () => { if (this.activeTabId) this.downloadPadToLocal(this.activeTabId, false); } },
      { id: 'core:import_md', label: 'Import Markdown / Obsidian Folder', category: 'Import / Export', run: () => this.importMarkdownFolder() },
      { id: 'core:export_json', label: 'Export Portable JSON Bundle', category: 'Import / Export', run: () => this.exportJsonBundle() },
      { id: 'core:import_json', label: 'Import JSON Bundle', category: 'Import / Export', run: () => this.importJsonBundle() },
      { id: 'core:export_txt', label: 'Export All Notes (.txt)', category: 'Import / Export', run: () => this.startBulkExport() },
      { id: 'core:backup_db', label: 'Backup Encrypted Database (.db)', category: 'Import / Export', run: () => this.startBackup() },
      { id: 'core:vim_toggle', label: 'Toggle Vim Mode', category: 'Editor', hint: 'Alt+Shift+V', run: () => this.toggleVimMode() },
      { id: 'core:vim_cfg', label: 'Vim Configuration', category: 'Editor', hint: 'Alt+V', run: () => this.openVimConfig() },
      { id: 'core:rel_lines', label: 'Toggle Relative Line Numbers', category: 'Editor', hint: 'Alt+Shift+R', run: () => this.toggleRelativeLineNumbers() },
      { id: 'core:theme', label: 'Toggle Dark / Light Theme', category: 'Appearance', hint: 'Ctrl+Shift+L', run: () => this.toggleDarkMode() },
      { id: 'core:font', label: 'Choose Font Family', category: 'Appearance', hint: 'Alt+F', run: () => this.toggleFontSettings() },
      { id: 'core:checkpoint', label: 'Create Version Checkpoint', category: 'History', run: () => this.createCheckpoint() },
    ];

    for (const c of this.appConfig.commands) {
      cmds.push({
        id: `shell:${c.name}`,
        label: c.name,
        category: 'Shell Command',
        hint: c.shortcut || (c.ex ? `:${c.ex}` : undefined),
        run: () => this.executeUserShellCommand(c),
      });
    }

    for (const tpl of this.integrations.templates) {
      const clean = tpl.replace(/\.(md|txt)$/i, '');
      cmds.push({
        id: `tpl-new:${tpl}`,
        label: `New Note from Template: ${clean}`,
        category: 'Template',
        run: () => this.applyTemplate(tpl, true),
      });
      cmds.push({
        id: `tpl-ins:${tpl}`,
        label: `Insert Template: ${clean}`,
        category: 'Template',
        run: () => this.applyTemplate(tpl, false),
      });
    }

    for (const sn of this.integrations.snippets) {
      cmds.push({
        id: `snip:${sn.prefix}:${sn.name}`,
        label: `Insert Snippet: ${sn.description}`,
        category: 'Snippet',
        hint: sn.prefix,
        run: () => this.insertSnippetByName(sn.body),
      });
    }

    for (const pcmd of this.integrations.pluginCommands) {
      cmds.push(pcmd);
    }

    return cmds;
  }

  get filteredPaletteCommands(): PaletteCommand[] {
    const q = this.paletteSearchTerm.trim().toLowerCase();
    const all = this.allPaletteCommands;
    if (!q) return all;
    return all.filter(
      (c) =>
        c.label.toLowerCase().includes(q) ||
        c.category.toLowerCase().includes(q) ||
        (c.hint || '').toLowerCase().includes(q)
    );
  }

  async runPaletteCommand(cmd: PaletteCommand) {
    this.closeCommandPalette();
    await cmd.run();
  }

  async openConfigEditor() {
    this.showSettings = false;
    this.showVimConfig = false;
    this.showHelp = false;
    this.isConfirmingResetConfig = false;
    this.configEditorError = null;
    this.showConfigEditor = true;

    let initialJson = this.configService.stringify(this.appConfig);
    try {
      const disk = await this.tauri.readConfig();
      if (disk) initialJson = disk;
      if (!this.configFilePath) {
        this.configFilePath = await this.tauri.getConfigPath();
      }
    } catch { /* fallback to in-memory config */ }

    setTimeout(() => this.initConfigCodeMirror(initialJson), 20);
  }

  private initConfigCodeMirror(initialJson: string) {
    const parent = this.configEditorContainer?.nativeElement;
    if (!parent) return;

    if (this.configEditorView) {
      this.configEditorView.destroy();
      this.configEditorView = undefined;
    }

    const state = EditorState.create({
      doc: initialJson,
      extensions: [
        this.vimConfig.enabled ? vim() : [],
        cmLineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        history(),
        drawSelection(),
        json(),
        EditorView.lineWrapping,
        this.isDarkMode ? oneDark : [],
        this.getFontTheme(this.getCurrentFontFamily()),
        keymap.of([
          ...defaultKeymap,
          ...historyKeymap,
          indentWithTab,
          {
            key: 'Mod-s',
            run: () => {
              this.saveConfigFromEditor();
              return true;
            },
          },
          {
            key: 'Shift-Alt-f',
            run: () => {
              this.formatConfigEditor();
              return true;
            },
          },
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            const text = update.state.doc.toString();
            const res = this.configService.parseAndValidate(text);
            this.configEditorError = res.valid ? null : res.error;
          }
        }),
      ],
    });

    this.configEditorView = new EditorView({ state, parent });
    this.configEditorView.focus();
  }

  async saveConfigFromEditor() {
    if (!this.configEditorView) return;
    const raw = this.configEditorView.state.doc.toString();
    const res = this.configService.parseAndValidate(raw);
    if (!res.valid || !res.config) {
      this.configEditorError = res.error || 'Invalid JSON';
      this.showToast('Fix JSON syntax errors before saving', 'error');
      return;
    }
    try {
      await this.tauri.writeConfig(raw);
      await this.applyFullConfig(res.config, false);
      this.configEditorError = null;
      this.showToast('config.json applied', 'success');
    } catch (e: any) {
      this.configEditorError = String(e);
      this.showToast('Failed to save config.json', 'error');
    }
  }

  formatConfigEditor() {
    if (!this.configEditorView) return;
    const raw = this.configEditorView.state.doc.toString();
    try {
      const formatted = JSON.stringify(JSON.parse(raw), null, 2) + '\n';
      this.configEditorView.dispatch({
        changes: { from: 0, to: raw.length, insert: formatted },
      });
      this.configEditorError = null;
    } catch (e: any) {
      this.configEditorError = e?.message || 'Cannot format invalid JSON';
    }
  }

  async reloadConfigFromDisk() {
    try {
      const disk = await this.tauri.readConfig();
      if (!disk) {
        this.showToast('No config.json on disk yet', 'info');
        return;
      }
      const res = this.configService.parseAndValidate(disk);
      if (this.configEditorView) {
        const cur = this.configEditorView.state.doc.toString();
        this.configEditorView.dispatch({
          changes: { from: 0, to: cur.length, insert: disk },
        });
      }
      if (res.valid && res.config) {
        await this.applyFullConfig(res.config, false);
        this.configEditorError = null;
        this.showToast('Reloaded config.json from disk', 'success');
      } else {
        this.configEditorError = res.error;
        this.showToast('Loaded file has invalid JSON', 'error');
      }
    } catch {
      this.showToast('Failed to reload config.json', 'error');
    }
  }

  async resetConfigToDefaults() {
    if (!this.isConfirmingResetConfig) {
      this.isConfirmingResetConfig = true;
      return;
    }
    const defaults = this.configService.cloneDefaults();
    const formatted = this.configService.stringify(defaults);
    try {
      await this.applyFullConfig(defaults, true);
      if (this.configEditorView) {
        const cur = this.configEditorView.state.doc.toString();
        this.configEditorView.dispatch({
          changes: { from: 0, to: cur.length, insert: formatted },
        });
      }
      this.configEditorError = null;
      this.isConfirmingResetConfig = false;
      this.showToast('config.json reset to defaults', 'info');
    } catch {
      this.showToast('Failed to reset config.json', 'error');
    }
  }

  async openConfigExternally() {
    if (!this.configFilePath) return;
    try {
      await this.tauri.openPath(this.configFilePath);
    } catch {
      this.showToast('Could not open config.json externally', 'error');
    }
  }

  closeConfigEditor() {
    if (this.configEditorView) {
      this.configEditorView.destroy();
      this.configEditorView = undefined;
    }
    this.showConfigEditor = false;
    this.isConfirmingResetConfig = false;
    this.configEditorError = null;
    this.triggerPadEditorFocus();
  }

  updateCodeMirrorEditorContent(newText: string) {
    if (!this.cmEditorView) return;
    const currentDoc = this.cmEditorView.state.doc.toString();
    if (currentDoc === newText) return;

    this.isUpdatingEditorFromApp = true;
    this.cmEditorView.dispatch({
      changes: { from: 0, to: currentDoc.length, insert: newText }
    });
    this.isUpdatingEditorFromApp = false;
    this.padText = newText;
    this.padContent = newText;
    this.updateLineNumbers();
  }

  updateCodeMirrorTheme() {
    if (!this.cmEditorView) return;
    this.cmEditorView.dispatch({
      effects: this.cmThemeCompartment.reconfigure(this.isDarkMode ? oneDark : [])
    });
  }

  updateCodeMirrorWordWrap() {
    if (!this.cmEditorView) return;
    this.cmEditorView.dispatch({
      effects: this.cmWrapCompartment.reconfigure(this.wordWrap ? EditorView.lineWrapping : [])
    });
  }

  @HostListener("window:keydown", ["$event"])
  handleGlobalKeys(event: KeyboardEvent) {
    // Dismiss splash screen via keyboard
    if (this.showSplash && (event.key === 'Enter' || event.key === ' ' || event.key === 'Escape')) {
      event.preventDefault();
      this.dismissSplashScreenImmediately();
      return;
    }

    // Notepad shortcuts
    if (this.matchShortcut(event, 'notepad.save')) {
      event.preventDefault();
      if (this.showConfigEditor) {
        this.saveConfigFromEditor();
      } else if (this.activeTabId) {
        this.downloadPadToLocal(this.activeTabId, false);
      }
      return;
    }

    if (this.matchShortcut(event, 'notepad.time_travel')) {
      event.preventDefault();
      this.toggleVersionHistory();
      return;
    }

    if (event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey && event.code === 'Space') {
      event.preventDefault();
      this.cycleTab(true);
      return;
    }

    if (this.matchShortcut(event, 'notepad.cycle_tabs')) {
      event.preventDefault();
      this.cycleTab(false);
      return;
    }

    // Quick jump to open tabs 1-9 (Ctrl + 1..9) when not typing in a modal input
    const activeTag = document.activeElement?.tagName.toLowerCase();
    const isTypingInModalInput = activeTag === 'input' || activeTag === 'textarea';
    if (
      !isTypingInModalInput &&
      !this.showDrawer &&
      !this.showBin &&
      !this.showHelp &&
      !this.showVimConfig &&
      event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey && /^[1-9]$/.test(event.key)
    ) {
      const idx = Number(event.key) - 1;
      if (idx < this.openOrderedTabs.length) {
        event.preventDefault();
        this.switchTab(this.openOrderedTabs[idx].id);
        return;
      }
    }

    if (this.matchShortcut(event, 'notepad.new_tab')) {
      event.preventDefault();
      this.createPad();
      return;
    }

    if (this.matchShortcut(event, 'notepad.open_file')) {
      event.preventDefault();
      this.openLocalFile();
      return;
    }

    if (this.matchShortcut(event, 'notepad.delete_tab')) {
      event.preventDefault();
      if (this.activeTabId) {
        this.closeTab(this.activeTabId);
      }
      return;
    }

    if (this.activeTabId && this.cmEditorView) {
      if (!this.isVimNormalMode()) {
        if (this.matchShortcut(event, 'notepad.bold')) {
          event.preventDefault();
          this.toggleMarkdownWrap('**');
          return;
        }
        if (this.matchShortcut(event, 'notepad.italic')) {
          event.preventDefault();
          this.toggleMarkdownWrap('*');
          return;
        }
        if (this.matchShortcut(event, 'notepad.underline')) {
          event.preventDefault();
          this.toggleMarkdownWrap('<u>', '</u>');
          return;
        }
      }
      if (this.matchShortcut(event, 'notepad.dup_line')) {
        event.preventDefault();
        copyLineDown(this.cmEditorView);
        return;
      }
      if (this.matchShortcut(event, 'notepad.move_line')) {
        event.preventDefault();
        moveLineDown(this.cmEditorView);
        return;
      }
    }

    if (this.matchShortcut(event, 'app.toggle_vim')) {
      event.preventDefault();
      this.toggleVimMode();
      return;
    }

    if (this.matchShortcut(event, 'app.command_palette')) {
      event.preventDefault();
      if (this.showCommandPalette) this.closeCommandPalette();
      else this.openCommandPalette();
      return;
    }

    if (this.matchShortcut(event, 'editor.expand_snippet')) {
      if (this.expandSnippetAtCursor()) {
        event.preventDefault();
        return;
      }
    }

    // Custom user shell command shortcuts from config.json
    for (const cmd of this.appConfig.commands) {
      if (cmd.shortcut && this.isKeyMatch(event, cmd.shortcut)) {
        event.preventDefault();
        this.executeUserShellCommand(cmd);
        return;
      }
    }

    // Command Palette keyboard navigation
    if (this.showCommandPalette) {
      const items = this.filteredPaletteCommands;
      if (event.key === 'Escape') {
        event.preventDefault();
        this.closeCommandPalette();
        return;
      }
      if (items.length > 0) {
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          this.focusedPaletteIndex = (this.focusedPaletteIndex + 1) % items.length;
          return;
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          this.focusedPaletteIndex = (this.focusedPaletteIndex - 1 + items.length) % items.length;
          return;
        }
        if (event.key === 'Enter') {
          event.preventDefault();
          const chosen = items[this.focusedPaletteIndex];
          if (chosen) this.runPaletteCommand(chosen);
          return;
        }
      }
    }

    if (this.matchShortcut(event, 'app.settings')) {
      event.preventDefault();
      this.toggleSettings();
      return;
    }

    if (this.matchShortcut(event, 'app.open_config')) {
      event.preventDefault();
      if (this.showConfigEditor) this.closeConfigEditor();
      else this.openConfigEditor();
      return;
    }

    if (this.matchShortcut(event, 'app.toggle_theme')) {
      event.preventDefault();
      this.toggleDarkMode();
      return;
    }

    if (this.matchShortcut(event, 'app.font_picker')) {
      event.preventDefault();
      this.toggleFontSettings();
      return;
    }

    if (this.matchShortcut(event, 'app.vim_config')) {
      event.preventDefault();
      if (this.showVimConfig) this.closeVimConfig();
      else this.openVimConfig();
      return;
    }

    if (this.matchShortcut(event, 'app.maximize')) {
      event.preventDefault();
      this.maximize();
      return;
    }

    if (this.matchShortcut(event, 'editor.word_wrap')) {
      event.preventDefault();
      this.toggleWordWrap();
      return;
    }

    if (this.matchShortcut(event, 'editor.status_bar')) {
      event.preventDefault();
      this.toggleStatusBar();
      return;
    }

    if (this.matchShortcut(event, 'editor.relative_lines')) {
      event.preventDefault();
      this.toggleRelativeLineNumbers();
      return;
    }

    if (this.matchShortcut(event, 'editor.zoom_in')) {
      event.preventDefault();
      this.updateFontSize(Math.min(22, this.fontSize + 1));
      return;
    }

    if (this.matchShortcut(event, 'editor.zoom_out')) {
      event.preventDefault();
      this.updateFontSize(Math.max(11, this.fontSize - 1));
      return;
    }

    if (this.matchShortcut(event, 'editor.zoom_reset')) {
      event.preventDefault();
      this.updateFontSize(13);
      return;
    }

    // Find & Replace contextual toggles (Alt+C Match Case, Alt+W Whole Word)
    if (this.showFindReplace && event.altKey && !event.ctrlKey && !event.metaKey) {
      if (event.key.toLowerCase() === 'c') {
        event.preventDefault();
        this.toggleMatchCase();
        return;
      }
      if (event.key.toLowerCase() === 'w') {
        event.preventDefault();
        this.toggleWholeWord();
        return;
      }
    }

    // All Workspace Notes Drawer keyboard navigation
    if (this.showDrawer) {
      const items = this.filteredDrawerPads;
      const inSearchInput = document.activeElement === this.drawerSearchInput?.nativeElement;
      if (items.length > 0) {
        if (event.key === "ArrowDown" || (!inSearchInput && event.key === "j")) {
          event.preventDefault();
          this.focusedDrawerIndex = (this.focusedDrawerIndex + 1) % items.length;
          this.scrollSelectedDrawerIntoView();
          return;
        } else if (event.key === "ArrowUp" || (!inSearchInput && event.key === "k")) {
          event.preventDefault();
          this.focusedDrawerIndex = (this.focusedDrawerIndex - 1 + items.length) % items.length;
          this.scrollSelectedDrawerIntoView();
          return;
        } else if (event.key === "Enter") {
          event.preventDefault();
          const target = items[this.focusedDrawerIndex];
          if (target) this.reopenPadFromDrawer(target.id);
          return;
        } else if (
          (event.ctrlKey && event.key.toLowerCase() === "d") ||
          (!inSearchInput && (event.key === "Delete" || event.key === "Backspace"))
        ) {
          event.preventDefault();
          const target = items[this.focusedDrawerIndex];
          if (target) this.deletePad(target.id);
          return;
        }
      }
    }

    if (this.matchShortcut(event, 'app.workspace_notes')) {
      event.preventDefault();
      this.toggleDocumentDrawer();
      return;
    }

    if (this.matchShortcut(event, 'app.toggle_sticky')) {
      event.preventDefault();
      this.toggleStickyMode();
      return;
    }

    if (this.showFontSettings) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        this.focusedFontIndex =
          (this.focusedFontIndex + 1) % this.availableFonts.length;
        this.scrollSelectedFontIntoView();
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        this.focusedFontIndex =
          (this.focusedFontIndex - 1 + this.availableFonts.length) %
          this.availableFonts.length;
        this.scrollSelectedFontIntoView();
      } else if (event.key === "Enter") {
        event.preventDefault();
        this.setFont(this.availableFonts[this.focusedFontIndex].name);
        this.showFontSettings = false;
      } else if (event.key === "Escape") {
        event.preventDefault();
        this.showFontSettings = false;
      }
      return;
    }

    if (this.showVersionHistory) {
      const activeTagName = document.activeElement?.tagName.toLowerCase();
      const isInputOrEditor = activeTagName === 'input' || activeTagName === 'textarea' || document.activeElement?.classList.contains('cm-content') || !!document.activeElement?.closest('.cm-editor');

      if (!isInputOrEditor) {
        if (event.key.toLowerCase() === "c") {
          event.preventDefault();
          this.createCheckpoint();
          return;
        }
        if (this.padVersions.length > 0) {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            const currentIndex = this.padVersions.findIndex(v => v.id === this.selectedVersionId);
            const nextIndex = currentIndex < this.padVersions.length - 1 ? currentIndex + 1 : this.padVersions.length - 1;
            this.selectVersion(this.padVersions[nextIndex]);
            setTimeout(() => {
              document.querySelector('.version-item.selected')?.scrollIntoView({ block: 'nearest' });
            }, 0);
            return;
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            const currentIndex = this.padVersions.findIndex(v => v.id === this.selectedVersionId);
            const prevIndex = currentIndex > 0 ? currentIndex - 1 : 0;
            this.selectVersion(this.padVersions[prevIndex]);
            setTimeout(() => {
              document.querySelector('.version-item.selected')?.scrollIntoView({ block: 'nearest' });
            }, 0);
            return;
          } else if (event.key.toLowerCase() === "d" && this.selectedVersionId) {
            event.preventDefault();
            if (this.previewingVersion && !this.showVersionDiff) {
              this.showDiff(this.previewingVersion);
            } else if (this.showVersionDiff) {
              this.closeDiff();
            }
            return;
          } else if (event.key.toLowerCase() === "r" && this.selectedVersionId) {
            event.preventDefault();
            if (this.previewingVersion) {
              this.restoreVersion(this.previewingVersion);
            }
            return;
          } else if (event.key.toLowerCase() === "e" && this.previewingVersion) {
            event.preventDefault();
            this.startEditLabel(this.previewingVersion);
            return;
          } else if ((event.key === "Delete" || event.key === "Backspace") && this.previewingVersion) {
            event.preventDefault();
            this.deleteVersion(this.previewingVersion);
            return;
          }
        }
      }
    }

    if (this.showBin) {
      const activeTagName = document.activeElement?.tagName.toLowerCase();
      const isInputOrEditor = activeTagName === 'input' || activeTagName === 'textarea' || document.activeElement?.classList.contains('cm-content') || !!document.activeElement?.closest('.cm-editor');

      if (!isInputOrEditor && this.binItems.length > 0) {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          const currentIndex = this.binItems.findIndex(v => v.id === this.selectedBinItemId?.id && v.type === this.selectedBinItemId?.type);
          const nextIndex = currentIndex < this.binItems.length - 1 ? currentIndex + 1 : this.binItems.length - 1;
          this.selectedBinItemId = { id: this.binItems[nextIndex].id, type: this.binItems[nextIndex].type };
          this.scrollSelectedBinIntoView();
          return;
        } else if (event.key === "ArrowUp") {
          event.preventDefault();
          const currentIndex = this.binItems.findIndex(v => v.id === this.selectedBinItemId?.id && v.type === this.selectedBinItemId?.type);
          const prevIndex = currentIndex > 0 ? currentIndex - 1 : 0;
          this.selectedBinItemId = { id: this.binItems[prevIndex].id, type: this.binItems[prevIndex].type };
          this.scrollSelectedBinIntoView();
          return;
        } else if (event.ctrlKey && event.key.toLowerCase() === "r" && this.selectedBinItemId) {
          event.preventDefault();
          this.isConfirmingRestoreId = { ...this.selectedBinItemId };
          this.isConfirmingBinDeleteId = null;
          this.isConfirmingClearAll = false;
          return;
        } else if (event.ctrlKey && event.key.toLowerCase() === "d" && this.selectedBinItemId) {
          event.preventDefault();
          this.isConfirmingBinDeleteId = { ...this.selectedBinItemId };
          this.isConfirmingRestoreId = null;
          this.isConfirmingClearAll = false;
          return;
        } else if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === "c") {
          event.preventDefault();
          this.isConfirmingClearAll = true;
          this.isConfirmingBinDeleteId = null;
          this.isConfirmingRestoreId = null;
          return;
        } else if (event.key === "Enter") {
          if (this.isConfirmingRestoreId && this.selectedBinItemId) {
            event.preventDefault();
            this.restoreItem(this.selectedBinItemId);
            this.isConfirmingRestoreId = null;
          } else if (this.isConfirmingBinDeleteId && this.selectedBinItemId) {
            event.preventDefault();
            this.permanentDeleteItem(this.selectedBinItemId);
            this.isConfirmingBinDeleteId = null;
          } else if (this.isConfirmingClearAll) {
            event.preventDefault();
            this.clearBin();
            this.isConfirmingClearAll = false;
          }
          return;
        }
      }
    }

    // Vim Config modal Tab key switching
    if (this.showVimConfig) {
      if (event.key === "Tab") {
        event.preventDefault();
        this.activeVimConfigTab = this.activeVimConfigTab === 'settings' ? 'reference' : 'settings';
        return;
      }
    }

    // Help modal Tab key switching
    if (this.showHelp) {
      if (event.key === "Tab") {
        if (!this.editingShortcutId) {
          event.preventDefault();
          this.activeHelpTab = this.activeHelpTab === 'guide' ? 'shortcuts' : 'guide';
          return;
        }
      }
    }

    // Toggle Help (Ctrl + H)
    if (this.matchShortcut(event, 'app.help')) {
      event.preventDefault();
      this.showHelp = !this.showHelp;
    }

    // Toggle Bin (Ctrl + Shift + B)
    if (this.matchShortcut(event, 'app.history')) {
      event.preventDefault();
      this.showBin = !this.showBin;
      if (this.showBin) {
        this.showHelp = false;
        this.isConfirmingBinDeleteId = null;
        this.isConfirmingRestoreId = null;
        this.isConfirmingClearAll = false;
        this.loadBinItems();
      }
      return;
    }

    // Toggle Search (Ctrl + F)
    if (this.matchShortcut(event, 'app.search')) {
      event.preventDefault();
      this.toggleFindReplace();
      return;
    }

    // Reset Shortcuts Confirmation
    if (this.isConfirmingResetShortcuts) {
      if (event.key === "Enter") {
        event.preventDefault();
        this.confirmResetAllShortcuts();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        this.isConfirmingResetShortcuts = false;
        return;
      }
      event.preventDefault();
      return;
    }

    // Shortcut Conflict Dialog
    if (this.shortcutConflictMessage) {
      if (event.key === "Enter" || event.key === "Escape") {
        event.preventDefault();
        this.shortcutConflictMessage = null;
        return;
      }
      event.preventDefault();
      return;
    }

    // Pad Close Confirmation Handler
    if (this.isConfirmingPadCloseId !== null) {
      if (event.ctrlKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        this.handlePadCloseModalAction('saveAndDelete');
        return;
      }
      if (event.ctrlKey && event.key.toLowerCase() === "d") {
        event.preventDefault();
        this.handlePadCloseModalAction('delete');
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        this.handlePadCloseModalAction('cancel');
        return;
      }
      // If we are confirming a pad close, block all other global shortcuts from firing
      event.preventDefault();
      return;
    }

    // Escape Handler
    if (event.key === "Escape") {
      if (this.openCustomSelect) {
        this.openCustomSelect = null;
        event.preventDefault();
        return;
      }
      if (this.showVersionDiff) {
        this.closeDiff();
        event.preventDefault();
        return;
      }
      if (this.showVersionHistory) {
        this.closeVersionHistory();
        event.preventDefault();
        return;
      }
      if (this.showFindReplace) {
        this.closeFindReplace();
        event.preventDefault();
        return;
      }
      if (this.showConfigEditor) {
        const cm = this.configEditorView ? getCM(this.configEditorView) : null;
        const inVimInsertOrVisual =
          this.vimConfig.enabled &&
          cm?.state?.vim &&
          (cm.state.vim.insertMode || cm.state.vim.visualMode);
        if (!inVimInsertOrVisual) {
          this.closeConfigEditor();
          event.preventDefault();
        }
        return;
      }
      if (this.showVimConfig) {
        this.closeVimConfig();
        event.preventDefault();
        return;
      }
      if (this.showSettings) {
        this.showSettings = false;
        event.preventDefault();
        return;
      }
      if (
        this.showBin &&
        (this.isConfirmingBinDeleteId ||
          this.isConfirmingRestoreId ||
          this.isConfirmingClearAll)
      ) {
        this.isConfirmingBinDeleteId = null;
        this.isConfirmingRestoreId = null;
        this.isConfirmingClearAll = false;
        event.preventDefault();
        return;
      }
      if (
        this.showHelp ||
        this.showBin ||
        this.showDrawer ||
        this.isConfirmingPadCloseId
      ) {
        this.showHelp = false;
        this.showBin = false;
        this.showDrawer = false;
        this.isConfirmingPadCloseId = null;
        event.preventDefault();
        return;
      }
    }

  }


  private scrollSelectedBinIntoView() {
    scrollElementIntoView('.bin-item.selected');
  }

  private scrollSelectedFontIntoView() {
    scrollElementIntoView('.font-item.focused');
  }

  private scrollSelectedDrawerIntoView() {
    scrollElementIntoView('.doc-item.focused');
  }

  @HostListener("window:click")
  onWindowClick() {
    this.openCustomSelect = null;
  }

  async startBackup() {
    try {
      const dest = await this.tauri.saveDialog({
        defaultPath: "bilet_backup.db",
        filters: [{ name: "Bilet Database", extensions: ["db"] }]
      });
      if (dest) {
        await this.tauri.backupVault(dest);
        this.showToast('Database backup saved', 'success');
      }
    } catch (err) {
      console.error("Backup failed:", err);
      this.showToast('Database backup failed', 'error');
    }
  }

  formatDate(dateStr: string): string {
    return formatSqliteDate(dateStr);
  }



  async toggleAutoStart() {
    try {
      if (this.autoStartEnabled) await this.tauri.disableAutostart();
      else await this.tauri.enableAutostart();
      this.autoStartEnabled = await this.tauri.isAutostartEnabled();
    } catch (err) {
      console.error(err);
    }
  }


  // ===== Notepad Methods =====

  async loadPads() {
    try {
      const dbPads = await this.tauri.getPads();
      // Preserve isDirty state for existing pads
      this.pads = dbPads.map((dbPad: Pad) => {
        const existing = this.pads.find(p => p.id === dbPad.id);
        return {
          ...dbPad,
          isDirty: existing ? existing.isDirty : false
        };
      });
      this.updateOpenOrderedTabs();
    } catch (err) {
      console.error(err);
    }
  }

  async createPad() {
    try {
      const id = await this.tauri.addPad("Untitled", "");
      await this.loadPads();
      this.openTab(id);
      const created = this.pads.find(p => p.id === id);
      this.triggerLifecycleHook('onCreate', created);
      this.integrations.emit('create', created);
    } catch (err) {
      console.error(err);
    }
  }

  getPadTabTitle(pad: Pad): string {
    const raw = (pad.title && !pad.title.includes('<')) ? pad.title : pad.content;
    return extractFirstLineTitle(raw);
  }

  async deletePad(padId: number, event?: MouseEvent) {
    if (event) event.stopPropagation();

    try {
      await this.tauri.deletePadToBin(padId);

      const padToDelete = this.pads.find(p => p.id === padId);
      if (padToDelete && padToDelete.is_open) {
        await this.forceCloseTabUI(padId);
      } else {
        await this.loadPads();
      }

      if (this.showBin) {
        await this.loadBinItems();
      }

      const remaining = this.filteredDrawerPads.length;
      if (this.focusedDrawerIndex >= remaining) {
        this.focusedDrawerIndex = Math.max(0, remaining - 1);
      }
      this.triggerLifecycleHook('onArchive', padToDelete);
      this.showToast('Note moved to History', 'info');
    } catch (err) {
      console.error(err);
      this.showToast('Failed to archive note', 'error');
    }
  }

  async openTab(padId: number, skipMetadata = false) {
    const pad = this.pads.find((p) => p.id === padId);
    if (!pad) return;

    if (!skipMetadata) {
      await this.tauri.openPadTab(padId);
      await this.loadPads();
    }

    this.activeTabId = padId;
    this.activePad = { ...pad };
    this.padContent = pad.content;
    this.activePad.isDirty = pad.isDirty || false;
    this.integrations.emit('tab-change', this.activePad);

    setTimeout(() => {
      this.initCodeMirrorEditor();
      this.triggerPadEditorFocus();
    });
  }

  openOrderedTabs: Pad[] = [];

  updateOpenOrderedTabs() {
    this.openOrderedTabs = this.pads
      .filter((p) => p.is_open && !p.is_deleted)
      .sort((a, b) => a.tab_index - b.tab_index);
  }

  showDrawer = false;
  focusedDrawerIndex = 0;

  toggleDocumentDrawer() {
    this.showDrawer = !this.showDrawer;
    if (this.showDrawer) {
      this.drawerSearchTerm = '';
      const idx = this.allNonDeletedPads.findIndex(p => p.id === this.activeTabId);
      this.focusedDrawerIndex = idx >= 0 ? idx : 0;
      setTimeout(() => this.drawerSearchInput?.focus(), 20);
    } else {
      this.triggerPadEditorFocus();
    }
  }

  get allNonDeletedPads(): Pad[] {
    return this.pads.filter(p => !p.is_deleted);
  }

  get filteredDrawerPads(): Pad[] {
    const q = this.drawerSearchTerm.trim().toLowerCase();
    const all = this.allNonDeletedPads;
    if (!q) return all;
    return all.filter(p =>
      this.getPadTabTitle(p).toLowerCase().includes(q) ||
      (p.content || '').toLowerCase().includes(q)
    );
  }

  get filteredBinItems(): BinItem[] {
    const q = this.binSearchTerm.trim().toLowerCase();
    if (!q) return this.binItems;
    return this.binItems.filter(item =>
      (item.content || '').toLowerCase().includes(q)
    );
  }

  async reopenPadFromDrawer(padId: number) {
    this.showDrawer = false;
    await this.openTab(padId);
  }

  async closeTab(padId: number, event?: MouseEvent) {
    if (event) event.stopPropagation();

    const pad = this.pads.find(p => p.id === padId);
    if (pad && pad.isDirty) {
      // Has unsaved changes — ask if they want to save to file first
      this.isConfirmingPadCloseId = padId;
    } else {
      // Clean — close tab view without deleting document to bin
      await this._closeTabInternal(padId);
    }
  }

  async handlePadCloseModalAction(action: 'delete' | 'saveAndDelete' | 'cancel') {
    if (!this.isConfirmingPadCloseId) return;
    const padId = this.isConfirmingPadCloseId;

    if (action === 'cancel') {
      this.isConfirmingPadCloseId = null;
      return;
    }

    if (action === 'delete') {
      // Discard unsaved changes and close tab view
      this.isConfirmingPadCloseId = null;
      await this._closeTabInternal(padId);
    } else if (action === 'saveAndDelete') {
      // Save to file first, then close tab view
      const success = await this.savePadToFile(padId);
      if (success) {
        this.isConfirmingPadCloseId = null;
        await this._closeTabInternal(padId);
      }
    }
  }

  private async _closeTabInternal(padId: number) {
    if (this.activeTabId === padId) {
      if (this.autoSaveTimer) {
        clearTimeout(this.autoSaveTimer);
        this.autoSaveTimer = null;
      }
      if (this.versionSaveTimer) {
        clearTimeout(this.versionSaveTimer);
        this.versionSaveTimer = null;
      }
    }

    // 1. Snapshot current open tabs for next-tab calculation
    const tabs = this.openOrderedTabs;
    const closedTabIdx = tabs.findIndex(t => t.id === padId);
    let nextTabId: number | null = null;

    if (this.activeTabId === padId && tabs.length > 1) {
      if (closedTabIdx < tabs.length - 1) {
        nextTabId = tabs[closedTabIdx + 1].id;
      } else {
        nextTabId = tabs[closedTabIdx - 1].id;
      }
    }

    // 2. Use dedicated command — no Options, guaranteed to execute
    await this.tauri.closePadTab(padId);

    // 3. Reload from DB
    await this.loadPads();

    // 4. Handle UI redirection
    if (this.activeTabId === padId) {
      if (nextTabId) {
        await this.openTab(nextTabId);
      } else {
        this.activeTabId = null;
        this.activePad = null;
        this.padContent = "";
        if (this.openOrderedTabs.length === 0) {
          await this.createPad();
        }
      }
    }
  }

  async savePadToFile(padId: number): Promise<boolean> {
    const pad = this.pads.find((p) => p.id === padId);
    if (!pad) return false;

    let contentToSave = pad.content;
    let titleToSave = this.getPadTabTitle(pad);
    if (this.activeTabId === padId) {
      contentToSave = this.padContent;
    }

    try {
      let filePath = pad.file_path;

      if (!filePath) {
        filePath = await this.tauri.saveDialog({
          filters: [{ name: "Text Document", extensions: ["txt", "md"] }],
          defaultPath: `${titleToSave}.txt`,
          title: "Save Pad to Local Computer",
        });
      }

      if (filePath) {
        await this.tauri.saveFileToLocal(filePath, contentToSave);

        // Update pad state
        pad.file_path = filePath;
        pad.isDirty = false;
        if (this.activePad && this.activePad.id === padId) {
          this.activePad.file_path = filePath;
          this.activePad.isDirty = false;
        }

        // Persist filePath to database with dedicated command
        await this.tauri.updatePadFilePath(padId, filePath);
        this.triggerLifecycleHook('onSave', pad);
        this.integrations.emit('save', pad);
        this.showToast('Saved to disk', 'success');

        return true;
      }
    } catch (err) {
      console.error(err);
      this.showToast('Failed to save file', 'error');
    }
    return false;
  }

  async downloadPadToLocal(padId: number, closeTabAfter: boolean) {
    // Re-use savePadToFile
    const success = await this.savePadToFile(padId);
    if (success && closeTabAfter) {
      this._closeTabInternal(padId);
    }
  }

  async forceCloseTabUI(padId: number) {
    // Deprecated, use _closeTabInternal
    await this._closeTabInternal(padId);
  }

  async cycleTab(reverse = false) {
    const tabs = this.openOrderedTabs;
    if (tabs.length <= 1) return;
    const currentIdx = tabs.findIndex((t) => t.id === this.activeTabId);
    const nextIdx = reverse
      ? (currentIdx - 1 + tabs.length) % tabs.length
      : (currentIdx + 1) % tabs.length;
    await this.openTab(tabs[nextIdx].id);
  }

  async switchTab(padId: number) {
    if (this.activeTabId === padId) return;
    if (this.autoSaveTimer) {
      clearTimeout(this.autoSaveTimer);
      this.autoSaveTimer = null;
    }
    if (this.versionSaveTimer) {
      clearTimeout(this.versionSaveTimer);
      this.versionSaveTimer = null;
    }
    this.selectedPadText = "";
    this.showVersionHistory = false;
    this.previewingVersion = null;
    this.selectedVersionId = null;
    if (this.activePad) {
      await this.savePadNow();
    }
    await this.openTab(padId);
  }






  private htmlEscape(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }


  onPadContentChange() {
    this.updateLineNumbers();
    const pad = this.pads.find((p) => p.id === this.activeTabId);
    if (pad) {
      const text = this.padText || '';
      const firstLine = text.split("\n")[0]?.replace(/<[^>]*>/g, '').trim();
      pad.title = firstLine || "Untitled";
    }
    this.schedulePadAutoSave();
  }

  get padStats(): { w: number; c: number; l: number } {
    const trimmed = this.padText ? this.padText.trim() : '';
    const words = trimmed ? trimmed.split(/\s+/).length : 0;
    const chars = this.padText ? this.padText.length : 0;
    const lines = this.lineNumbers.length;
    return { w: words, c: chars, l: lines };
  }

  updateLineNumbers() {
    const text = this.padText || '';
    const normalized = text.replace(/\r\n/g, '\n');

    let count = 1;
    if (normalized.length > 0) {
      count = normalized.split('\n').length;
    }
    count = Math.max(1, count);
    this.lineNumbers = Array.from({ length: count }, (_, i) => i + 1);
  }

  toggleMarkdownWrap(before: string, after: string = before): boolean {
    if (!this.cmEditorView) return false;
    const view = this.cmEditorView;
    const changes = view.state.changeByRange((range) => {
      const text = view.state.sliceDoc(range.from, range.to);
      if (text.startsWith(before) && text.endsWith(after) && text.length >= before.length + after.length) {
        const unwrapped = text.slice(before.length, text.length - after.length);
        return {
          changes: { from: range.from, to: range.to, insert: unwrapped },
          range: EditorSelection.range(range.from, range.from + unwrapped.length)
        };
      }
      const wrapped = before + text + after;
      return {
        changes: { from: range.from, to: range.to, insert: wrapped },
        range: EditorSelection.range(range.from + before.length, range.to + before.length)
      };
    });
    view.dispatch(changes);
    return true;
  }

  @HostListener('window:resize')
  onWindowResize() {
    this.updateLineNumbers();
  }

  private schedulePadAutoSave() {
    if (this.autoSaveTimer) clearTimeout(this.autoSaveTimer);
    this.autoSaveTimer = setTimeout(() => {
      this.savePadNow();
    }, this.autoSaveDelay);
  }

  private async savePadNow() {
    if (!this.activePad) return;
    if (this.autoSaveTimer) {
      clearTimeout(this.autoSaveTimer);
      this.autoSaveTimer = null;
    }
    // Snapshot state synchronously before async IPC so fast tab switches never cross-contaminate pads
    const targetId = this.activePad.id;
    const text = this.padText || '';
    const contentSnapshot = this.padContent;
    const firstLine = text.split("\n")[0]?.trim();
    const title = firstLine || "Untitled";
    try {
      await this.tauri.updatePad(targetId, title, contentSnapshot);

      const pad = this.pads.find((p) => p.id === targetId);
      if (pad) {
        pad.title = title;
        pad.content = contentSnapshot;
        pad.updated_at = new Date()
          .toISOString()
          .replace("T", " ")
          .substring(0, 19);
      }
      if (this.activePad && this.activePad.id === targetId) {
        this.activePad.title = title;
        this.activePad.content = contentSnapshot;
      }

      if (this.appConfig.sync.folderPath) {
        this.tauri
          .mirrorPadToFolder(
            this.appConfig.sync.folderPath,
            targetId,
            title,
            contentSnapshot,
            this.appConfig.sync.extension
          )
          .catch(() => {});
      }
    } catch (err) {
      console.error(err);
    }
  }

  async loadBinItems() {
    try {
      const pads = await this.tauri.getBinPads();

      this.binItems = pads.map((p: Pad) => ({
        id: p.id,
        type: "pad" as const,
        content: this.getPadTabTitle(p),
        timestamp: p.updated_at,
      })).sort(
        (a: BinItem, b: BinItem) =>
          new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
      );

      if (this.binItems.length > 0 && this.selectedBinItemId === null) {
        this.selectedBinItemId = {
          id: this.binItems[0].id,
          type: "pad",
        };
      }
    } catch (err) {
      console.error(err);
    }
  }

  async restoreItem(item: { id: number; type: "pad" }) {
    try {
      if (item.type === "pad") {
        await this.tauri.restoreBinItem(item.id);
      }
      this.selectedBinItemId = null;
      this.isConfirmingRestoreId = null;
      await this.loadBinItems();
      await this.loadPads();

      // Automatically open the restored pad as a tab and focus it
      if (item.type === "pad") {
        await this.openTab(item.id);
        this.showBin = false; // Redirect user to the editor
      }
    } catch (err) {
      console.error(err);
    }
  }

  async permanentDeleteItem(item: { id: number; type: "pad" }) {
    try {
      if (item.type === "pad") {
        await this.tauri.deletePermanently(item.id);
      }
      this.selectedBinItemId = null;
      this.isConfirmingBinDeleteId = null;
      await this.loadBinItems();
    } catch (err) {
      console.error(err);
    }
  }

  async clearBin() {
    try {
      await this.tauri.clearBin();
      this.selectedBinItemId = null;
      this.isConfirmingClearAll = false;
      await this.loadBinItems();
    } catch (err) {
      console.error(err);
    }
  }

  startWindowDrag(event: MouseEvent) {
    if (event.button === 0) {
      const target = event.target as HTMLElement;
      if (!target.closest('button') && !target.closest('input') && !target.closest('.no-drag')) {
        this.tauri.startDragging().catch(err => console.error("Dragging failed:", err));
      }
    }
  }

  async minimize() {
    await this.tauri.minimizeWindow();
  }
  async maximize() {
    try {
      await this.tauri.toggleMaximize();
    } catch (err) {
      console.error(err);
    }
  }
  async close() {
    await this.tauri.closeWindow();
  }

  async uploadFont() {
    try {
      const selected = await this.tauri.openDialog({
        multiple: false,
        filters: [{
          name: 'Font',
          extensions: ['ttf', 'otf', 'woff2']
        }]
      });

      console.log('File dialog result:', selected);

      if (!selected) return;

      const filePath = typeof selected === 'string' ? selected : String(selected);
      console.log('Selected file path:', filePath);

      const fileName = getFileBasename(filePath, '');
      const name = fileName.replace(/\.(ttf|otf|woff2)$/i, '') || 'CustomFont';
      console.log('Font name:', name);

      const result = await this.tauri.uploadCustomFont(name, filePath);
      console.log('Upload result:', result);

      await this.loadCustomFonts();

      // Auto-select the newly added font
      this.setFont(name);
      this.showFontSettings = false;
      this.showToast(`Font "${name}" added`, 'success');
      document.fonts.ready.then(() => {
        if (this.cmEditorView) {
          this.cmEditorView.requestMeasure();
        }
      });
    } catch (err) {
      console.error('Failed to upload font:', err);
      this.showToast('Failed to upload custom font', 'error');
    }
  }

  async loadCustomFonts() {
    try {
      const fonts = await this.tauri.getCustomFonts();
      console.log('Custom fonts from backend:', fonts);

      // Remove existing custom fonts from list to avoid duplicates
      this.availableFonts = this.availableFonts.filter(f => !f.isCustom);

      if (!fonts || fonts.length === 0) {
        localStorage.removeItem('customFontsCache');
        return;
      }

      const fontCache: Record<string, string> = {};

      for (const font of fonts) {
        // Rust tuples serialize as arrays: [name, path]
        const name = font[0] || font.name;
        const path = font[1] || font.path;
        if (!name || !path) continue;

        const familyName = `Custom-${name}`;
        const assetUrl = this.tauri.convertAssetUrl(path);
        console.log('Loading font:', name, 'from:', assetUrl);

        fontCache[familyName] = assetUrl;

        // Dedicated style injection for guaranteed WebKitGTK / browser font engine rendering
        const styleId = `custom-font-style-${name}`;
        let styleEl = document.getElementById(styleId);
        if (!styleEl) {
          styleEl = document.createElement('style');
          styleEl.id = styleId;
          document.head.appendChild(styleEl);
        }
        styleEl.textContent = `@font-face { font-family: "${familyName}"; src: url("${assetUrl}"); font-display: swap; }`;

        try {
          // Register @font-face dynamically in FontFaceSet
          const fontFace = new FontFace(familyName, `url("${assetUrl}")`);
          await fontFace.load();
          (document.fonts as any).add(fontFace);
          console.log('Font loaded successfully:', familyName);
        } catch (fontErr) {
          console.warn('FontFace load note:', fontErr);
        }

        this.availableFonts.push({
          name: name,
          family: `"${familyName}", monospace`,
          isCustom: true
        });
      }

      // Cache custom fonts to immediately load them on next startup before Tauri initializes
      localStorage.setItem('customFontsCache', JSON.stringify(fontCache));

    } catch (err) {
      console.error('Failed to load custom fonts:', err);
    }
  }

  async deleteCustomFont(fontName: string, event: MouseEvent) {
    event.stopPropagation();
    try {
      await this.tauri.deleteCustomFont(fontName);

      const styleEl = document.getElementById(`custom-font-style-${fontName}`);
      if (styleEl) styleEl.remove();

      // If the deleted font was selected, switch to default
      if (this.selectedFont === fontName) {
        this.setFont('Cascadia Code');
      }

      await this.loadCustomFonts();
    } catch (err) {
      console.error('Failed to delete font:', err);
    }
  }

  toggleSpellCheck() {
    this.spellCheckEnabled = !this.spellCheckEnabled;
    localStorage.setItem('spellcheck', String(this.spellCheckEnabled));
  }

  // ================= FIND & REPLACE LOGIC =================

  toggleFindReplace() {
    this.showFindReplace = !this.showFindReplace;
    if (this.showFindReplace) {
      setTimeout(() => {
        this.findInputRef?.nativeElement.focus();
        if (this.selectedPadText) {
          this.searchTerm = this.selectedPadText;
        }
        this.updateFindMatches();
      });
    } else {
      this.closeFindReplace();
    }
  }

  closeFindReplace() {
    this.showFindReplace = false;
    this.clearHighlights();
    this.triggerPadEditorFocus();
  }

  onSearchInput() {
    this.updateFindMatches();
  }

  toggleMatchCase() {
    this.matchCase = !this.matchCase;
    this.updateFindMatches();
    setTimeout(() => this.findInputRef?.nativeElement.focus());
  }

  toggleWholeWord() {
    this.matchWholeWord = !this.matchWholeWord;
    this.updateFindMatches();
    setTimeout(() => this.findInputRef?.nativeElement.focus());
  }

  updateFindMatches() {
    this.findMatches = [];
    if (!this.searchTerm || !this.cmEditorView) {
      this.currentFindIndex = 0;
      return;
    }

    const docText = this.cmEditorView.state.doc.toString();
    const query = this.matchCase ? this.searchTerm : this.searchTerm.toLowerCase();
    const target = this.matchCase ? docText : docText.toLowerCase();

    let pos = 0;
    while (pos < target.length) {
      const idx = target.indexOf(query, pos);
      if (idx === -1) break;

      if (this.matchWholeWord) {
        const prevChar = idx > 0 ? target[idx - 1] : ' ';
        const nextChar = idx + query.length < target.length ? target[idx + query.length] : ' ';
        const isWordBoundary = /\W/.test(prevChar) && /\W/.test(nextChar);
        if (!isWordBoundary) {
          pos = idx + query.length;
          continue;
        }
      }

      this.findMatches.push({ start: idx, end: idx + query.length });
      pos = idx + query.length;
    }

    if (this.findMatches.length > 0) {
      if (this.currentFindIndex >= this.findMatches.length) {
        this.currentFindIndex = 0;
      }
      this.scrollToMatch();
    } else {
      this.currentFindIndex = 0;
    }
  }

  nextMatch() {
    if (this.findMatches.length > 0) {
      this.currentFindIndex = (this.currentFindIndex + 1) % this.findMatches.length;
      this.scrollToMatch();
      this.findInputRef?.nativeElement.focus();
    }
  }

  prevMatch() {
    if (this.findMatches.length > 0) {
      this.currentFindIndex = (this.currentFindIndex - 1 + this.findMatches.length) % this.findMatches.length;
      this.scrollToMatch();
      this.findInputRef?.nativeElement.focus();
    }
  }

  scrollToMatch() {
    if (!this.cmEditorView || this.findMatches.length === 0) return;
    const match = this.findMatches[this.currentFindIndex];
    if (!match) return;

    this.cmEditorView.dispatch({
      selection: { anchor: match.start, head: match.end },
      scrollIntoView: true
    });
  }

  replaceMatch() {
    if (!this.cmEditorView || this.findMatches.length === 0) return;
    const match = this.findMatches[this.currentFindIndex];
    if (!match) return;

    this.cmEditorView.dispatch({
      changes: { from: match.start, to: match.end, insert: this.replaceTerm },
      selection: { anchor: match.start, head: match.start + this.replaceTerm.length },
      scrollIntoView: true
    });

    const oldIndex = this.currentFindIndex;
    this.updateFindMatches();
    if (this.findMatches.length > 0) {
      this.currentFindIndex = Math.min(oldIndex, this.findMatches.length - 1);
      this.scrollToMatch();
    }
  }

  replaceAllMatches() {
    if (!this.cmEditorView || this.findMatches.length === 0) return;

    const changes = this.findMatches.map(m => ({
      from: m.start,
      to: m.end,
      insert: this.replaceTerm
    }));

    this.cmEditorView.dispatch({ changes });
    this.updateFindMatches();
  }

  toggleVersionHistory() {
    this.showVersionHistory = !this.showVersionHistory;
    if (this.showVersionHistory) {
      this.showSettings = false;
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      this.previewingVersion = null;
      this.selectedVersionId = null;
      this.showVersionDiff = false;
      this.editingLabelId = null;
      if (this.activeTabId) {
        this.loadVersions(this.activeTabId).then(() => {
          if (this.padVersions.length > 0 && !this.selectedVersionId) {
            this.selectVersion(this.padVersions[0]);
          }
        });
      }
    } else {
      this.triggerPadEditorFocus();
    }
  }

  closeVersionHistory() {
    this.showVersionHistory = false;
    this.previewingVersion = null;
    this.selectedVersionId = null;
    this.showVersionDiff = false;
    this.editingLabelId = null;
    this.triggerPadEditorFocus();
  }

  async loadVersions(padId: number) {
    try {
      this.padVersions = await this.tauri.getPadVersions(padId);
    } catch (err) {
      console.error('Failed to load versions:', err);
      this.padVersions = [];
    }
  }

  private scheduleVersionSave() {
    if (this.versionSaveTimer) clearTimeout(this.versionSaveTimer);
    this.versionSaveTimer = setTimeout(() => {
      this.autoSaveVersion();
    }, this.versionAutoSaveInterval);
  }

  private async autoSaveVersion() {
    if (!this.activePad || !this.appConfig.history.enabled) return;
    const plainText = this.padText || '';
    if (!plainText.trim()) return;
    // Skip if content hasn't changed from last version save
    if (plainText === this.lastVersionContent) return;

    try {
      const result = await this.tauri.savePadVersion(this.activePad.id, plainText, null, this.versionRetention);
      if (result !== -1) {
        this.lastVersionContent = plainText;
        // Refresh if panel is open
        if (this.showVersionHistory && this.activeTabId) {
          this.loadVersions(this.activeTabId);
        }
      }
    } catch (err) {
      console.error('Failed to save version:', err);
    }
  }

  async createCheckpoint() {
    if (!this.activePad) return;
    const plainText = this.padText || '';
    if (!plainText.trim()) return;

    try {
      const savedId = await this.tauri.savePadVersion(this.activePad.id, plainText, 'Checkpoint', this.versionRetention);
      this.lastVersionContent = plainText;
      if (this.activeTabId) {
        await this.loadVersions(this.activeTabId);
        if (savedId && savedId !== -1) {
          const matched = this.padVersions.find(v => v.id === savedId);
          if (matched) {
            this.selectVersion(matched);
          } else if (this.padVersions.length > 0) {
            this.selectVersion(this.padVersions[0]);
          }
        } else if (this.padVersions.length > 0) {
          this.selectVersion(this.padVersions[0]);
        }
      }
      this.showToast('Checkpoint saved', 'success');
    } catch (err) {
      console.error('Failed to create checkpoint:', err);
      this.showToast('Failed to create checkpoint', 'error');
    }
  }

  selectVersion(version: PadVersion) {
    this.selectedVersionId = version.id;
    this.previewingVersion = version;
    this.showVersionDiff = false;
  }

  async restoreVersion(version: PadVersion) {
    if (!this.activePad) return;
    const cleanText = this.getCleanPlainText(version.content || '');

    this.updateCodeMirrorEditorContent(cleanText);
    this.padContent = cleanText;
    this.padText = cleanText;
    this.lastVersionContent = cleanText;
    this.onPadContentChange();

    // Mark as dirty
    const pad = this.pads.find(p => p.id === this.activeTabId);
    if (pad) pad.isDirty = true;
    if (this.activePad) this.activePad.isDirty = true;

    this.previewingVersion = null;
    this.selectedVersionId = null;
    this.closeVersionHistory();
  }

  showDiff(version: PadVersion) {
    const versionText = this.getCleanPlainText(version.content || '');
    const currentText = this.padText || '';
    this.versionDiffLines = this.computeDiff(versionText, currentText);
    this.showVersionDiff = true;
  }

  closeDiff() {
    this.showVersionDiff = false;
    this.versionDiffLines = [];
  }

  private computeDiff(
    oldText: string,
    newText: string
  ): { type: 'same' | 'added' | 'removed'; text: string }[] {
    return computeLineDiff(oldText, newText);
  }

  async deleteVersion(version: PadVersion, event?: MouseEvent) {
    event?.stopPropagation();
    try {
      await this.tauri.deletePadVersion(version.id);
      if (this.selectedVersionId === version.id) {
        this.selectedVersionId = null;
        this.previewingVersion = null;
      }
      if (this.activeTabId) {
        await this.loadVersions(this.activeTabId);
      }
    } catch (err) {
      console.error('Failed to delete version:', err);
    }
  }

  startEditLabel(version: PadVersion, event?: MouseEvent) {
    event?.stopPropagation();
    this.editingLabelId = version.id;
    this.editingLabelText = version.label || 'Checkpoint';
    setTimeout(() => {
      const input = document.querySelector('.version-label-input') as HTMLInputElement;
      if (input) {
        input.focus();
        input.select();
      }
    }, 50);
  }

  async saveLabel(version: PadVersion) {
    if (this.editingLabelId !== version.id) return;
    try {
      const trimmed = this.editingLabelText.trim();
      const label = trimmed.length > 0 ? trimmed : 'Checkpoint';
      await this.tauri.updateVersionLabel(version.id, label);
      version.label = label;
      this.editingLabelId = null;
    } catch (err) {
      console.error('Failed to update label:', err);
    }
  }

  async removeCheckpoint(version: PadVersion, event: MouseEvent) {
    event.stopPropagation();
    try {
      await this.tauri.updateVersionLabel(version.id, null);
      version.label = null;
      if (this.editingLabelId === version.id) {
        this.editingLabelId = null;
      }
    } catch (err) {
      console.error('Failed to remove checkpoint:', err);
    }
  }

  cancelEditLabel() {
    this.editingLabelId = null;
    this.editingLabelText = '';
  }

  timeAgo(dateStr: string): string {
    return formatTimeAgo(dateStr);
  }

  getVersionPreviewLines(content: string): string {
    const lines = content.split('\n');
    const preview = lines.slice(0, 3).join('\n');
    return preview + (lines.length > 3 ? '...' : '');
  }

  // ================= KEYBOARD SHORTCUT SYSTEM =================

  loadShortcuts() {
    const saved = localStorage.getItem('bilet_shortcuts');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        this.shortcuts.forEach(s => {
          if (parsed[s.id]) {
            s.currentKeyStr = parsed[s.id];
          }
        });
      } catch (e) { }
    }
  }

  saveShortcuts() {
    const toSave: any = {};
    this.shortcuts.forEach(s => toSave[s.id] = s.currentKeyStr);
    localStorage.setItem('bilet_shortcuts', JSON.stringify(toSave));
  }

  matchShortcut(event: KeyboardEvent, shortcutId: string): boolean {
    const shortcut = this.shortcuts.find(s => s.id === shortcutId);
    if (!shortcut || !shortcut.currentKeyStr || !shortcut.currentKeyStr.trim()) return false;
    return this.isKeyMatch(event, shortcut.currentKeyStr);
  }

  private isKeyMatch(event: KeyboardEvent, keyStr: string): boolean {
    const parts = keyStr.toLowerCase().split('+').map(p => p.trim());
    const needsCtrl = parts.includes('ctrl') || parts.includes('control');
    const needsShift = parts.includes('shift');
    const needsAlt = parts.includes('alt');
    const needsMeta = parts.includes('meta') || parts.includes('cmd');

    const keyPart = parts.find(p => !['ctrl', 'shift', 'alt', 'meta', 'control', 'cmd'].includes(p));

    if (event.ctrlKey !== needsCtrl) return false;
    if (event.shiftKey !== needsShift) return false;
    if (event.altKey !== needsAlt) return false;
    if (event.metaKey !== needsMeta) return false;

    if (!keyPart) return true;

    const eventKey = event.key.toLowerCase();
    const eventCode = event.code.toLowerCase();

    if (keyPart === 'space' && eventCode === 'space') return true;
    if (keyPart === 'esc' && eventKey === 'escape') return true;
    if (keyPart === 'up' && eventKey === 'arrowup') return true;
    if (keyPart === 'down' && eventKey === 'arrowdown') return true;
    if (keyPart === 'plus' && (eventKey === '+' || eventKey === '=')) return true;

    return eventKey === keyPart;
  }

  get shortcutCategories(): string[] {
    const cats = Array.from(new Set(this.shortcuts.map(s => s.category)));
    return cats.filter(c => this.getShortcutsByCategory(c).length > 0);
  }

  getShortcutsByCategory(cat: string): AppShortcut[] {
    const search = this.shortcutSearchTerm.toLowerCase();
    return this.shortcuts.filter(s => s.category === cat &&
      (s.label.toLowerCase().includes(search) || s.currentKeyStr.toLowerCase().includes(search)));
  }

  startEditShortcut(sc: AppShortcut) {
    this.editingShortcutId = sc.id;
    this.capturedKeyString = sc.currentKeyStr;
  }

  cancelEditShortcut() {
    this.editingShortcutId = null;
    this.capturedKeyString = '';
  }

  captureShortcut(event: KeyboardEvent, sc: AppShortcut) {
    if (this.shortcutConflictMessage) {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Enter" || event.key === "Escape") {
        this.shortcutConflictMessage = null;
      }
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    const key = event.key;
    if (key === 'Escape') {
      this.cancelEditShortcut();
      return;
    }

    if (['Control', 'Shift', 'Alt', 'Meta'].includes(key)) {
      return;
    }

    const parts = [];
    if (event.ctrlKey) parts.push('Ctrl');
    if (event.altKey) parts.push('Alt');
    if (event.shiftKey) parts.push('Shift');
    if (event.metaKey) parts.push('Meta');

    let keyName = key.length === 1 ? key.toUpperCase() : key;
    if (event.code === 'Space') keyName = 'Space';
    if (keyName === 'ArrowUp') keyName = 'Up';
    if (keyName === 'ArrowDown') keyName = 'Down';

    parts.push(keyName);
    const newKeyStr = parts.join(' + ');

    const conflict = this.shortcuts.find(s => s.id !== sc.id && s.currentKeyStr === newKeyStr);
    if (conflict) {
      this.shortcutConflictMessage = `Shortcut "${newKeyStr}" is already assigned to "${conflict.label}".`;
      return;
    }

    sc.currentKeyStr = newKeyStr;
    this.saveShortcuts();
    this.editingShortcutId = null;
  }

  resetAllShortcuts() {
    this.isConfirmingResetShortcuts = true;
  }

  confirmResetAllShortcuts() {
    this.shortcuts.forEach(s => s.currentKeyStr = s.defaultKeyStr);
    this.saveShortcuts();
    this.isConfirmingResetShortcuts = false;
  }

}
