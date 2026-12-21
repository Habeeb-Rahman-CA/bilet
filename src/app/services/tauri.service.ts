import { Injectable } from '@angular/core';
import { invoke, convertFileSrc } from '@tauri-apps/api/core';
import { listen, UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { enable, disable, isEnabled } from '@tauri-apps/plugin-autostart';
import { save, open } from '@tauri-apps/plugin-dialog';
import { openPath as openerOpenPath } from '@tauri-apps/plugin-opener';
import { check } from '@tauri-apps/plugin-updater';
import { AuthStatus, Pad, PadVersion, BinItem } from '../models/app.models';

@Injectable({
  providedIn: 'root'
})
export class TauriService {

  // --- Auth Commands ---
  async checkAuthStatus(): Promise<AuthStatus> {
    return await invoke<AuthStatus>("check_auth_status");
  }

  async unlockVault(password: string, persist: boolean = false): Promise<void> {
    await invoke("unlock_db", { password, persist });
  }

  async lockVault(): Promise<void> {
    await invoke("lock_vault");
  }

  async clearPersistentSession(): Promise<void> {
    await invoke("clear_persistent_session");
  }

  // --- Pad Commands ---
  async getPads(): Promise<Pad[]> {
    return await invoke<Pad[]>("get_pads");
  }

  async addPad(title: string, content: string): Promise<number> {
    return await invoke<number>("add_pad", { title, content });
  }

  async updatePad(id: number, title: string, content: string): Promise<void> {
    await invoke("update_pad", { id, title, content });
  }

  async deletePadToBin(id: number): Promise<void> {
    await invoke("delete_pad", { id });
  }

  async openPadTab(id: number): Promise<void> {
    await invoke("open_pad_tab", { id });
  }

  async closePadTab(id: number): Promise<void> {
    await invoke("close_pad_tab", { id });
  }

  async updatePadFilePath(id: number, filePath: string): Promise<void> {
    await invoke("update_pad_file_path", { id, file_path: filePath });
  }

  // --- Bin Commands ---
  async getBinPads(): Promise<Pad[]> {
    return await invoke<Pad[]>("get_bin_pads");
  }

  async restoreBinItem(id: number): Promise<void> {
    await invoke("restore_pad", { id });
  }

  async deletePermanently(id: number): Promise<void> {
    await invoke("permanent_delete_pad", { id });
  }

  async clearBin(): Promise<void> {
    await invoke("clear_pad_bin");
  }

  // --- Version Commands ---
  async getPadVersions(padId: number): Promise<PadVersion[]> {
    return await invoke<PadVersion[]>("get_pad_versions", { padId });
  }

  async savePadVersion(padId: number, content: string, label: string | null = null, retention: number = 50): Promise<number> {
    return await invoke<number>("save_pad_version", { padId, content, label, retention });
  }

  async updateVersionLabel(id: number, label: string | null): Promise<void> {
    await invoke("update_version_label", { id, label });
  }

  async deletePadVersion(id: number): Promise<void> {
    await invoke("delete_pad_version", { id });
  }

  // --- Local File Operations ---
  async saveFileToLocal(path: string, content: string): Promise<void> {
    await invoke("save_file_to_local", { path, content });
  }

  // --- Font Commands ---
  async getCustomFonts(): Promise<any[]> {
    return await invoke<any[]>('get_custom_fonts');
  }

  async uploadCustomFont(name: string, srcPath: string): Promise<any> {
    return await invoke('upload_custom_font', { name, srcPath });
  }

  async deleteCustomFont(name: string): Promise<void> {
    await invoke('delete_custom_font', { name });
  }

  async backupVault(destPath: string): Promise<void> {
    await invoke("backup_vault", { dest_path: destPath });
  }

  async changePassword(oldPassword: string, newPassword: string): Promise<void> {
    await invoke("change_password", { old_password: oldPassword, new_password: newPassword });
  }

  async clearAllVersionHistory(): Promise<string> {
    return await invoke<string>("clear_all_version_history");
  }

  async getAppDataDir(): Promise<string> {
    return await invoke<string>("get_app_data_dir");
  }

  // --- JSON Config Commands ---
  async readConfig(): Promise<string | null> {
    return await invoke<string | null>("read_config");
  }

  async writeConfig(content: string): Promise<string> {
    return await invoke<string>("write_config", { content });
  }

  async getConfigPath(): Promise<string> {
    return await invoke<string>("get_config_path");
  }

  async onConfigChanged(callback: (content: string) => void): Promise<UnlistenFn> {
    return await listen<string>("config-changed", (event) => {
      callback(event.payload);
    });
  }

  // --- External Theme, CSS, Font, CLI & Local File Integrations ---
  async listExternalThemes(): Promise<string[]> {
    return await invoke<string[]>("list_external_themes");
  }

  async readExternalTheme(name: string): Promise<string> {
    return await invoke<string>("read_external_theme", { name });
  }

  async readExternalFile(path: string): Promise<string> {
    return await invoke<string>("read_external_file", { path });
  }

  async readUserCss(): Promise<string | null> {
    return await invoke<string | null>("read_user_css");
  }

  async listSystemFonts(): Promise<string[]> {
    return await invoke<string[]>("list_system_fonts");
  }

  async takeStartupPayload(): Promise<{ title: string; content: string; file_path: string | null } | null> {
    return await invoke("take_startup_payload");
  }

  async mirrorPadToFolder(
    folderPath: string,
    id: number,
    title: string,
    content: string,
    extension: 'md' | 'txt' = 'md'
  ): Promise<void> {
    await invoke("mirror_pad_to_folder", {
      folder_path: folderPath,
      id,
      title,
      content,
      extension,
    });
  }

  // --- Shell Commands, Hooks, Templates, Snippets, Plugins, Local API & Import/Export ---
  async runUserCommand(
    cmd: string,
    stdinText?: string | null,
    envVars?: [string, string][]
  ): Promise<string> {
    return await invoke<string>("run_user_command", {
      cmd,
      stdin_text: stdinText ?? null,
      env_vars: envVars ?? null,
    });
  }

  async runLifecycleHook(cmd: string, envVars?: [string, string][]): Promise<void> {
    await invoke("run_lifecycle_hook", { cmd, env_vars: envVars ?? null });
  }

  async listTemplates(): Promise<string[]> {
    return await invoke<string[]>("list_templates");
  }

  async readTemplate(name: string): Promise<string> {
    return await invoke<string>("read_template", { name });
  }

  async loadSnippets(): Promise<{ name: string; content: string }[]> {
    return await invoke<{ name: string; content: string }[]>("load_snippets");
  }

  async loadPlugins(): Promise<{ id: string; name: string; version: string; description: string; code: string }[]> {
    return await invoke("load_plugins");
  }

  async configureLocalApi(enabled: boolean, port: number, token: string | null): Promise<string> {
    return await invoke<string>("configure_local_api", { enabled, port, token });
  }

  async onBiletUri(
    callback: (payload: { action: string; title?: string | null; content?: string | null; file?: string | null }) => void
  ): Promise<UnlistenFn> {
    return await listen("bilet-uri", (event: any) => {
      callback(event.payload);
    });
  }

  async importMarkdownFolder(srcDir: string): Promise<number> {
    return await invoke<number>("import_markdown_folder", { src_dir: srcDir });
  }

  async exportJsonBundle(destPath: string): Promise<number> {
    return await invoke<number>("export_json_bundle", { dest_path: destPath });
  }

  async importJsonBundle(srcPath: string): Promise<number> {
    return await invoke<number>("import_json_bundle", { src_path: srcPath });
  }

  async exportAllPads(destDir: string): Promise<string> {
    return await invoke<string>("export_all_pads", { dest_dir: destDir });
  }

  async openPath(path: string): Promise<void> {
    await openerOpenPath(path);
  }

  // --- Window Operations ---
  async startDragging(): Promise<void> {
    await getCurrentWindow().startDragging();
  }

  async minimizeWindow(): Promise<void> {
    await getCurrentWindow().minimize();
  }

  async toggleMaximize(): Promise<void> {
    await invoke("toggle_maximize");
  }

  async closeWindow(): Promise<void> {
    await getCurrentWindow().close();
  }

  async setAlwaysOnTop(isSticky: boolean): Promise<void> {
    await getCurrentWindow().setAlwaysOnTop(isSticky);
  }

  async setMinimizeToTray(value: boolean): Promise<void> {
    await invoke("set_minimize_to_tray", { value });
  }

  async checkForUpdates(): Promise<void> {
    const update = await check();
    if (update) {
      console.log(`Update available: ${update.version}`);
      await update.downloadAndInstall();
    } else {
      console.log("No updates available");
    }
  }

  getWindow() {
    return getCurrentWindow();
  }

  // --- Autostart Plugin ---
  async isAutostartEnabled(): Promise<boolean> {
    try {
      return await isEnabled();
    } catch {
      return false;
    }
  }

  async enableAutostart(): Promise<void> {
    await enable();
  }

  async disableAutostart(): Promise<void> {
    await disable();
  }

  // --- Dialog Plugin ---
  async openDialog(options: any): Promise<string | string[] | null> {
    return await open(options);
  }

  async saveDialog(options: any): Promise<string | null> {
    return await save(options);
  }

  // --- Utility ---
  convertAssetUrl(path: string): string {
    return convertFileSrc(path);
  }
}
