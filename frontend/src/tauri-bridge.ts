export interface ApiResponse {
  success: boolean;
  error?: string;
}

export type ApiResult<T extends object = object> = ApiResponse & T;

export interface PathResponse { path: string; }
export interface WindowsPtyInfo { backend: string; buildNumber: number; }
export interface DesktopWallpaper { dataUrl?: string; color?: string; }
export interface BackgroundConfig {
  type: 'none' | 'desktop' | 'image' | 'color' | 'gradient';
  image: string;
  imageUrl: string;
  dataUrl: string;
  color: string;
  gradient: string;
  transparency: number;
  bgLayer: 'behind' | 'above';
  align: boolean;
  wallpaperUrl: string;
  wallpaperColor: string;
}

export interface PickDirectoryResult {
  success: boolean;
  path: string;
  error?: string;
}

export interface PickFileResult {
  success: boolean;
  path: string;
  error?: string;
}

export interface ProfileList {
  success: boolean;
  profiles: string[];
  active: string;
  error?: string;
}

export type ConfigMap = Record<string, unknown>;

export interface PathInfo {
  success?: boolean;
  exists: boolean;
  isDir?: boolean;
  isFile?: boolean;
  absolute?: string;
  parent?: string;
}
export interface DirEntry {
  name: string;
  isDir: boolean;
  size?: number;
  modified?: string;
  extension?: string;
}
export interface GitResult { code: number; stdout: string; stderr: string; }
export interface TextFile { content: string; truncated?: boolean; }
export interface MonitorInfo {
  size: { width: number; height: number };
  position: { x: number; y: number };
  scaleFactor?: number;
}
export interface TauriWindowApi {
  outerPosition(): Promise<{ x: number; y: number }>;
  onMoved(handler: () => void): Promise<unknown>;
  onResized?(handler: () => void): Promise<unknown>;
}

interface TauriCore {
  invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T>;
  convertFileSrc?(path: string, protocol?: string): string;
}

type TauriListen = (event: string, handler: (event: { payload: unknown }) => void) => Promise<unknown>;

interface DragDropPosition {
  x: number;
  y: number;
  toLogical?(scale: number): { x: number; y: number };
}

interface DragDropPayload {
  type: 'enter' | 'over' | 'drop' | 'leave';
  paths?: string[];
  position?: DragDropPosition;
}

interface TauriGlobal {
  core?: TauriCore;
  event?: { listen?: TauriListen };
  listen?: TauriListen;
  window?: {
    getCurrentWindow?: () => TauriWindowApi;
    currentMonitor?: () => Promise<MonitorInfo | null>;
  };
  webview?: {
    getCurrentWebview?: () => {
      onDragDropEvent?(handler: (event: { payload: DragDropPayload }) => void): Promise<unknown>;
    };
  };
}

interface PtyPayload {
  sessionId?: string;
  generation?: number;
  data?: string;
  eof?: boolean;
}

