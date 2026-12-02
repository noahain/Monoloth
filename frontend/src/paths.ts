export function pathKey(value: string): string {
  const trimmed = value.replace(/[\\/]+$/, '');
  return /^[a-zA-Z]:/.test(trimmed) || trimmed.includes('\\') ? trimmed.toLowerCase() : trimmed;
}

export function isPathUnder(path: string, root: string): boolean {
  const key = pathKey(path);
  const base = pathKey(root);
  if (!base) return key.startsWith('/');
  const separator = root.includes('\\') ? '\\' : '/';
  return key === base || key.startsWith(base + separator);
}

export function replacePathPrefix(path: string, from: string, to: string): string {
  const source = from.replace(/[\\/]+$/, '');
  if (!isPathUnder(path, source)) return path;
  const target = to.replace(/[\\/]+$/, '');
  return target + path.slice(source.length);
}
