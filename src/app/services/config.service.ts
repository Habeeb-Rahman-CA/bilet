import { Injectable } from '@angular/core';
import { TauriService } from './tauri.service';
import {
  BiletConfig,
  DEFAULT_BILET_CONFIG,
  EMPTY_COLOR_OVERRIDES,
  ThemeColorOverrides,
} from '../models/config.models';

export interface ConfigValidationResult {
  valid: boolean;
  error: string | null;
  config?: BiletConfig;
}

@Injectable({
  providedIn: 'root',
})
export class ConfigService {
  constructor(private tauri: TauriService) {}

  cloneDefaults(): BiletConfig {
    return JSON.parse(JSON.stringify(DEFAULT_BILET_CONFIG));
  }

  private clamp(val: unknown, min: number, max: number, fallback: number): number {
    const n = Number(val);
    if (Number.isNaN(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  private mergeColors(raw: any): ThemeColorOverrides {
    const out: ThemeColorOverrides = { ...EMPTY_COLOR_OVERRIDES };
    if (!raw || typeof raw !== 'object') return out;
    for (const key of Object.keys(EMPTY_COLOR_OVERRIDES) as (keyof ThemeColorOverrides)[]) {
      const v = raw[key];
      out[key] = typeof v === 'string' && v.trim().length > 0 ? v.trim() : null;
    }
    return out;
  }

  private mergeStringMap(raw: any): Record<string, string> {
    const out: Record<string, string> = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const [k, v] of Object.entries(raw)) {
      if (typeof v === 'string' && k.trim().length > 0) {
        out[k] = v;
      }
    }
    return out;
  }

  mergeWithDefaults(raw: any): BiletConfig {
    const def = this.cloneDefaults();
    if (!raw || typeof raw !== 'object') return def;

    const mode = raw.theme?.mode;
    const anim = raw.theme?.animationSpeed;
    const escKey = raw.vim?.escapeKey;

    const shortcuts: Record<string, string | null> = {};
    if (raw.shortcuts && typeof raw.shortcuts === 'object' && !Array.isArray(raw.shortcuts)) {
      for (const [k, v] of Object.entries(raw.shortcuts)) {
        if (v === null || typeof v === 'string') {
          shortcuts[k] = v;
        }
      }
    }

    return {
      theme: {
        mode: mode === 'dark' || mode === 'light' || mode === 'system' ? mode : def.theme.mode,
        animationSpeed:
          anim === 'normal' || anim === 'reduced' || anim === 'none'
            ? anim
            : def.theme.animationSpeed,
        externalTheme:
          typeof raw.theme?.externalTheme === 'string' && raw.theme.externalTheme.trim()
            ? raw.theme.externalTheme.trim()
            : null,
        externalColorFile:
          typeof raw.theme?.externalColorFile === 'string' && raw.theme.externalColorFile.trim()
            ? raw.theme.externalColorFile.trim()
            : null,
        userCss: typeof raw.theme?.userCss === 'boolean' ? raw.theme.userCss : def.theme.userCss,
        layout: {
          titlebarHeightPx: this.clamp(raw.theme?.layout?.titlebarHeightPx, 28, 72, def.theme.layout.titlebarHeightPx),
          statusBarHeightPx: this.clamp(raw.theme?.layout?.statusBarHeightPx, 18, 48, def.theme.layout.statusBarHeightPx),
          modalRadiusPx: this.clamp(raw.theme?.layout?.modalRadiusPx, 0, 28, def.theme.layout.modalRadiusPx),
          editorPaddingX: this.clamp(raw.theme?.layout?.editorPaddingX, 4, 96, def.theme.layout.editorPaddingX),
          editorPaddingY: this.clamp(raw.theme?.layout?.editorPaddingY, 4, 64, def.theme.layout.editorPaddingY),
        },
        colors: {
          dark: this.mergeColors(raw.theme?.colors?.dark),
          light: this.mergeColors(raw.theme?.colors?.light),
        },
      },
      typography: {
        fontFamily:
          typeof raw.typography?.fontFamily === 'string' && raw.typography.fontFamily.trim()
            ? raw.typography.fontFamily.trim()
            : def.typography.fontFamily,
        fontSize: this.clamp(raw.typography?.fontSize, 10, 32, def.typography.fontSize),
        lineHeight: this.clamp(raw.typography?.lineHeight, 1.1, 2.6, def.typography.lineHeight),
        tabSize: this.clamp(raw.typography?.tabSize, 1, 8, def.typography.tabSize),
        letterSpacingPx: this.clamp(raw.typography?.letterSpacingPx, -1, 4, def.typography.letterSpacingPx),
        ligatures:
          typeof raw.typography?.ligatures === 'boolean'
            ? raw.typography.ligatures
            : def.typography.ligatures,
        fontFeatureSettings:
          typeof raw.typography?.fontFeatureSettings === 'string' &&
          raw.typography.fontFeatureSettings.trim()
            ? raw.typography.fontFeatureSettings.trim()
            : null,
      },
      editor: {
        wordWrap: typeof raw.editor?.wordWrap === 'boolean' ? raw.editor.wordWrap : def.editor.wordWrap,
        lineNumbers: typeof raw.editor?.lineNumbers === 'boolean' ? raw.editor.lineNumbers : def.editor.lineNumbers,
        relativeLineNumbers:
          typeof raw.editor?.relativeLineNumbers === 'boolean'
            ? raw.editor.relativeLineNumbers
            : def.editor.relativeLineNumbers,
        highlightActiveLine:
          typeof raw.editor?.highlightActiveLine === 'boolean'
            ? raw.editor.highlightActiveLine
            : def.editor.highlightActiveLine,
        spellCheck: typeof raw.editor?.spellCheck === 'boolean' ? raw.editor.spellCheck : def.editor.spellCheck,
        autoSaveDelayMs: this.clamp(raw.editor?.autoSaveDelayMs, 100, 10000, def.editor.autoSaveDelayMs),
        placeholder:
          typeof raw.editor?.placeholder === 'string' ? raw.editor.placeholder : def.editor.placeholder,
      },
      vim: {
        enabled: typeof raw.vim?.enabled === 'boolean' ? raw.vim.enabled : def.vim.enabled,
        escapeKey: escKey === 'esc' || escKey === 'jk' || escKey === 'jj' ? escKey : def.vim.escapeKey,
        startInInsertMode:
          typeof raw.vim?.startInInsertMode === 'boolean'
            ? raw.vim.startInInsertMode
            : def.vim.startInInsertMode,
        customMappings: {
          normal: this.mergeStringMap(raw.vim?.customMappings?.normal),
          insert: this.mergeStringMap(raw.vim?.customMappings?.insert),
          visual: this.mergeStringMap(raw.vim?.customMappings?.visual),
        },
      },
      ui: {
        showTitlebar: typeof raw.ui?.showTitlebar === 'boolean' ? raw.ui.showTitlebar : def.ui.showTitlebar,
        showTabBar: typeof raw.ui?.showTabBar === 'boolean' ? raw.ui.showTabBar : def.ui.showTabBar,
        showStatusBar: typeof raw.ui?.showStatusBar === 'boolean' ? raw.ui.showStatusBar : def.ui.showStatusBar,
        showTitlebarActions: {
          pin:
            typeof raw.ui?.showTitlebarActions?.pin === 'boolean'
              ? raw.ui.showTitlebarActions.pin
              : def.ui.showTitlebarActions.pin,
          workspace:
            typeof raw.ui?.showTitlebarActions?.workspace === 'boolean'
              ? raw.ui.showTitlebarActions.workspace
              : def.ui.showTitlebarActions.workspace,
          history:
            typeof raw.ui?.showTitlebarActions?.history === 'boolean'
              ? raw.ui.showTitlebarActions.history
              : def.ui.showTitlebarActions.history,
          help:
            typeof raw.ui?.showTitlebarActions?.help === 'boolean'
              ? raw.ui.showTitlebarActions.help
              : def.ui.showTitlebarActions.help,
          settings:
            typeof raw.ui?.showTitlebarActions?.settings === 'boolean'
              ? raw.ui.showTitlebarActions.settings
              : def.ui.showTitlebarActions.settings,
        },
        statusBar: {
          words: typeof raw.ui?.statusBar?.words === 'boolean' ? raw.ui.statusBar.words : def.ui.statusBar.words,
          chars: typeof raw.ui?.statusBar?.chars === 'boolean' ? raw.ui.statusBar.chars : def.ui.statusBar.chars,
          lines: typeof raw.ui?.statusBar?.lines === 'boolean' ? raw.ui.statusBar.lines : def.ui.statusBar.lines,
          selection:
            typeof raw.ui?.statusBar?.selection === 'boolean'
              ? raw.ui.statusBar.selection
              : def.ui.statusBar.selection,
          historyButton:
            typeof raw.ui?.statusBar?.historyButton === 'boolean'
              ? raw.ui.statusBar.historyButton
              : def.ui.statusBar.historyButton,
        },
        skipSplashScreen:
          typeof raw.ui?.skipSplashScreen === 'boolean'
            ? raw.ui.skipSplashScreen
            : def.ui.skipSplashScreen,
      },
      window: {
        alwaysOnTop:
          typeof raw.window?.alwaysOnTop === 'boolean' ? raw.window.alwaysOnTop : def.window.alwaysOnTop,
        minimizeToTray:
          typeof raw.window?.minimizeToTray === 'boolean'
            ? raw.window.minimizeToTray
            : def.window.minimizeToTray,
        launchAtStartup:
          typeof raw.window?.launchAtStartup === 'boolean'
            ? raw.window.launchAtStartup
            : def.window.launchAtStartup,
      },
      history: {
        enabled: typeof raw.history?.enabled === 'boolean' ? raw.history.enabled : def.history.enabled,
        autoSaveIntervalMs: this.clamp(
          raw.history?.autoSaveIntervalMs,
          250,
          60000,
          def.history.autoSaveIntervalMs
        ),
        retention: this.clamp(raw.history?.retention, 1, 500, def.history.retention),
      },
      sync: {
        folderPath:
          typeof raw.sync?.folderPath === 'string' && raw.sync.folderPath.trim()
            ? raw.sync.folderPath.trim()
            : null,
        extension: raw.sync?.extension === 'txt' ? 'txt' : 'md',
      },
      commands: Array.isArray(raw.commands)
        ? raw.commands
            .filter((c: any) => c && typeof c.name === 'string' && typeof c.cmd === 'string')
            .map((c: any) => ({
              name: c.name.trim(),
              cmd: c.cmd,
              input: c.input === 'selection' || c.input === 'document' ? c.input : 'none',
              output:
                c.output === 'replace' || c.output === 'new_tab' || c.output === 'toast'
                  ? c.output
                  : 'none',
              shortcut: typeof c.shortcut === 'string' && c.shortcut.trim() ? c.shortcut.trim() : null,
              ex: typeof c.ex === 'string' && c.ex.trim() ? c.ex.trim() : null,
            }))
        : [],
      hooks: {
        onSave: typeof raw.hooks?.onSave === 'string' && raw.hooks.onSave.trim() ? raw.hooks.onSave.trim() : null,
        onCreate:
          typeof raw.hooks?.onCreate === 'string' && raw.hooks.onCreate.trim() ? raw.hooks.onCreate.trim() : null,
        onArchive:
          typeof raw.hooks?.onArchive === 'string' && raw.hooks.onArchive.trim() ? raw.hooks.onArchive.trim() : null,
      },
      api: {
        enabled: raw.api?.enabled === true,
        port: this.clamp(raw.api?.port, 1024, 65535, def.api.port),
        token: typeof raw.api?.token === 'string' && raw.api.token.trim() ? raw.api.token.trim() : null,
      },
      plugins: {
        enabled: raw.plugins?.enabled === true,
        disabled: Array.isArray(raw.plugins?.disabled)
          ? raw.plugins.disabled.filter((x: any) => typeof x === 'string')
          : [],
      },
      shortcuts,
    };
  }

  parseAndValidate(jsonText: string): ConfigValidationResult {
    try {
      const parsed = JSON.parse(jsonText);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { valid: false, error: 'Root config must be a JSON object { ... }' };
      }
      return { valid: true, error: null, config: this.mergeWithDefaults(parsed) };
    } catch (e: any) {
      return { valid: false, error: e?.message || 'Invalid JSON syntax' };
    }
  }

  stringify(config: BiletConfig): string {
    return JSON.stringify(config, null, 2) + '\n';
  }

  private migrateFromLocalStorage(): BiletConfig {
    const cfg = this.cloneDefaults();
    const dm = localStorage.getItem('darkMode');
    if (dm === 'true') cfg.theme.mode = 'dark';
    else if (dm === 'false') cfg.theme.mode = 'light';

    const font = localStorage.getItem('selectedFont');
    if (font) cfg.typography.fontFamily = font;

    const fs = Number(localStorage.getItem('fontSize'));
    if (fs) cfg.typography.fontSize = this.clamp(fs, 10, 32, cfg.typography.fontSize);

    const lh = Number(localStorage.getItem('lineHeight'));
    if (lh) cfg.typography.lineHeight = this.clamp(lh, 1.1, 2.6, cfg.typography.lineHeight);

    if (localStorage.getItem('wordWrap') !== null) {
      cfg.editor.wordWrap = localStorage.getItem('wordWrap') !== 'false';
    }
    if (localStorage.getItem('showStatusBar') !== null) {
      cfg.ui.showStatusBar = localStorage.getItem('showStatusBar') !== 'false';
    }
    if (localStorage.getItem('isSticky') !== null) {
      cfg.window.alwaysOnTop = localStorage.getItem('isSticky') === 'true';
    }
    if (localStorage.getItem('minimizeToTray') !== null) {
      cfg.window.minimizeToTray = localStorage.getItem('minimizeToTray') !== 'false';
    }
    if (localStorage.getItem('skipSplashScreen') !== null) {
      cfg.ui.skipSplashScreen = localStorage.getItem('skipSplashScreen') === 'true';
    }
    const anim = localStorage.getItem('animationSpeed');
    if (anim === 'none' || anim === 'reduced' || anim === 'normal') {
      cfg.theme.animationSpeed = anim;
    }

    try {
      const vimRaw = localStorage.getItem('bilet_vim_config');
      if (vimRaw) {
        const v = JSON.parse(vimRaw);
        cfg.vim.enabled = v.enabled === true;
        cfg.editor.relativeLineNumbers = v.relativeLineNumbers === true;
        if (v.escapeKey === 'esc' || v.escapeKey === 'jk' || v.escapeKey === 'jj') {
          cfg.vim.escapeKey = v.escapeKey;
        }
        cfg.vim.startInInsertMode = v.startInInsertMode === true;
      }
    } catch { /* ignore */ }

    try {
      const scRaw = localStorage.getItem('bilet_shortcuts');
      if (scRaw) {
        const parsed = JSON.parse(scRaw);
        if (parsed && typeof parsed === 'object') {
          cfg.shortcuts = parsed;
        }
      }
    } catch { /* ignore */ }

    return cfg;
  }

  async load(): Promise<{ config: BiletConfig; rawText: string }> {
    try {
      const existing = await this.tauri.readConfig();
      if (existing) {
        const res = this.parseAndValidate(existing);
        if (res.valid && res.config) {
          return { config: res.config, rawText: existing };
        }
      }
    } catch (e) {
      console.warn('Could not read config.json from backend:', e);
    }

    const migrated = this.migrateFromLocalStorage();
    const rawText = this.stringify(migrated);
    try {
      await this.tauri.writeConfig(rawText);
    } catch (e) {
      console.warn('Could not write initial config.json:', e);
    }
    return { config: migrated, rawText };
  }

  async save(config: BiletConfig): Promise<string> {
    const text = this.stringify(config);
    await this.tauri.writeConfig(text);
    return text;
  }

  async saveRaw(jsonText: string): Promise<ConfigValidationResult> {
    const res = this.parseAndValidate(jsonText);
    if (!res.valid || !res.config) return res;
    await this.tauri.writeConfig(jsonText);
    return res;
  }
}
