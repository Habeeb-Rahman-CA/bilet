import { Injectable } from '@angular/core';
import { TauriService } from './tauri.service';

export interface ParsedSnippet {
  name: string;
  prefix: string;
  body: string;
  description: string;
}

export interface PaletteCommand {
  id: string;
  label: string;
  category: string;
  hint?: string;
  run: () => void | Promise<void>;
}

export interface PluginStatusItem {
  id: string;
  text: string;
  title?: string;
  onClick?: () => void;
}

export interface BiletPluginHostHooks {
  version: string;
  getActiveNote: () => { id: number; title: string; content: string; file_path: string | null } | null;
  setActiveNote: (content: string) => void;
  createNote: (title: string, content: string) => Promise<void>;
  showToast: (msg: string, type?: 'info' | 'success' | 'error') => void;
  registerExCommand: (name: string, fn: () => void) => void;
}

@Injectable({
  providedIn: 'root',
})
export class IntegrationsService {
  snippets: ParsedSnippet[] = [];
  templates: string[] = [];
  pluginCommands: PaletteCommand[] = [];
  pluginStatusItems: PluginStatusItem[] = [];
  loadedPlugins: { id: string; name: string; version: string }[] = [];

  private listeners: Record<string, ((payload: any) => void)[]> = {};

  constructor(private tauri: TauriService) {}

  // ===== Templates =====

  async refreshTemplates(): Promise<string[]> {
    try {
      this.templates = await this.tauri.listTemplates();
    } catch {
      this.templates = [];
    }
    return this.templates;
  }

  async expandTemplate(raw: string, title = 'Untitled'): Promise<string> {
    const now = new Date();
    const date = now.toISOString().slice(0, 10);
    const time = now.toTimeString().slice(0, 5);
    const datetime = `${date} ${time}`;

    let clipboard = '';
    if (raw.includes('{{clipboard}}')) {
      try {
        clipboard = await navigator.clipboard.readText();
      } catch {
        clipboard = '';
      }
    }

    return raw
      .replace(/\{\{\s*date\s*\}\}/gi, date)
      .replace(/\{\{\s*time\s*\}\}/gi, time)
      .replace(/\{\{\s*datetime\s*\}\}/gi, datetime)
      .replace(/\{\{\s*title\s*\}\}/gi, title)
      .replace(/\{\{\s*clipboard\s*\}\}/gi, clipboard);
  }

  // ===== VS Code-Compatible Snippets =====

  async refreshSnippets(): Promise<ParsedSnippet[]> {
    const out: ParsedSnippet[] = [];
    try {
      const files = await this.tauri.loadSnippets();
      for (const file of files) {
        try {
          const parsed = JSON.parse(file.content);
          if (!parsed || typeof parsed !== 'object') continue;
          for (const [name, entry] of Object.entries<any>(parsed)) {
            if (!entry || typeof entry !== 'object') continue;
            const prefixes = Array.isArray(entry.prefix)
              ? entry.prefix
              : typeof entry.prefix === 'string'
                ? [entry.prefix]
                : [];
            const body = Array.isArray(entry.body)
              ? entry.body.join('\n')
              : typeof entry.body === 'string'
                ? entry.body
                : '';
            const description = typeof entry.description === 'string' ? entry.description : name;
            for (const prefix of prefixes) {
              if (typeof prefix === 'string' && prefix.trim()) {
                out.push({ name, prefix: prefix.trim(), body, description });
              }
            }
          }
        } catch {
          // Skip malformed snippet file
        }
      }
    } catch {
      // Ignore if snippets dir unavailable
    }
    this.snippets = out;
    return out;
  }

