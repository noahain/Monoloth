export function imagePasteSequence(
  agent: string | null | undefined,
  platform = typeof navigator === 'undefined' ? '' : navigator.userAgent
): string {
  const name = (agent ?? '').toLowerCase();
  if (/windows/i.test(platform) && name.includes('claude')) return '\x1bv';
  return '\x16';
}