export interface MonolithApi {
  get_config(key: string): Promise<unknown>;
  set_config(key: string, value: unknown): Promise<unknown>;
  get_last_directory(): Promise<PathResponse>;
  get_windows_pty_info(): Promise<WindowsPtyInfo | null>;
  get_desktop_wallpaper(): Promise<DesktopWallpaper | null>;
  get_current_version(): Promise<string>;
  get_path_info(path: string): Promise<PathInfo>;
  list_directory(path: string): Promise<ApiResult<{ entries: DirEntry[] }>>;
  read_text_file(path: string, maxBytes?: number): Promise<ApiResult<TextFile>>;
  write_text_file(path: string, content: string): Promise<ApiResult>;
  read_clipboard(): Promise<string>;
  write_clipboard_files(paths: string[]): Promise<void>;
  allow_asset_file(path: string): Promise<ApiResult<{ path: string }>>;
  set_app_icon(data_url: string): Promise<ApiResult>;
  import_app_icon(source_path: string): Promise<ApiResult<{ path: string }>>;
  remove_app_icon(icon_path: string): Promise<ApiResult>;
  read_image_as_data_url(image_path: string): Promise<ApiResult<{ dataUrl: string }>>;
  import_font(source_path: string): Promise<ApiResult<{ path: string }>>;
  read_font_as_data_url(font_path: string): Promise<ApiResult<{ dataUrl: string }>>;
  remove_font(font_path: string): Promise<ApiResult>;
  open_external(target: string): Promise<ApiResult>;
  watch_tree(paths: string[], recursive: boolean): Promise<ApiResult>;
  run_git(cwd: string, args: string[]): Promise<ApiResult<GitResult>>;
  create_directory(path: string): Promise<ApiResult>;
  delete_path(path: string): Promise<ApiResult>;
  rename_path(from: string, to: string): Promise<ApiResult>;
  move_path(from: string, to: string): Promise<ApiResult<{ path: string }>>;
  copy_path(from: string, to: string): Promise<ApiResult<{ path: string }>>;
  import_paths(paths: string[], destination: string, move: boolean): Promise<ApiResult<{ count: number }>>;
  open_in_explorer(path: string): Promise<ApiResult>;
  open_external_terminal(command: string, cwd: string): Promise<ApiResult>;
  execute_background(command: string, cwd: string): Promise<ApiResult>;
  start_terminal(
    sessionId: string,
    dir: string,
    recordHistory: boolean,
    shell: string | null,
    cols?: number,
    rows?: number,
    profileName?: string | null,
    agent?: string | null
  ): Promise<ApiResult<{ generation?: number }>>;
  send_input(sessionId: string, data: string): Promise<ApiResult>;
  resize_terminal(sessionId: string, cols: number, rows: number): Promise<ApiResult>;
  terminate_terminal(sessionId?: string): Promise<ApiResult>;
  get_recent_directories(): Promise<string[]>;
  set_recent_directories(dirs: string[]): Promise<unknown>;
  get_background_config(): Promise<BackgroundConfig>;
  native_pick_directory(): Promise<PickDirectoryResult>;
  native_pick_file(filter?: string): Promise<PickFileResult>;
  backup_config(): Promise<ApiResult>;
  get_profiles(): Promise<ProfileList>;
  get_all_config_for_profile(profile: string): Promise<ConfigMap>;
  set_many_config(entries: ConfigMap): Promise<ApiResult>;
  set_config_strict(key: string, value: unknown): Promise<ApiResult>;
  analyze_image_brightness(imagePath: string): Promise<ApiResult<{ brightness: number }>>;
  get_history_data(): Promise<ApiResult<{ data: unknown }>>;
  set_history_enabled(enabled: boolean): Promise<ApiResult>;
  set_history_retention(retention: string): Promise<ApiResult>;
  clear_history(): Promise<ApiResult>;
  minimize_window(): Promise<ApiResult>;
  toggle_maximize_window(): Promise<{ success: boolean; maximized: boolean; error?: string }>;
  close_window(): Promise<ApiResult>;
}

declare global {
  interface Window {
    monolithApi: MonolithApi;
    writeToTerm?: (data: string, eof?: boolean, sessionId?: string, generation?: number) => void;
    __TAURI__?: TauriGlobal;
    __TAURI_INTERNALS__?: { invoke?: TauriCore['invoke']; listen?: TauriListen };
  }
}

function getCore(): TauriCore | null {
  const tauri = window.__TAURI__;
  if (tauri?.core?.invoke) return tauri.core;
  const internals = window.__TAURI_INTERNALS__;
  if (internals?.invoke) return { invoke: internals.invoke };
  return null;
}

function invoke<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  const core = getCore();
  if (!core) return Promise.reject(new Error('Tauri invoke not available'));
  return Promise.resolve(core.invoke<T>(cmd, args));
}

function callApi<T extends object = object>(
  cmd: string,
  args: Record<string, unknown> = {},
  transform?: (result: unknown) => T
): Promise<ApiResult<T>> {
  return invoke<unknown>(cmd, args)
    .then((result) => {
      const extra = transform ? transform(result) : ({} as T);
      return { success: true, ...extra } as ApiResult<T>;
    })
    .catch((error: unknown) => ({ success: false, error: String(error) } as ApiResult<T>));
}