  expandSnippetBody(rawBody: string): { text: string; cursorOffset: number } {
    // Support VS Code tabstops: ${1:placeholder}, $1, $0
    let cursorOffset = -1;
    let result = '';
    let i = 0;
    while (i < rawBody.length) {
      if (rawBody[i] === '$') {
        const rest = rawBody.slice(i);
        const braced = /^\$\{(\d+):([^}]*)\}/.exec(rest);
        if (braced) {
          if (cursorOffset === -1) cursorOffset = result.length;
          result += braced[2];
          i += braced[0].length;
          continue;
        }
        const simple = /^\$(\d+)/.exec(rest);
        if (simple) {
          if (cursorOffset === -1 || simple[1] === '0') cursorOffset = result.length;
          i += simple[0].length;
          continue;
        }
      }
      result += rawBody[i];
      i++;
    }
    return { text: result, cursorOffset: cursorOffset === -1 ? result.length : cursorOffset };
  }

  // ===== Lightweight JS Plugin System =====

  emit(event: 'save' | 'tab-change' | 'create', payload: any) {
    const list = this.listeners[event];
    if (!list) return;
    for (const fn of list) {
      try {
        fn(payload);
      } catch (e) {
        console.error(`Plugin listener error (${event}):`, e);
      }
    }
  }

  async loadAndInitPlugins(
    enabled: boolean,
    disabledIds: string[],
    host: BiletPluginHostHooks
  ): Promise<void> {
    this.pluginCommands = [];
    this.pluginStatusItems = [];
    this.loadedPlugins = [];
    this.listeners = {};

    if (!enabled) {
      delete (window as any).BiletAPI;
      return;
    }

    const api = {
      version: host.version,
      getActiveNote: () => host.getActiveNote(),
      setActiveNote: (content: string) => host.setActiveNote(content),
      createNote: (title: string, content: string) => host.createNote(title, content),
      showToast: (msg: string, type?: 'info' | 'success' | 'error') => host.showToast(msg, type),
      registerCommand: (cmd: { id: string; label: string; run: () => void | Promise<void> }) => {
        if (!cmd?.id || !cmd?.label || typeof cmd.run !== 'function') return;
        this.pluginCommands.push({
          id: `plugin:${cmd.id}`,
          label: cmd.label,
          category: 'Plugin',
          run: cmd.run,
        });
      },
      registerExCommand: (name: string, fn: () => void) => {
        if (name && typeof fn === 'function') host.registerExCommand(name, fn);
      },
      addStatusBarItem: (item: PluginStatusItem) => {
        if (!item?.id) return;
        const idx = this.pluginStatusItems.findIndex((i) => i.id === item.id);
        if (idx >= 0) this.pluginStatusItems[idx] = item;
        else this.pluginStatusItems.push(item);
      },
      on: (event: 'save' | 'tab-change' | 'create', fn: (payload: any) => void) => {
        if (typeof fn !== 'function') return;
        if (!this.listeners[event]) this.listeners[event] = [];
        this.listeners[event].push(fn);
      },
    };

    (window as any).BiletAPI = api;

    try {
      const pkgs = await this.tauri.loadPlugins();
      for (const pkg of pkgs) {
        if (disabledIds.includes(pkg.id)) continue;
        try {
          const wrapped = `(function(BiletAPI){\n${pkg.code}\n})(window.BiletAPI);`;
          const blob = new Blob([wrapped], { type: 'text/javascript' });
          const url = URL.createObjectURL(blob);
          await new Promise<void>((resolve, reject) => {
            const script = document.createElement('script');
            script.src = url;
            script.onload = () => {
              URL.revokeObjectURL(url);
              script.remove();
              resolve();
            };
            script.onerror = (ev) => {
              URL.revokeObjectURL(url);
              script.remove();
              reject(ev);
            };
            document.head.appendChild(script);
          });
          this.loadedPlugins.push({ id: pkg.id, name: pkg.name, version: pkg.version });
        } catch (err) {
          console.error(`Failed to initialize plugin "${pkg.id}":`, err);
          host.showToast(`Plugin "${pkg.name}" failed to load`, 'error');
        }
      }
    } catch (e) {
      console.warn('Could not load plugins:', e);
    }
  }
}
