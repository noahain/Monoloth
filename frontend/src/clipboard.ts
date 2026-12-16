import { show as showToast } from './toast';

export function readClipboardText(): Promise<string> {
  if (window.monolithApi) return window.monolithApi.read_clipboard();
  return navigator.clipboard.readText();
}

/** Write text to the clipboard; toasts failure always, success only with a message. */
export function copyText(
  text: string,
  doneMessage?: string,
  failMessage = 'Could not copy'
): Promise<boolean> {
  return navigator.clipboard.writeText(text).then(() => {
    if (doneMessage) showToast(doneMessage);
    return true;
  }).catch(() => {
    showToast(failMessage);
    return false;
  });
}