async function callApiStrict<T extends object = object>(
  cmd: string,
  args: Record<string, unknown> = {},
  transform?: (result: unknown) => T
): Promise<ApiResult<T>> {
  const response = await callApi(cmd, args, transform);
  if (!response.success) throw new Error(response.error ?? 'Request failed');
  return response;
}

function callApiValue<T>(cmd: string, args: Record<string, unknown>, fallback: T): Promise<T> {
  return invoke<T>(cmd, args).catch(() => fallback);
}

const DEFAULT_BACKGROUND: BackgroundConfig = {
  type: 'none',
  image: '',
  imageUrl: '',
  dataUrl: '',
  color: '#0a0a0a',
  gradient: '',
  transparency: 75,
  bgLayer: 'behind',
  align: false,
  wallpaperUrl: '',
  wallpaperColor: '#1b1a19'
};

function readBackgroundConfig(all: Record<string, unknown>): BackgroundConfig {
  return {
    type:
      all.bg_type === 'desktop' || all.bg_type === 'image' || all.bg_type === 'color' || all.bg_type === 'gradient'
        ? all.bg_type
        : 'none',
    image: typeof all.bg_image === 'string' ? all.bg_image : '',
    imageUrl: '',
    dataUrl: '',
    color: typeof all.bg_color === 'string' ? all.bg_color : '#0a0a0a',
    gradient: typeof all.bg_gradient === 'string' ? all.bg_gradient : '',
    transparency: typeof all.bg_transparency === 'number' ? all.bg_transparency : 75,
    bgLayer: all.bg_layer === 'above' || all.bg_layer === 'overlay' ? 'above' : 'behind',
    align: typeof all.bg_align === 'boolean' ? all.bg_align : all.bg_type === 'desktop',
    wallpaperUrl: '',
    wallpaperColor: '#1b1a19'
  };
}

let desktopWallpaper: Promise<DesktopWallpaper | null> | null = null;

function loadDesktopWallpaper(): Promise<DesktopWallpaper | null> {
  desktopWallpaper ??= invoke<DesktopWallpaper | null>('get_desktop_wallpaper', {})
    .catch(() => null)
    .then((value) => {
      if (!value) desktopWallpaper = null;
      return value;
    });
  return desktopWallpaper;
}

