// confirm() and alert() that also work in the desktop app, where the window has no built-in dialogs.
import { isApp } from './backend';

export async function ask(message: string): Promise<boolean> {
  if (!isApp()) return confirm(message);
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<boolean>('ask_dialog', { message });
}

export async function tell(message: string): Promise<void> {
  if (!isApp()) return alert(message);
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('message_dialog', { message });
}
