import { EVENTS } from './events';
import type { WhiteboardAsset, WhiteboardCommit, WhiteboardDocument, WhiteboardSummary } from './whiteboard-model';

export interface WhiteboardChangeEvent {
  workspace: string;
  boardId: string;
  revision: number;
  source: string;
  deleted?: boolean;
}

export interface ClipboardImagePayload {
  dataBase64: string;
  mimeType: string;
}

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

export interface BrowserMenuEvent {
  tabId: string;
  x: number;
  y: number;
  token: string;
}

export interface BrowserStateEvent {
  tabId: string;
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  error?: string;
}

export interface McpSettings {
  enabled: boolean;
  allowTerminalWrite: boolean;
  allowBrowserControl: boolean;
  allowTasksWrite: boolean;
  allowWhiteboardWrite: boolean;
  allowGitDiffOpen: boolean;
  allowAgentTabs: boolean;
  allowFileTabs: boolean;
  allowExtensionTabs: boolean;
}

export interface McpStatus {
  enabled: boolean;
  running: boolean;
  port: number | null;
  executablePath: string;
  error: string | null;
}

export interface TerminalContext {
  id: string;
  tabId: string;
  title: string;
  cwd: string;
  workspace: string;
}

export interface TabContext {
  tabId: string;
  type: string;
  title: string;
  workspace: string;
  active: boolean;
}

export interface NativeContextSnapshot {
  revision: number;
  activeWorkspace: string | null;
  openWorkspaces: string[];
  defaultTerminalId: string | null;
  defaultBrowserId: string | null;
  terminals: TerminalContext[];
  tabs: TabContext[];
}

