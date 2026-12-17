import { svgIcon } from './icons';

export type FileIconStyle = 'mono' | 'color' | 'off';

export interface FileIconEntry {
  name: string;
  extension?: string;
}

const FILE_ICON_BY_NAME: Record<string, string> = {
  'package.json': 'npm',
  'package-lock.json': 'npm',
  'npm-shrinkwrap.json': 'npm',
  'yarn.lock': 'npm',
  'pnpm-lock.yaml': 'npm',
  'cargo.toml': 'rust',
  'cargo.lock': 'rust',
  'tsconfig.json': 'ts',
  'jsconfig.json': 'js',
  '.gitignore': 'git',
  '.gitattributes': 'git',
  '.gitmodules': 'git',
  'dockerfile': 'docker',
  'docker-compose.yml': 'docker',
  'docker-compose.yaml': 'docker',
  'readme.md': 'md',
  'readme': 'md',
  'readme.txt': 'md',
  'license': 'text',
  'licence': 'text',
  'copying': 'text',
  'makefile': 'terminal',
  'cmakelists.txt': 'config'
};

const FILE_ICON_BY_EXTENSION: Record<string, string> = {
  '.ts': 'ts',
  '.mts': 'ts',
  '.cts': 'ts',
  '.tsx': 'react',
  '.jsx': 'react',
  '.js': 'js',
  '.mjs': 'js',
  '.cjs': 'js',
  '.rs': 'rust',
  '.py': 'py',
  '.pyw': 'py',
  '.go': 'go',
  '.java': 'java',
  '.c': 'c',
  '.h': 'c',
  '.cpp': 'cpp',
  '.cc': 'cpp',
  '.cxx': 'cpp',
  '.hpp': 'cpp',
  '.hh': 'cpp',
  '.hxx': 'cpp',
  '.cs': 'cs',
  '.rb': 'rb',
  '.php': 'php',
  '.swift': 'swift',
  '.kt': 'kt',
  '.kts': 'kt',
  '.html': 'html',
  '.htm': 'html',
  '.css': 'css',
  '.less': 'css',
  '.scss': 'sass',
  '.sass': 'sass',
  '.vue': 'vue',
  '.svelte': 'svelte',
  '.json': 'json',
  '.jsonc': 'json',
  '.md': 'md',
  '.mdx': 'md',
  '.markdown': 'md',
  '.sh': 'sh',
  '.bash': 'sh',
  '.zsh': 'sh',
  '.fish': 'sh',
  '.ps1': 'terminal',
  '.bat': 'terminal',
  '.cmd': 'terminal',
  '.yml': 'config',
  '.yaml': 'config',
  '.toml': 'config',
  '.ini': 'config',
  '.cfg': 'config',
  '.conf': 'config',
  '.xml': 'config',
  '.properties': 'config',
  '.sql': 'config',
  '.txt': 'text',
  '.log': 'text',
  '.rst': 'text',
  '.pdf': 'text',
  '.csv': 'text',
  '.tsv': 'text',
  '.lock': 'text',
  '.png': 'image',
  '.jpg': 'image',
  '.jpeg': 'image',
  '.gif': 'image',
  '.webp': 'image',
  '.svg': 'image',
  '.ico': 'image',
  '.bmp': 'image',
  '.tif': 'image',
  '.tiff': 'image',
  '.avif': 'image',
  '.zip': 'zip',
  '.tar': 'tar',
  '.gz': 'gz',
  '.tgz': 'tar',
  '.xz': 'gz',
  '.bz2': 'gz',
  '.7z': '7z',
  '.rar': 'rar',
  '.mp3': 'audio',
  '.wav': 'audio',
  '.flac': 'audio',
  '.ogg': 'audio',
  '.oga': 'audio',
  '.m4a': 'audio',
  '.aac': 'audio',
  '.opus': 'audio',
  '.wma': 'audio',
  '.mp4': 'play',
  '.m4v': 'play',
  '.mov': 'play',
  '.mkv': 'play',
  '.webm': 'play',
  '.ogv': 'play',
  '.avi': 'play'
};

const GENERIC_FILE_ICONS = new Set([
  'text', 'image', 'audio', 'config', 'terminal', 'play', 'zip', 'tar', 'gz', '7z', 'rar'
]);
const TINTED_FILE_ICONS = new Set(['react', 'rust', 'sass', 'md', 'json']);

export function extOfPath(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? path;
  const match = /\.([a-z0-9]+)$/i.exec(name);
  return match?.[1]?.toLowerCase() ?? '';
}

export function fileIconKey(name: string, extension?: string): string {
  const lower = name.toLowerCase();
  const byName = FILE_ICON_BY_NAME[lower];
  if (byName) return byName;
  if (lower === '.env' || lower.startsWith('.env.')) return 'config';
  return FILE_ICON_BY_EXTENSION[(extension ?? '').toLowerCase()] ?? '';
}

export function fileIconNameForPath(path: string, style: FileIconStyle): string {
  if (style === 'off') return 'i-file';
  const name = path.split(/[\\/]/).pop() ?? path;
  const key = fileIconKey(name, `.${extOfPath(path)}`);
  if (!key) return 'i-file';
  if (GENERIC_FILE_ICONS.has(key)) return `i-file-${key}`;
  return `i-file-${key}-${style === 'color' ? 'color' : 'mono'}`;
}

export function activeFileIconStyle(): FileIconStyle {
  if (typeof window === 'undefined') return 'color';
  const value = window.__monolithSidebarSettings?.fileIcons;
  return value === 'mono' || value === 'off' ? value : 'color';
}

export function fileIconElement(entry: FileIconEntry, style: FileIconStyle): SVGSVGElement {
  if (style === 'off') return svgIcon('i-file');
  const key = fileIconKey(entry.name, entry.extension);
  if (!key) return svgIcon('i-file');
  if (GENERIC_FILE_ICONS.has(key)) return svgIcon(`i-file-${key}`);

  const svg = svgIcon(`i-file-${key}-${style === 'color' ? 'color' : 'mono'}`, 'i i--sm file-icon');
  if (style === 'color') {
    svg.classList.add('file-icon--color');
    if (TINTED_FILE_ICONS.has(key)) svg.classList.add(`file-icon--${key}`);
  }
  return svg;
}

export function fileIconForPath(path: string, style: FileIconStyle): SVGSVGElement {
  return fileIconElement({
    name: path.split(/[\\/]/).pop() ?? path,
    extension: `.${extOfPath(path)}`
  }, style);
}
