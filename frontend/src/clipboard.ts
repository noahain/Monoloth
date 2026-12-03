export function readClipboardText(): Promise<string> {
  if (window.monolithApi) return window.monolithApi.read_clipboard();
  return navigator.clipboard.readText();
}