export interface TaskItem {
  id: string;
  text: string;
  done: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface TaskList {
  id: string;
  title: string;
  items: TaskItem[];
}

export interface TaskNote {
  id: string;
  title: string;
  body: string;
  updatedAt: number;
}

export interface TaskBoard {
  lists: TaskList[];
  notes: TaskNote[];
}

export interface TaskNoteResult {
  board: TaskBoard;
  noteId: string;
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

export interface ManagedServiceSpec {
  id: string;
  name: string;
  command: string;
  args?: string[];
  env?: Record<string, string>;
  auth?: 'none' | 'basic' | 'bearer';
  username?: string;
  readyPath: string;
  timeoutMs?: number;
}

export interface ExtensionManifest {
  id: string;
  name: string;
  version: string;
  apiVersion: number;
  type: 'theme' | 'surface' | '';
  entry: string;
  author?: string;
  description?: string;
  extends?: string;
  icon?: string;
  permissions: string[];
  services?: ManagedServiceSpec[];
}

export interface ExtensionInfo extends ExtensionManifest {
  enabled: boolean;
  error?: string;
  assetBase: string;
}

export interface LocalServiceConnection {
  id: string;
  extensionId: string;
  label: string;
  baseUrl: string;
  authMode: 'none' | 'basic' | 'bearer';
  username?: string;
  sessionOnly: boolean;
}

export interface LocalServiceError {
  code: string;
  message: string;
}

export interface LocalServiceCallResponse {
  ok: boolean;
  status?: number;
  headers?: Record<string, string>;
  body?: string;
  encoding?: 'text' | 'base64';
  error?: LocalServiceError;
}

export interface LocalServiceStreamEvent {
  streamId: string;
  type: 'sse' | 'chunk' | 'error' | 'close';
  event?: string;
  id?: string;
  data?: string;
  error?: LocalServiceError;
}

export interface LocalServiceSocketEvent {
  socketId: string;
  type: 'text' | 'binary' | 'close' | 'error';
  data?: string;
  code?: number;
  reason?: string;
  error?: LocalServiceError;
}

export interface LocalServiceConnectionInput {
  extensionId: string;
  connectionId?: string | null;
  label: string;
  baseUrl: string;
  authMode: 'none' | 'basic' | 'bearer';
  username?: string | null;
  password?: string | null;
  token?: string | null;
}

export interface ManagedService {
  id: string;
  service: string;
  extensionId: string;
  label: string;
  baseUrl: string;
  port: number;
  workspaceRoot?: string;
}

export interface ManagedLauncher {
  extensionId: string;
  extensionName: string;
  service: string;
  name: string;
  executable: string;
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

interface TauriChannel<T> {
  onmessage: ((event: T) => void) | null;
}

interface TauriChannelCtor {
  new (): TauriChannel<unknown>;
}

interface TauriCore {
  invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T>;
  convertFileSrc?(path: string, protocol?: string): string;
  Channel?: TauriChannelCtor;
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
  list_extensions(): Promise<ApiResult<{ items: ExtensionInfo[]; safeMode: boolean }>>;
  inspect_extension(path: string): Promise<ApiResult<{ manifest: ExtensionManifest }>>;
  install_extension(path: string, overwrite: boolean): Promise<ApiResult<{ extension: ExtensionInfo }>>;
  set_extension_enabled(id: string, enabled: boolean): Promise<ApiResult>;
  remove_extension(id: string, deleteData: boolean): Promise<ApiResult>;
  get_extensions_folder(): Promise<ApiResult<{ path: string }>>;
  get_extension_storage(id: string, key: string): Promise<ApiResult<{ value: unknown }>>;
  set_extension_storage(id: string, key: string, value: unknown): Promise<ApiResult>;
  remove_extension_storage(id: string, key: string): Promise<ApiResult>;
  list_local_services(extensionId?: string): Promise<ApiResult<{ connections: LocalServiceConnection[] }>>;
  approve_local_service(input: LocalServiceConnectionInput): Promise<ApiResult<{ connection: LocalServiceConnection }>>;
  remove_local_service(extensionId: string, connectionId: string): Promise<ApiResult>;
  local_service_request(args: {
    extensionId: string;
    connectionId: string;
    method: string;
    path: string;
    headers?: Record<string, string>;
    body?: string;
    responseType?: 'text' | 'base64';
    timeoutMs?: number;
  }): Promise<LocalServiceCallResponse>;
  open_local_service_stream(args: {
    extensionId: string;
    connectionId: string;
    streamId: string;
    path: string;
    headers?: Record<string, string>;
    onEvent: (event: LocalServiceStreamEvent) => void;
  }): Promise<LocalServiceCallResponse>;
  close_local_service_stream(extensionId: string, streamId: string): Promise<ApiResult>;
  open_local_service_socket(args: {
    extensionId: string;
    connectionId: string;
    socketId: string;
    path: string;
    headers?: Record<string, string>;
    onEvent: (event: LocalServiceSocketEvent) => void;
  }): Promise<LocalServiceCallResponse>;
  send_local_service_socket(args: {
    extensionId: string;
    socketId: string;
    data: string;
    encoding?: 'text' | 'base64';
  }): Promise<LocalServiceCallResponse>;
  close_local_service_socket(extensionId: string, socketId: string): Promise<LocalServiceCallResponse>;
  list_managed_services(extensionId?: string): Promise<ApiResult<{ services: ManagedService[] }>>;
  start_managed_service(input: {
    extensionId: string;
    service: string;
    workspaceRoot?: string | null;
  }): Promise<ApiResult<{ connection: LocalServiceConnection }>>;
  stop_managed_service(id: string): Promise<ApiResult>;
  stop_managed_service_for(
    extensionId: string,
    service: string,
    workspaceRoot?: string
  ): Promise<ApiResult<{ stopped: boolean }>>;
  list_managed_launchers(extensionId?: string): Promise<ApiResult<{ launchers: ManagedLauncher[] }>>;
  set_managed_launcher_executable(
    extensionId: string,
    service: string,
    executable: string
  ): Promise<ApiResult<{ executable: string }>>;
  backup_config(): Promise<ApiResult>;
  get_profiles(): Promise<ProfileList>;
  get_all_config_for_profile(profile: string): Promise<ConfigMap>;
  set_many_config(entries: ConfigMap): Promise<ApiResult>;
  set_config_strict(key: string, value: unknown): Promise<ApiResult>;
  analyze_image_brightness(imagePath: string): Promise<ApiResult<{ brightness: number }>>;
  get_history_data(): Promise<ApiResult<{ data: unknown }>>;
  get_task_board(workspace: string): Promise<ApiResult<{ board: TaskBoard }>>;
  create_task_list(workspace: string, title: string): Promise<ApiResult<{ board: TaskBoard }>>;
  rename_task_list(workspace: string, listId: string, title: string): Promise<ApiResult<{ board: TaskBoard }>>;
  delete_task_list(workspace: string, listId: string): Promise<ApiResult<{ board: TaskBoard }>>;
  add_task_item(workspace: string, listId: string, text: string): Promise<ApiResult<{ board: TaskBoard }>>;
  update_task_item(workspace: string, itemId: string, changes: { text?: string; done?: boolean }): Promise<ApiResult<{ board: TaskBoard }>>;
  delete_task_item(workspace: string, itemId: string): Promise<ApiResult<{ board: TaskBoard }>>;
  save_task_note(workspace: string, noteId: string | null, title: string, body: string): Promise<ApiResult<TaskNoteResult>>;
  update_task_note(workspace: string, noteId: string, changes: { title?: string; body?: string }): Promise<ApiResult<{ board: TaskBoard }>>;
  delete_task_note(workspace: string, noteId: string): Promise<ApiResult<{ board: TaskBoard }>>;
  reset_task_storage(): Promise<ApiResult>;
  whiteboards_list(workspace: string): Promise<ApiResult<{ boards: WhiteboardSummary[] }>>;
  get_whiteboard(workspace: string, boardId: string): Promise<ApiResult<{ board: WhiteboardDocument }>>;
  create_whiteboard(workspace: string, name?: string): Promise<ApiResult<{ board: WhiteboardDocument }>>;
  rename_whiteboard(workspace: string, boardId: string, name: string): Promise<ApiResult<{ summary: WhiteboardSummary }>>;
  duplicate_whiteboard(workspace: string, boardId: string): Promise<ApiResult<{ board: WhiteboardDocument }>>;
  delete_whiteboard(workspace: string, boardId: string): Promise<ApiResult>;
  commit_whiteboard(workspace: string, boardId: string, commit: WhiteboardCommit): Promise<ApiResult<{ board: WhiteboardDocument }>>;
  import_whiteboard_asset(workspace: string, boardId: string, fileName: string, dataBase64: string): Promise<ApiResult<{ board: WhiteboardDocument; asset: WhiteboardAsset }>>;
  import_whiteboard_asset_from_path(workspace: string, boardId: string, sourcePath: string): Promise<ApiResult<{ board: WhiteboardDocument; asset: WhiteboardAsset }>>;
  read_whiteboard_asset(workspace: string, boardId: string, assetId: string): Promise<ApiResult<{ data: { mimeType: string; dataBase64: string } }>>;
  read_clipboard_image(): Promise<ApiResult<{ image: ClipboardImagePayload | null }>>;
  write_clipboard_image(dataBase64: string): Promise<ApiResult>;
  write_export_file(path: string, dataBase64: string): Promise<ApiResult>;
  pick_save_path(defaultName: string, filter?: string): Promise<PickFileResult>;
  browser_create(tabId: string, workspace: string, url: string, x: number, y: number, width: number, height: number, visible: boolean): Promise<ApiResult>;
  browser_set_bounds(tabId: string, x: number, y: number, width: number, height: number, visible: boolean): Promise<ApiResult>;
  browser_navigate(tabId: string, url: string): Promise<ApiResult>;
  browser_back(tabId: string): Promise<ApiResult>;
  browser_forward(tabId: string): Promise<ApiResult>;
  browser_reload(tabId: string): Promise<ApiResult>;
  browser_close(tabId: string): Promise<ApiResult>;
  browser_focus(tabId: string): Promise<ApiResult>;
  browser_sync_url(tabId: string): Promise<ApiResult>;
  browser_capture_frame(tabId: string, x: number, y: number, width: number, height: number): Promise<ApiResult<{ dataUrl: string }>>;
  browser_menu_selection(tabId: string, token: string): Promise<ApiResult<{ text: string }>>;
  clear_browser_data(): Promise<ApiResult>;
  sync_native_state(snapshot: NativeContextSnapshot): Promise<ApiResult>;
  get_mcp_status(): Promise<ApiResult<McpStatus>>;
  set_mcp_settings(settings: McpSettings): Promise<ApiResult<McpStatus>>;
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

const serviceStreamChannels = new Map<string, TauriChannel<LocalServiceStreamEvent>>();
const serviceSocketChannels = new Map<string, TauriChannel<LocalServiceSocketEvent>>();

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

