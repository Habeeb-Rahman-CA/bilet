export interface ThemeColorOverrides {
  // Core
  background: string | null;
  foreground: string | null;
  accent: string | null;
  border: string | null;
  hover: string | null;
  selection: string | null;
  selectionText: string | null;
  selectionMatch: string | null;
  scrollbarThumb: string | null;
  scrollbarTrack: string | null;

  // Titlebar / Top Bar
  titlebarBg: string | null;
  titlebarText: string | null;
  titlebarBorder: string | null;

  // Tab Bar
  tabBarBg: string | null;
  tabBg: string | null;
  tabActiveBg: string | null;
  tabText: string | null;
  tabActiveText: string | null;
  tabBorder: string | null;
  dirtyIndicator: string | null;

  // Editor & Gutter
  editorBg: string | null;
  editorText: string | null;
  gutterBg: string | null;
  gutterText: string | null;
  activeLineBg: string | null;
  activeLineGutterText: string | null;
  cursorColor: string | null;

  // Status Bar
  statusBarBg: string | null;
  statusBarText: string | null;
  statusBarBorder: string | null;

  // Modals, Drawers & Dialogs
  modalBg: string | null;
  modalText: string | null;
  modalBorder: string | null;
  modalBackdrop: string | null;
  drawerBg: string | null;
  inputBg: string | null;
  inputBorder: string | null;
  buttonPrimaryBg: string | null;
  buttonPrimaryText: string | null;
  buttonSecondaryBg: string | null;
  buttonSecondaryText: string | null;
  dangerColor: string | null;
  successColor: string | null;
}

export interface UserShellCommand {
  name: string;
  cmd: string;
  input: 'selection' | 'document' | 'none';
  output: 'replace' | 'new_tab' | 'toast' | 'none';
  shortcut?: string | null;
  ex?: string | null;
}

export interface BiletConfig {
  theme: {
    mode: 'dark' | 'light' | 'system';
    animationSpeed: 'normal' | 'reduced' | 'none';
    externalTheme: string | null;
    externalColorFile: string | null;
    userCss: boolean;
    layout: {
      titlebarHeightPx: number;
      statusBarHeightPx: number;
      modalRadiusPx: number;
      editorPaddingX: number;
      editorPaddingY: number;
    };
    colors: {
      dark: ThemeColorOverrides;
      light: ThemeColorOverrides;
    };
  };
  typography: {
    fontFamily: string;
    fontSize: number;
    lineHeight: number;
    tabSize: number;
    letterSpacingPx: number;
    ligatures: boolean;
    fontFeatureSettings: string | null;
  };
  editor: {
    wordWrap: boolean;
    lineNumbers: boolean;
    relativeLineNumbers: boolean;
    highlightActiveLine: boolean;
    spellCheck: boolean;
    autoSaveDelayMs: number;
    placeholder: string;
  };
  vim: {
    enabled: boolean;
    escapeKey: 'esc' | 'jk' | 'jj';
    startInInsertMode: boolean;
    customMappings: {
      normal: Record<string, string>;
      insert: Record<string, string>;
      visual: Record<string, string>;
    };
  };
  ui: {
    showTitlebar: boolean;
    showTabBar: boolean;
    showStatusBar: boolean;
    showTitlebarActions: {
      pin: boolean;
      workspace: boolean;
      history: boolean;
      help: boolean;
      settings: boolean;
    };
    statusBar: {
      words: boolean;
      chars: boolean;
      lines: boolean;
      selection: boolean;
      historyButton: boolean;
    };
    skipSplashScreen: boolean;
  };
  window: {
    alwaysOnTop: boolean;
    minimizeToTray: boolean;
    launchAtStartup: boolean;
  };
  history: {
    enabled: boolean;
    autoSaveIntervalMs: number;
    retention: number;
  };
  sync: {
    folderPath: string | null;
    extension: 'md' | 'txt';
  };
  commands: UserShellCommand[];
  hooks: {
    onSave: string | null;
    onCreate: string | null;
    onArchive: string | null;
  };
  api: {
    enabled: boolean;
    port: number;
    token: string | null;
  };
  plugins: {
    enabled: boolean;
    disabled: string[];
  };
  shortcuts: Record<string, string | null>;
}

export const EMPTY_COLOR_OVERRIDES: ThemeColorOverrides = {
  background: null,
  foreground: null,
  accent: null,
  border: null,
  hover: null,
  selection: null,
  selectionText: null,
  selectionMatch: null,
  scrollbarThumb: null,
  scrollbarTrack: null,

  titlebarBg: null,
  titlebarText: null,
  titlebarBorder: null,

  tabBarBg: null,
  tabBg: null,
  tabActiveBg: null,
  tabText: null,
  tabActiveText: null,
  tabBorder: null,
  dirtyIndicator: null,

  editorBg: null,
  editorText: null,
  gutterBg: null,
  gutterText: null,
  activeLineBg: null,
  activeLineGutterText: null,
  cursorColor: null,

  statusBarBg: null,
  statusBarText: null,
  statusBarBorder: null,

  modalBg: null,
  modalText: null,
  modalBorder: null,
  modalBackdrop: null,
  drawerBg: null,
  inputBg: null,
  inputBorder: null,
  buttonPrimaryBg: null,
  buttonPrimaryText: null,
  buttonSecondaryBg: null,
  buttonSecondaryText: null,
  dangerColor: null,
  successColor: null,
};

export const DEFAULT_BILET_CONFIG: BiletConfig = {
  theme: {
    mode: 'system',
    animationSpeed: 'normal',
    externalTheme: null,
    externalColorFile: null,
    userCss: false,
    layout: {
      titlebarHeightPx: 42,
      statusBarHeightPx: 26,
      modalRadiusPx: 12,
      editorPaddingX: 24,
      editorPaddingY: 16,
    },
    colors: {
      dark: { ...EMPTY_COLOR_OVERRIDES },
      light: { ...EMPTY_COLOR_OVERRIDES },
    },
  },
  typography: {
    fontFamily: 'Cascadia Code',
    fontSize: 13,
    lineHeight: 1.7,
    tabSize: 2,
    letterSpacingPx: 0,
    ligatures: false,
    fontFeatureSettings: null,
  },
  editor: {
    wordWrap: true,
    lineNumbers: true,
    relativeLineNumbers: false,
    highlightActiveLine: false,
    spellCheck: false,
    autoSaveDelayMs: 500,
    placeholder: 'Start writing notes, thoughts, or code...',
  },
  vim: {
    enabled: false,
    escapeKey: 'esc',
    startInInsertMode: false,
    customMappings: {
      normal: {},
      insert: {},
      visual: {},
    },
  },
  ui: {
    showTitlebar: true,
    showTabBar: true,
    showStatusBar: true,
    showTitlebarActions: {
      pin: true,
      workspace: true,
      history: true,
      help: true,
      settings: true,
    },
    statusBar: {
      words: true,
      chars: true,
      lines: true,
      selection: true,
      historyButton: true,
    },
    skipSplashScreen: false,
  },
  window: {
    alwaysOnTop: false,
    minimizeToTray: true,
    launchAtStartup: false,
  },
  history: {
    enabled: true,
    autoSaveIntervalMs: 1000,
    retention: 50,
  },
  sync: {
    folderPath: null,
    extension: 'md',
  },
  commands: [],
  hooks: {
    onSave: null,
    onCreate: null,
    onArchive: null,
  },
  api: {
    enabled: false,
    port: 27184,
    token: null,
  },
  plugins: {
    enabled: false,
    disabled: [],
  },
  shortcuts: {},
};