const api: MonolithApi = {
  get_config(key) {
    return callApiValue<unknown>('get_config', { key }, null);
  },

  set_config(key, value) {
    return callApiValue<unknown>('set_config', { key, value }, null);
  },

  get_last_directory() {
    return callApi('get_config', { key: 'last_directory' }, (value) => ({
      path: typeof value === 'string' ? value : ''
    }));
  },

  get_windows_pty_info() {
    return callApiValue<WindowsPtyInfo | null>('get_windows_pty_info', {}, null);
  },

  get_desktop_wallpaper() {
    return callApiValue<DesktopWallpaper | null>('get_desktop_wallpaper', {}, null);
  },

  get_current_version() {
    return callApiValue<string>('get_current_version', {}, '2.0.0');
  },

  get_path_info(path) {
    return callApiValue<PathInfo>('get_path_info', { path }, { success: false, exists: false });
  },

  list_directory(path) {
    return callApi('list_directory', { path }, (entries) => ({
      entries: Array.isArray(entries) ? (entries as DirEntry[]) : []
    }));
  },

  read_text_file(path, maxBytes) {
    return callApiStrict('read_text_file', { path, maxBytes }, (file) => file as TextFile);
  },

  write_text_file(path, content) {
    return callApiStrict('write_text_file', { path, content });
  },

  read_clipboard() {
    return invoke<string>('read_clipboard');
  },

  write_clipboard_files(paths) {
    return invoke<void>('write_clipboard_files', { paths });
  },

  allow_asset_file(path) {
    return callApi('allow_asset_file', { path }, (result) => ({
      path: typeof result === 'string' ? result : path
    }));
  },

  set_app_icon(data_url) {
    return callApi('set_app_icon', { dataUrl: data_url });
  },

  import_app_icon(source_path) {
    return callApi('import_app_icon', { sourcePath: source_path }, (result) => ({
      path: typeof result === 'string' ? result : ''
    }));
  },

  remove_app_icon(icon_path) {
    return callApi('remove_app_icon', { iconPath: icon_path });
  },

  read_image_as_data_url(image_path) {
    return callApi('read_image_as_data_url', { imagePath: image_path }, (result) => ({
      dataUrl: typeof result === 'string' ? result : ''
    }));
  },

  import_font(source_path) {
    return callApi('import_font', { sourcePath: source_path }, (result) => ({
      path: typeof result === 'string' ? result : ''
    }));
  },

  read_font_as_data_url(font_path) {
    return callApi('read_font_as_data_url', { fontPath: font_path }, (result) => ({
      dataUrl: typeof result === 'string' ? result : ''
    }));
  },

  remove_font(font_path) {
    return callApi('remove_font', { fontPath: font_path });
  },

  open_external(target) {
    return callApi('open_external', { target });
  },

  watch_tree(paths, recursive) {
    return callApi('watch_tree', { paths, recursive });
  },

  run_git(cwd, args) {
    return callApiStrict('run_git', { cwd, args }, (result) => result as GitResult);
  },

  create_directory(path) {
    return callApiStrict('create_directory', { path });
  },

  delete_path(path) {
    return callApiStrict('delete_path', { path });
  },

  rename_path(from, to) {
    return callApiStrict('rename_path', { from, to });
  },

  move_path(from, to) {
    return callApiStrict('move_path', { from, to }, (result) => ({
      path: typeof result === 'string' ? result : to
    }));
  },

  copy_path(from, to) {
    return callApiStrict('copy_path', { from, to }, (result) => ({
      path: typeof result === 'string' ? result : to
    }));
  },

  import_paths(paths, destination, move) {
    return callApiStrict('import_paths', { paths, destination, moveSource: move }, (result) => ({
      count: typeof result === 'number' ? result : 0
    }));
  },

  open_in_explorer(path) {
    return callApi('open_in_explorer', { path });
  },

  open_external_terminal(command, cwd) {
    return callApi('open_external_terminal', { command, cwd });
  },

  execute_background(command, cwd) {
    return callApi('execute_background', { command, cwd });
  },

  start_terminal(sessionId, dir, recordHistory, shell, cols = 80, rows = 24, profileName = null, agent = null) {
    const args: Record<string, unknown> = {
      sessionId,
      directory: dir,
      recordHistory,
      shell,
      agent,
      cols,
      rows
    };
    if (profileName) args.profileName = profileName;
    return callApi('start_terminal', args, (generation) => ({
      generation: typeof generation === 'number' ? generation : undefined
    }));
  },

  send_input(sessionId, data) {
    return callApi('send_input', { sessionId, data });
  },

  resize_terminal(sessionId, cols, rows) {
    return callApi('resize_terminal', { sessionId, cols, rows });
  },

  terminate_terminal(sessionId = 'main') {
    return callApi('terminate_terminal', { sessionId });
  },

  get_recent_directories() {
    return callApiValue<unknown>('get_config', { key: 'recent_directories' }, []).then((value) =>
      Array.isArray(value)
        ? value.filter((entry): entry is string => typeof entry === 'string')
        : []
    );
  },

  set_recent_directories(dirs) {
    return callApiValue<unknown>('set_config', { key: 'recent_directories', value: dirs }, null);
  },

  async get_background_config() {
    try {
      const all = await invoke<Record<string, unknown>>('get_all_config', {});
      const config = readBackgroundConfig(all);
      if (config.type === 'desktop') {
        const wallpaper = await loadDesktopWallpaper();
        return {
          ...config,
          wallpaperUrl: wallpaper?.dataUrl ?? '',
          wallpaperColor: wallpaper?.color ?? '#1b1a19'
        };
      }
      if (config.type === 'image' && config.image) {
        const dataUrl = await invoke<string>('read_image_as_data_url', { imagePath: config.image })
          .catch(() => '');
        return { ...config, dataUrl, imageUrl: dataUrl };
      }
      return config;
    } catch {
      return DEFAULT_BACKGROUND;
    }
  },

  native_pick_directory() {
    return invoke<string | null>('pick_directory', {})
      .then((path) => ({ success: Boolean(path), path: path ?? '' }))
      .catch((error: unknown) => ({ success: false, path: '', error: String(error) }));
  },

  native_pick_file(filter) {
    return invoke<string | null>('pick_file', { filter: filter ?? null })
      .then((path) => ({ success: Boolean(path), path: path ?? '' }))
      .catch((error: unknown) => ({ success: false, path: '', error: String(error) }));
  },

  backup_config() {
    return callApiStrict('backup_config', {});
  },

  get_profiles() {
    return invoke<{ profiles?: string[]; active?: string }>('get_profiles', {})
      .then((result) => ({
        success: true,
        profiles: Array.isArray(result.profiles) ? result.profiles : [],
        active: result.active || 'Default'
      }))
      .catch((error: unknown) => ({
        success: false,
        profiles: [],
        active: 'Default',
        error: String(error)
      }));
  },

  get_all_config_for_profile(profile) {
    return invoke<ConfigMap>('get_all_config_for_profile', { profileName: profile })
      .catch(() => ({}));
  },

  set_many_config(entries) {
    return callApiStrict('set_many_config', { entries });
  },

  set_config_strict(key, value) {
    return callApiStrict('set_config', { key, value });
  },

  analyze_image_brightness(imagePath) {
    return callApi('analyze_image_brightness', { imagePath }, (value) => ({
      brightness: Number(value)
    }));
  },

  get_history_data() {
    return callApi('get_history_data', {}, (data) => ({ data }));
  },

  set_history_enabled(enabled) {
    return callApi('set_history_enabled', { enabled });
  },

  set_history_retention(retention) {
    return callApi('set_history_retention', { retention });
  },

  clear_history() {
    return callApi('clear_history', {});
  },

  minimize_window() {
    return callApi('minimize_window', {});
  },

  toggle_maximize_window() {
    return invoke<boolean>('toggle_maximize_window', {})
      .then((result) => ({ success: true, maximized: Boolean(result) }))
      .catch((error: unknown) => ({ success: false, maximized: false, error: String(error) }));
  },

  close_window() {
    return callApi('close_window', {});
  }
};