  list_extensions() {
    return callApi('list_extensions', {}, (value) => {
      const data = value as { items?: ExtensionInfo[]; safeMode?: boolean };
      return {
        items: Array.isArray(data?.items) ? data.items : [],
        safeMode: data?.safeMode === true
      };
    });
  },

  inspect_extension(path) {
    return callApi('inspect_extension', { path }, (value) => ({
      manifest: value as ExtensionManifest
    }));
  },

  install_extension(path, overwrite) {
    return callApi('install_extension', { path, overwrite }, (value) => ({
      extension: value as ExtensionInfo
    }));
  },

  set_extension_enabled(id, enabled) {
    return callApi('set_extension_enabled', { id, enabled });
  },

  remove_extension(id, deleteData) {
    return callApi('remove_extension', { id, deleteData });
  },

  get_extensions_folder() {
    return callApi('get_extensions_folder', {}, (value) => ({
      path: typeof value === 'string' ? value : ''
    }));
  },

  get_extension_storage(id, key) {
    return callApi('get_extension_storage', { id, key }, (value) => ({
      value: value ?? null
    }));
  },

  set_extension_storage(id, key, value) {
    return callApi('set_extension_storage', { id, key, value });
  },

  remove_extension_storage(id, key) {
    return callApi('remove_extension_storage', { id, key });
  },

