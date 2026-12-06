// Updates for the desktop app: GitHub Releases, checked and installed by the Tauri updater
// (src-tauri/src/lib.rs). The browser and server versions update with git instead.
import { create } from 'zustand';
import { isApp } from './backend';

export interface UpdateInfo {
  version: string;
  notes: string | null;
}

interface UpdateState {
  available: UpdateInfo | null;
  checking: boolean;
  installing: boolean;
  error: string | null;
  checkedAt: number;
}

export const useUpdate = create<UpdateState>(() => ({ available: null, checking: false, installing: false, error: null, checkedAt: 0 }));

async function invoke<T>(cmd: string): Promise<T> {
  const core = await import('@tauri-apps/api/core');
  return core.invoke<T>(cmd);
}

export async function checkForUpdate(): Promise<UpdateInfo | null> {
  if (!isApp()) return null;
  useUpdate.setState({ checking: true, error: null });
  try {
    const available = await invoke<UpdateInfo | null>('update_check');
    useUpdate.setState({ available, checking: false, checkedAt: Date.now() });
    return available;
  } catch (e) {
    useUpdate.setState({ checking: false, error: String(e), checkedAt: Date.now() });
    return null;
  }
}

/** Downloads and installs the update, then restarts the app. Resolves only if it failed. */
export async function installUpdate(beforeRestart: () => Promise<void>) {
  useUpdate.setState({ installing: true, error: null });
  try {
    await beforeRestart();
    await invoke('update_install');
  } catch (e) {
    useUpdate.setState({ installing: false, error: String(e) });
  }
}

/** Checks now and every few hours. */
export function watchForUpdates() {
  if (!isApp()) return;
  void checkForUpdate();
  setInterval(() => void checkForUpdate(), 4 * 3600_000);
}