function getListen(): TauriListen | null {
  const tauri = window.__TAURI__;
  return tauri?.event?.listen ?? tauri?.listen ?? window.__TAURI_INTERNALS__?.listen ?? null;
}

function attachPtyListener(listen: TauriListen): void {
  void listen('pty-output', (event) => {
    const payload = (event.payload ?? {}) as PtyPayload;
    const sessionId = payload.sessionId ?? 'main';
    const generation = payload.generation ?? 0;

    if (payload.eof) {
      window.writeToTerm?.('\r\n\x1b[90m[Process exited]\x1b[0m\r\n', true, sessionId, generation);
      return;
    }
    if (payload.data) window.writeToTerm?.(payload.data, false, sessionId, generation);
  }).catch((error: unknown) => console.error('Failed to set up PTY listener:', error));
}

function attachFsListener(listen: TauriListen): void {
  void listen('fs-change', () => {
    window.dispatchEvent(new CustomEvent('monolith:fschange'));
  }).catch((error: unknown) => console.error('Failed to set up filesystem listener:', error));
}

function setupListeners(): void {
  const listen = getListen();
  if (listen) {
    attachPtyListener(listen);
    attachFsListener(listen);
    return;
  }

  const timer = window.setInterval(() => {
    const ready = getListen();
    if (!ready) return;
    window.clearInterval(timer);
    attachPtyListener(ready);
    attachFsListener(ready);
  }, 50);
  window.setTimeout(() => window.clearInterval(timer), 10000);
}

window.monolithApi = api;
setupListeners();