  list_local_services(extensionId) {
    return callApi('list_local_services', { extensionId: extensionId ?? null }, (value) => ({
      connections: Array.isArray(value) ? value as LocalServiceConnection[] : []
    }));
  },

  approve_local_service(input) {
    return callApi('approve_local_service', {
      extensionId: input.extensionId,
      connectionId: input.connectionId ?? null,
      label: input.label,
      baseUrl: input.baseUrl,
      authMode: input.authMode,
      username: input.username ?? null,
      password: input.password ?? null,
      token: input.token ?? null
    }, (value) => ({
      connection: value as LocalServiceConnection
    }));
  },

  remove_local_service(extensionId, connectionId) {
    return callApi('remove_local_service', { extensionId, connectionId });
  },

  async local_service_request(args) {
    try {
      const result = await invoke<LocalServiceCallResponse>('local_service_request', {
        extensionId: args.extensionId,
        connectionId: args.connectionId,
        method: args.method,
        path: args.path,
        headers: args.headers ?? null,
        body: args.body ?? null,
        responseType: args.responseType ?? null,
        timeoutMs: args.timeoutMs ?? null
      });
      if (!result || typeof result.ok !== 'boolean') {
        return { ok: false, error: { code: 'upstream_error', message: 'The local service bridge returned an invalid response.' } };
      }
      return result;
    } catch {
      return { ok: false, error: { code: 'upstream_error', message: 'The local service bridge is unavailable.' } };
    }
  },

  async open_local_service_stream(args) {
    const core = getCore();
    if (!core?.Channel) {
      return { ok: false, error: { code: 'stream_unavailable', message: 'Local service streaming is not available.' } };
    }
    const channel = new core.Channel() as TauriChannel<LocalServiceStreamEvent>;
    channel.onmessage = (event: LocalServiceStreamEvent) => {
      if (!event || typeof event !== 'object') return;
      if (event.type === 'close') serviceStreamChannels.delete(event.streamId);
      args.onEvent(event);
    };
    serviceStreamChannels.set(args.streamId, channel);
    let keep = false;
    try {
      const result = await invoke<LocalServiceCallResponse>('open_local_service_stream', {
        extensionId: args.extensionId,
        connectionId: args.connectionId,
        streamId: args.streamId,
        path: args.path,
        headers: args.headers ?? null,
        onEvent: channel
      });
      if (!result || typeof result.ok !== 'boolean') {
        return { ok: false, error: { code: 'stream_unavailable', message: 'The local service bridge returned an invalid stream response.' } };
      }
      keep = result.ok;
      return result;
    } catch {
      return { ok: false, error: { code: 'stream_unavailable', message: 'The local service streaming bridge is unavailable.' } };
    } finally {
      if (!keep) serviceStreamChannels.delete(args.streamId);
    }
  },

  async close_local_service_stream(extensionId, streamId) {
    const result = await callApi('close_local_service_stream', { extensionId, streamId });
    if (result.success) serviceStreamChannels.delete(streamId);
    return result;
  },

  async open_local_service_socket(args) {
    const core = getCore();
    if (!core?.Channel) {
      return { ok: false, error: { code: 'socket_unavailable', message: 'Local service sockets are not available.' } };
    }
    const channel = new core.Channel() as TauriChannel<LocalServiceSocketEvent>;
    channel.onmessage = (event: LocalServiceSocketEvent) => {
      if (!event || typeof event !== 'object') return;
      if (event.type === 'close' || event.type === 'error') serviceSocketChannels.delete(args.socketId);
      args.onEvent(event);
    };
    serviceSocketChannels.set(args.socketId, channel);
    let keep = false;
    try {
      const result = await invoke<LocalServiceCallResponse>('open_local_service_socket', {
        extensionId: args.extensionId,
        connectionId: args.connectionId,
        socketId: args.socketId,
        path: args.path,
        headers: args.headers ?? null,
        onEvent: channel
      });
      if (!result || typeof result.ok !== 'boolean') {
        return {
          ok: false,
          error: { code: 'socket_unavailable', message: 'The local service socket bridge returned an invalid response.' }
        };
      }
      keep = result.ok;
      return result;
    } catch {
      return {
        ok: false,
        error: { code: 'socket_unavailable', message: 'The local service socket bridge is unavailable.' }
      };
    } finally {
      if (!keep) serviceSocketChannels.delete(args.socketId);
    }
  },

  async send_local_service_socket(args) {
    try {
      const result = await invoke<LocalServiceCallResponse>('send_local_service_socket', {
        extensionId: args.extensionId,
        socketId: args.socketId,
        data: args.data,
        encoding: args.encoding ?? null
      });
      if (!result || typeof result.ok !== 'boolean') {
        return {
          ok: false,
          error: { code: 'socket_unavailable', message: 'The local service socket bridge returned an invalid response.' }
        };
      }
      return result;
    } catch {
      return {
        ok: false,
        error: { code: 'socket_unavailable', message: 'The local service socket bridge is unavailable.' }
      };
    }
  },

  async close_local_service_socket(extensionId, socketId) {
    try {
      const result = await invoke<LocalServiceCallResponse>('close_local_service_socket', { extensionId, socketId });
      if (!result || typeof result.ok !== 'boolean') {
        return {
          ok: false,
          error: { code: 'socket_unavailable', message: 'The local service socket bridge returned an invalid response.' }
        };
      }
      if (result.ok || result.error?.code === 'socket_not_found') serviceSocketChannels.delete(socketId);
      return result;
    } catch {
      return {
        ok: false,
        error: { code: 'socket_unavailable', message: 'The local service socket bridge is unavailable.' }
      };
    }
  },

  list_managed_services(extensionId) {
    return callApi('list_managed_services', { extensionId: extensionId ?? null }, (value) => ({
      services: Array.isArray(value) ? value as ManagedService[] : []
    }));
  },

  start_managed_service(input) {
    return callApi('start_managed_service', {
      extensionId: input.extensionId,
      service: input.service,
      workspaceRoot: input.workspaceRoot ?? null
    }, (value) => ({
      connection: value as LocalServiceConnection
    }));
  },

  stop_managed_service(id) {
    return callApi('stop_managed_service', { id });
  },

  stop_managed_service_for(extensionId, service, workspaceRoot) {
    return callApi(
      'stop_managed_service_for',
      { extensionId, service, workspaceRoot: workspaceRoot ?? null },
      (value) => ({ stopped: Boolean(value) })
    );
  },

  list_managed_launchers(extensionId) {
    return callApi('list_managed_launchers', { extensionId: extensionId ?? null }, (value) => ({
      launchers: Array.isArray(value) ? value as ManagedLauncher[] : []
    }));
  },

  set_managed_launcher_executable(extensionId, service, executable) {
    return callApi('set_managed_launcher_executable', { extensionId, service, executable }, (value) => ({
      executable: typeof value === 'string' ? value : executable
    }));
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

  get_task_board(workspace) {
    return callApi('get_task_board', { workspace }, (board) => ({ board: board as TaskBoard }));
  },

  create_task_list(workspace, title) {
    return callApi('create_task_list', { workspace, title }, (board) => ({ board: board as TaskBoard }));
  },

  rename_task_list(workspace, listId, title) {
    return callApi('rename_task_list', { workspace, listId, title }, (board) => ({ board: board as TaskBoard }));
  },

  delete_task_list(workspace, listId) {
    return callApi('delete_task_list', { workspace, listId }, (board) => ({ board: board as TaskBoard }));
  },

  add_task_item(workspace, listId, text) {
    return callApi('add_task_item', { workspace, listId, text }, (board) => ({ board: board as TaskBoard }));
  },

  update_task_item(workspace, itemId, changes) {
    return callApi(
      'update_task_item',
      { workspace, itemId, text: changes.text ?? null, done: changes.done ?? null },
      (board) => ({ board: board as TaskBoard })
    );
  },

  delete_task_item(workspace, itemId) {
    return callApi('delete_task_item', { workspace, itemId }, (board) => ({ board: board as TaskBoard }));
  },

  save_task_note(workspace, noteId, title, body) {
    return callApi('save_task_note', { workspace, noteId, title, body }, (value) => value as TaskNoteResult);
  },

  update_task_note(workspace, noteId, changes) {
    return callApi(
      'update_task_note',
      { workspace, noteId, title: changes.title ?? null, body: changes.body ?? null },
      (board) => ({ board: board as TaskBoard })
    );
  },

  delete_task_note(workspace, noteId) {
    return callApi('delete_task_note', { workspace, noteId }, (board) => ({ board: board as TaskBoard }));
  },

  reset_task_storage() {
    return callApi('reset_task_storage', {});
  },

  whiteboards_list(workspace) {
    return callApi('whiteboards_list', { workspace }, (boards) => ({ boards: (Array.isArray(boards) ? boards : []) as WhiteboardSummary[] }));
  },

  get_whiteboard(workspace, boardId) {
    return callApi('get_whiteboard', { workspace, boardId }, (board) => ({ board: board as WhiteboardDocument }));
  },

  create_whiteboard(workspace, name) {
    return callApi('create_whiteboard', { workspace, name: name ?? null }, (board) => ({ board: board as WhiteboardDocument }));
  },

  rename_whiteboard(workspace, boardId, name) {
    return callApi('rename_whiteboard', { workspace, boardId, name }, (summary) => ({ summary: summary as WhiteboardSummary }));
  },

  duplicate_whiteboard(workspace, boardId) {
    return callApi('duplicate_whiteboard', { workspace, boardId }, (board) => ({ board: board as WhiteboardDocument }));
  },

  delete_whiteboard(workspace, boardId) {
    return callApi('delete_whiteboard', { workspace, boardId });
  },

  commit_whiteboard(workspace, boardId, commit) {
    return callApi('commit_whiteboard', { workspace, boardId, commit }, (board) => ({ board: board as WhiteboardDocument }));
  },

  import_whiteboard_asset(workspace, boardId, fileName, dataBase64) {
    return callApi(
      'import_whiteboard_asset',
      { workspace, boardId, fileName, dataBase64 },
      (value) => {
        const payload = value as { document: WhiteboardDocument; asset: WhiteboardAsset };
        return { board: payload.document, asset: payload.asset };
      }
    );
  },

  import_whiteboard_asset_from_path(workspace, boardId, sourcePath) {
    return callApi(
      'import_whiteboard_asset_from_path',
      { workspace, boardId, sourcePath },
      (value) => {
        const payload = value as { document: WhiteboardDocument; asset: WhiteboardAsset };
        return { board: payload.document, asset: payload.asset };
      }
    );
  },

  read_whiteboard_asset(workspace, boardId, assetId) {
    return callApi('read_whiteboard_asset', { workspace, boardId, assetId }, (value) => ({ data: value as { mimeType: string; dataBase64: string } }));
  },

  read_clipboard_image() {
    return callApi('read_clipboard_image', {}, (value) => ({ image: (value ?? null) as ClipboardImagePayload | null }));
  },

  write_clipboard_image(dataBase64) {
    return callApi('write_clipboard_image', { dataBase64 });
  },

  write_export_file(path, dataBase64) {
    return callApi('write_export_file', { path, dataBase64 });
  },

  pick_save_path(defaultName, filter) {
    return invoke<string | null>('pick_save_path', { defaultName, filter: filter ?? null })
      .then((path) => ({ success: Boolean(path), path: path ?? '' }))
      .catch((error: unknown) => ({ success: false, path: '', error: String(error) }));
  },

  browser_create(tabId, workspace, url, x, y, width, height, visible) {
    return callApi('browser_create', { tabId, workspace, url, x, y, width, height, visible });
  },

  browser_set_bounds(tabId, x, y, width, height, visible) {
    return callApi('browser_set_bounds', { tabId, x, y, width, height, visible });
  },

  browser_navigate(tabId, url) {
    return callApi('browser_navigate', { tabId, url });
  },

  browser_back(tabId) {
    return callApi('browser_back', { tabId });
  },

  browser_forward(tabId) {
    return callApi('browser_forward', { tabId });
  },

  browser_reload(tabId) {
    return callApi('browser_reload', { tabId });
  },

  browser_close(tabId) {
    return callApi('browser_close', { tabId });
  },

  browser_focus(tabId) {
    return callApi('browser_focus', { tabId });
  },

  browser_sync_url(tabId) {
    return callApi('browser_sync_url', { tabId });
  },

  browser_capture_frame(tabId, x, y, width, height) {
    return callApi('browser_capture_frame', { tabId, x, y, width, height }, (value) => ({ dataUrl: value as string }));
  },

  browser_menu_selection(tabId, token) {
    return callApi('browser_menu_selection', { tabId, token }, (value) => ({ text: value as string }));
  },

  clear_browser_data() {
    return callApi('clear_browser_data', {});
  },

  sync_native_state(snapshot) {
    return callApi('sync_native_state', { snapshot });
  },

  get_mcp_status() {
    return callApi('get_mcp_status', {}, (value) => value as McpStatus);
  },

  set_mcp_settings(settings) {
    return callApi('set_mcp_settings', { settings }, (value) => value as McpStatus);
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
  void listen(EVENTS.ptyOutput, (event) => {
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
  void listen(EVENTS.fsChange, () => {
    window.dispatchEvent(new CustomEvent(EVENTS.fsChangeWindow));
  }).catch((error: unknown) => console.error('Failed to set up filesystem listener:', error));
}

function attachTasksListener(listen: TauriListen): void {
  void listen(EVENTS.tasksChange, (event) => {
    const payload = (event.payload ?? {}) as { workspace?: string };
    if (!payload.workspace) return;
    window.dispatchEvent(new CustomEvent(EVENTS.tasksChangeWindow, { detail: payload.workspace }));
  }).catch((error: unknown) => console.error('Failed to set up tasks listener:', error));
}

function attachWhiteboardsListener(listen: TauriListen): void {
  void listen(EVENTS.whiteboardsChange, (event) => {
    const payload = event.payload as WhiteboardChangeEvent | null;
    if (!payload || typeof payload.boardId !== 'string' || typeof payload.workspace !== 'string') return;
    window.dispatchEvent(new CustomEvent(EVENTS.whiteboardsChangeWindow, { detail: payload }));
  }).catch((error: unknown) => console.error('Failed to set up whiteboards listener:', error));
}

function attachTabListener(listen: TauriListen): void {
  void listen(EVENTS.tabOpen, (event) => {
    const payload = event.payload as { workspace?: string; type?: string } | null;
    if (!payload || typeof payload.type !== 'string' || typeof payload.workspace !== 'string') return;
    window.dispatchEvent(new CustomEvent(EVENTS.tabOpenWindow, { detail: payload }));
  }).catch((error: unknown) => console.error('Failed to set up tab open listener:', error));
  void listen(EVENTS.tabClose, (event) => {
    const payload = event.payload as { workspace?: string; tabId?: string } | null;
    if (!payload || typeof payload.tabId !== 'string' || typeof payload.workspace !== 'string') return;
    window.dispatchEvent(new CustomEvent(EVENTS.tabCloseWindow, { detail: payload }));
  }).catch((error: unknown) => console.error('Failed to set up tab close listener:', error));
}

function attachBrowserListener(listen: TauriListen): void {
  void listen(EVENTS.browserState, (event) => {
    const payload = event.payload as BrowserStateEvent | null;
    if (!payload || typeof payload.tabId !== 'string') return;
    window.dispatchEvent(new CustomEvent(EVENTS.browserStateWindow, { detail: payload }));
  }).catch((error: unknown) => console.error('Failed to set up browser listener:', error));
  void listen(EVENTS.browserMenu, (event) => {
    const payload = event.payload as BrowserMenuEvent | null;
    if (!payload || typeof payload.tabId !== 'string') return;
    window.dispatchEvent(new CustomEvent(EVENTS.browserMenuWindow, { detail: payload }));
  }).catch((error: unknown) => console.error('Failed to set up browser menu listener:', error));
  void listen(EVENTS.browserMenuPrepare, (event) => {
    const payload = event.payload as { tabId?: string } | null;
    if (!payload || typeof payload.tabId !== 'string') return;
    window.dispatchEvent(new CustomEvent(EVENTS.browserMenuPrepareWindow, { detail: { tabId: payload.tabId } }));
  }).catch((error: unknown) => console.error('Failed to set up browser menu prepare listener:', error));
}

function setupListeners(): void {
  const listen = getListen();
  if (listen) {
    attachPtyListener(listen);
    attachFsListener(listen);
    attachTasksListener(listen);
    attachWhiteboardsListener(listen);
    attachBrowserListener(listen);
    attachTabListener(listen);
    return;
  }

  const timer = window.setInterval(() => {
    const ready = getListen();
    if (!ready) return;
    window.clearInterval(timer);
    attachPtyListener(ready);
    attachFsListener(ready);
    attachTasksListener(ready);
    attachWhiteboardsListener(ready);
    attachBrowserListener(ready);
    attachTabListener(ready);
  }, 50);
  window.setTimeout(() => window.clearInterval(timer), 10000);
}

window.monolithApi = api;
setupListeners();
