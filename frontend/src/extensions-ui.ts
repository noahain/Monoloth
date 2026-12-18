import { isDialogSuppressed, showChoice, showConfirm } from './dialog';
import {
  authModeLabel,
  connectionErrorMessage,
  credentialStorageLabel,
  editConnection,
  listConnectionRecords,
  listManagedLauncherRecords,
  listManagedRecords,
  removeConnection,
  saveManagedLauncherExecutable,
  stopManagedRecord
} from './extension-services';
import {
  extensionItems,
  extensionSafeMode,
  findExtension,
  permissionLabels,
  refreshExtensions,
  skinDisplayName,
  surfaceIconUrl
} from './extensions';
import { show as showToast } from './toast';
import type { ExtensionInfo, LocalServiceConnection, ManagedLauncher, ManagedService } from './tauri-bridge';

let installed = false;
let connections: LocalServiceConnection[] = [];
let managedServices: ManagedService[] = [];
let launchers: ManagedLauncher[] = [];

function renderRow(info: ExtensionInfo): HTMLElement {
  const row = document.createElement('div');
  row.className = 'extension-row';
  row.dataset.extensionId = info.id;

  if (info.type === 'surface' && !info.error) {
    const iconUrl = surfaceIconUrl(info);
    if (iconUrl) {
      const icon = document.createElement('img');
      icon.className = 'extension-row__icon';
      icon.alt = '';
      icon.src = iconUrl;
      icon.addEventListener('error', () => icon.remove(), { once: true });
      row.appendChild(icon);
    }
  }

  const main = document.createElement('div');
  main.className = 'extension-row__main';

  const title = document.createElement('div');
  title.className = 'extension-row__title';
  const name = document.createElement('span');
  name.textContent = info.name;
  title.appendChild(name);
  if (info.version) {
    const version = document.createElement('span');
    version.className = 'extension-row__version';
    version.textContent = `v${info.version}`;
    title.appendChild(version);
  }
  main.appendChild(title);

  const meta = document.createElement('div');
  meta.className = 'extension-row__meta';
  if (info.error) {
    meta.textContent = 'Unavailable';
  } else if (info.type === 'surface') {
    const parts = ['Surface'];
    if (info.author) parts.push(`By ${info.author}`);
    if (info.permissions.length > 0) {
      parts.push(permissionLabels(info.permissions).join(', '));
    } else {
      parts.push('No extra permissions');
    }
    meta.textContent = parts.join(' · ');
  } else {
    const parts = ['Theme'];
    if (info.extends) parts.push(`Base: ${skinDisplayName(info.extends)}`);
    if (info.author) parts.push(`By ${info.author}`);
    if (info.permissions.length > 0) parts.push(permissionLabels(info.permissions).join(', '));
    meta.textContent = parts.join(' · ');
  }
  main.appendChild(meta);

  if (info.description) {
    const description = document.createElement('div');
    description.className = 'extension-row__desc';
    description.textContent = info.description;
    main.appendChild(description);
  }

  if (info.error) {
    const error = document.createElement('div');
    error.className = 'extension-row__error';
    error.textContent = info.error;
    main.appendChild(error);
  }

  row.appendChild(main);

  const actions = document.createElement('div');
  actions.className = 'extension-row__actions';

  if (!info.error) {
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'btn btn--quiet';
    toggle.dataset.extensionAction = 'toggle';
    toggle.textContent = info.enabled ? 'Disable' : 'Enable';
    actions.appendChild(toggle);
  }

  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'btn btn--quiet';
  remove.dataset.extensionAction = 'remove';
  remove.textContent = 'Remove';
  actions.appendChild(remove);

  row.appendChild(actions);
  return row;
}

function renderGroup(
  key: string,
  title: string,
  items: ExtensionInfo[],
  emptyText: string
): HTMLElement {
  const group = document.createElement('div');
  group.className = 'extension-group';
  group.dataset.extensionGroup = key;
  const heading = document.createElement('div');
  heading.className = 'extension-group__title';
  heading.textContent = title;
  group.appendChild(heading);

  const list = document.createElement('div');
  list.className = 'extension-group__list';
  if (items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'extension-row__empty';
    empty.textContent = emptyText;
    list.appendChild(empty);
  } else {
    for (const info of items) list.appendChild(renderRow(info));
  }
  group.appendChild(list);
  return group;
}

function renderList(): void {
  const list = document.getElementById('extensions-list');
  if (!list) return;
  const safeHint = document.getElementById('extensions-safe-hint');
  if (safeHint) safeHint.hidden = !extensionSafeMode();

  list.textContent = '';
  const all = extensionItems();
  const themes = all.filter((item) => item.type === 'theme');
  const surfaces = all.filter((item) => item.type === 'surface');
  const unavailable = all.filter((item) => item.type !== 'theme' && item.type !== 'surface');
  list.appendChild(renderGroup('themes', 'Themes', themes, 'No themes installed yet.'));
  list.appendChild(renderGroup('surfaces', 'Surfaces', surfaces, 'No surfaces installed yet.'));
  if (unavailable.length > 0) {
    list.appendChild(renderGroup('unavailable', 'Unavailable', unavailable, ''));
  }
  renderConnections();
}

function connectionRow(options: {
  rowData: Record<string, string>;
  label: string;
  badge: string;
  baseUrl: string;
  meta: string;
  notice?: string;
  actions: Array<{ dataset: 'connectionAction' | 'managedAction'; value: string; label: string }>;
}): HTMLElement {
  const row = document.createElement('div');
  row.className = 'extension-connection';
  for (const [key, value] of Object.entries(options.rowData)) row.dataset[key] = value;

  const main = document.createElement('div');
  main.className = 'extension-connection__main';

  const title = document.createElement('div');
  title.className = 'extension-connection__title';
  const label = document.createElement('span');
  label.textContent = options.label;
  title.appendChild(label);
  const badge = document.createElement('span');
  badge.className = 'extension-connection__badge';
  badge.textContent = options.badge;
  title.appendChild(badge);
  main.appendChild(title);

  const address = document.createElement('div');
  address.className = 'extension-connection__address';
  address.textContent = options.baseUrl;
  main.appendChild(address);

  const meta = document.createElement('div');
  meta.className = 'extension-connection__meta';
  meta.textContent = options.meta;
  main.appendChild(meta);

  if (options.notice) {
    const notice = document.createElement('div');
    notice.className = 'extension-connection__error';
    notice.textContent = options.notice;
    main.appendChild(notice);
  }
  row.appendChild(main);

  const actions = document.createElement('div');
  actions.className = 'extension-row__actions';
  for (const action of options.actions) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn--quiet';
    button.dataset[action.dataset] = action.value;
    button.textContent = action.label;
    actions.appendChild(button);
  }
  row.appendChild(actions);
  return row;
}

function prepareList(rootId: string, listId: string, empty: boolean): HTMLElement | null {
  const root = document.getElementById(rootId);
  const list = document.getElementById(listId);
  if (!root || !list) return null;
  list.textContent = '';
  root.hidden = empty;
  return list;
}

function renderConnections(): void {
  const list = prepareList('extension-connections', 'extension-connections-list', connections.length === 0);
  if (!list) return;

  for (const connection of connections) {
    const owner = findExtension(connection.extensionId);
    const extensionName = owner?.name ?? connection.extensionId;
    const parts = [`For ${extensionName}`, credentialStorageLabel(connection)];
    if (connection.authMode === 'basic' && connection.username) {
      parts.splice(1, 0, `User ${connection.username}`);
    }
    const error = connectionErrorMessage(connection.id);
    list.appendChild(connectionRow({
      rowData: { connectionId: connection.id, extensionId: connection.extensionId },
      label: connection.label,
      badge: authModeLabel(connection.authMode),
      baseUrl: connection.baseUrl,
      meta: parts.join(' · '),
      notice: error ? `${error} Update the credentials and try again.` : undefined,
      actions: [
        { dataset: 'connectionAction', value: 'edit', label: 'Update credentials' },
        { dataset: 'connectionAction', value: 'remove', label: 'Remove' }
      ]
    }));
  }
}

async function refreshConnections(): Promise<void> {
  connections = await listConnectionRecords();
  renderConnections();
}

function renderManagedServices(): void {
  const list = prepareList('extension-managed', 'extension-managed-list', managedServices.length === 0);
  if (!list) return;

  for (const service of managedServices) {
    const owner = findExtension(service.extensionId);
    const parts = [`For ${owner?.name ?? service.extensionId}`, `Port ${service.port}`];
    if (service.workspaceRoot) parts.push(service.workspaceRoot);
    list.appendChild(connectionRow({
      rowData: { managedId: service.id },
      label: service.label,
      badge: 'Running',
      baseUrl: service.baseUrl,
      meta: parts.join(' · '),
      actions: [{ dataset: 'managedAction', value: 'stop', label: 'Stop' }]
    }));
  }
}

async function refreshManagedServices(): Promise<void> {
  managedServices = await listManagedRecords();
  renderManagedServices();
}

function renderLaunchers(): void {
  const list = prepareList('extension-launchers', 'extension-launchers-list', launchers.length === 0);
  if (!list) return;

  for (const launcher of launchers) {
    const row = document.createElement('div');
    row.className = 'extension-launcher-row';
    row.dataset.extensionId = launcher.extensionId;
    row.dataset.service = launcher.service;

    const main = document.createElement('div');
    main.className = 'extension-launcher__main';
    const title = document.createElement('span');
    title.className = 'extension-launcher__title';
    title.textContent = launcher.name;
    const meta = document.createElement('span');
    meta.className = 'extension-launcher__meta';
    meta.textContent = `${launcher.extensionName} declares this service. Monoloth runs its command on a loopback port with generated credentials; only surfaces with the launch-service permission can ask to start it.`;
    main.append(title, meta);

    const control = document.createElement('div');
    control.className = 'extension-launcher__control';
    const input = document.createElement('input');
    input.className = 'field';
    input.dataset.launcherExecutable = '';
    input.value = launcher.executable;
    input.placeholder = launcher.executable;
    input.setAttribute('aria-label', `${launcher.name} executable`);
    input.autocomplete = 'off';
    input.spellcheck = false;
    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'btn btn--quiet';
    save.dataset.launcherSave = '';
    save.textContent = 'Save';
    control.append(input, save);
    row.append(main, control);
    list.appendChild(row);
  }
}

async function refreshLaunchers(): Promise<void> {
  launchers = await listManagedLauncherRecords();
  renderLaunchers();
}

async function saveLauncherExecutable(
  extensionId: string,
  service: string,
  input: HTMLInputElement
): Promise<void> {
  const result = await saveManagedLauncherExecutable(extensionId, service, input.value);
  if (!result.ok) {
    showToast(result.error || 'Could not save the executable');
    return;
  }
  input.value = result.executable ?? input.value;
  showToast('Launcher executable saved');
}

export function renderExtensionsPanel(): void {
  renderList();
  void refreshConnections();
  void refreshManagedServices();
  void refreshLaunchers();
}

export async function refreshExtensionsPanel(): Promise<void> {
  const ok = await refreshExtensions();
  if (!ok) showToast('Could not load extensions');
  [connections, managedServices, launchers] = await Promise.all([
    listConnectionRecords(),
    listManagedRecords(),
    listManagedLauncherRecords()
  ]);
  renderList();
  renderManagedServices();
  renderLaunchers();
}

async function installPath(path: string): Promise<void> {
  const inspected = await window.monolithApi.inspect_extension(path);
  if (!inspected.success || !inspected.manifest) {
    showToast(inspected.error || 'Could not read extension');
    return;
  }
  const manifest = inspected.manifest;
  const existing = findExtension(manifest.id);
  const warning = manifest.type === 'surface'
    ? 'Surfaces run bundled HTML and JavaScript in an isolated frame. Only install surface packs from creators you trust.'
    : 'Themes can change the entire interface. Only install themes from creators you trust.';
  const prefKey = existing ? 'confirmUpdateExtension' : 'confirmInstallExtension';
  let proceed = true;
  if (!isDialogSuppressed(prefKey)) {
    proceed = existing
      ? await showConfirm(
          `Update ${existing.name}?`,
          `Version ${existing.version} is installed. Replace it with version ${manifest.version}? ${warning}`,
          { prefKey }
        )
      : await showConfirm(`Install ${manifest.name}?`, warning, { prefKey });
  }
  if (!proceed) return;
  const result = await window.monolithApi.install_extension(path, Boolean(existing));
  if (!result.success) {
    showToast(result.error || 'Extension could not be installed');
    return;
  }
  await refreshExtensions();
  renderList();
  void refreshConnections();
  void refreshManagedServices();
  void refreshLaunchers();
  showToast(existing ? `Updated ${manifest.name}` : `Installed ${manifest.name}`);
}

async function installFromFile(): Promise<void> {
  const picked = await window.monolithApi.native_pick_file('Extensions|*.zip');
  if (picked.success && picked.path) await installPath(picked.path);
}

async function installFromFolder(): Promise<void> {
  const picked = await window.monolithApi.native_pick_directory();
  if (picked.success && picked.path) await installPath(picked.path);
}

async function openExtensionsFolder(): Promise<void> {
  const folder = await window.monolithApi.get_extensions_folder();
  if (!folder.success || !folder.path) {
    showToast(folder.error || 'Could not locate extensions folder');
    return;
  }
  const opened = await window.monolithApi.open_in_explorer(folder.path);
  if (!opened.success) showToast(opened.error || 'Could not open extensions folder');
}

async function toggleExtension(id: string): Promise<void> {
  const info = findExtension(id);
  if (!info) return;
  const result = await window.monolithApi.set_extension_enabled(id, !info.enabled);
  if (!result.success) {
    showToast(result.error || 'Could not change extension');
    return;
  }
  await refreshExtensions();
  renderList();
  void refreshConnections();
}

async function removeExtension(id: string): Promise<void> {
  const info = findExtension(id);
  if (!info) return;
  let choice = 0;
  if (!isDialogSuppressed('confirmRemoveExtension')) {
    choice = await showChoice(`Remove ${info.name}?`, [
      'Remove',
      'Remove and delete saved data',
      'Cancel'
    ], { prefKey: 'confirmRemoveExtension' });
  }
  if (choice !== 0 && choice !== 1) return;
  const result = await window.monolithApi.remove_extension(id, choice === 1);
  if (!result.success) {
    showToast(result.error || 'Could not remove extension');
    return;
  }
  await refreshExtensions();
  renderList();
  void refreshConnections();
  void refreshManagedServices();
  void refreshLaunchers();
  showToast(`Removed ${info.name}`);
}

async function updateConnection(connection: LocalServiceConnection): Promise<void> {
  const owner = findExtension(connection.extensionId);
  await editConnection(connection.extensionId, owner?.name ?? connection.extensionId, connection);
  await refreshConnections();
}

async function removeConnectionRow(connection: LocalServiceConnection): Promise<void> {
  const owner = findExtension(connection.extensionId);
  const prefKey = 'confirmRemoveConnection';
  const confirmed = isDialogSuppressed(prefKey) || await showConfirm(
    `Remove ${connection.label}?`,
    `Remove this connection from ${owner?.name ?? connection.extensionId}? Streams using it will be closed.`,
    { destructive: true, prefKey }
  );
  if (!confirmed) return;
  const result = await removeConnection(connection.extensionId, connection.id);
  if (!result.ok) {
    showToast(result.error || 'Could not remove connection');
    return;
  }
  await refreshConnections();
}

export function initExtensionsUi(): void {
  if (installed) return;
  installed = true;

  document.getElementById('extensions-install-file')?.addEventListener('click', () => {
    void installFromFile();
  });
  document.getElementById('extensions-install-folder')?.addEventListener('click', () => {
    void installFromFolder();
  });
  document.getElementById('extensions-open-folder')?.addEventListener('click', () => {
    void openExtensionsFolder();
  });
  document.getElementById('extensions-list')?.addEventListener('click', (event) => {
    const target = event.target as HTMLElement;
    const button = target.closest<HTMLButtonElement>('[data-extension-action]');
    const row = button?.closest<HTMLElement>('.extension-row');
    const id = row?.dataset.extensionId;
    if (!button || !id) return;
    if (button.dataset.extensionAction === 'toggle') void toggleExtension(id);
    if (button.dataset.extensionAction === 'remove') void removeExtension(id);
  });
  document.getElementById('extension-connections-list')?.addEventListener('click', (event) => {
    const target = event.target as HTMLElement;
    const button = target.closest<HTMLButtonElement>('[data-connection-action]');
    const row = button?.closest<HTMLElement>('.extension-connection');
    const id = row?.dataset.connectionId;
    const connection = connections.find((entry) => entry.id === id);
    if (!button || !connection) return;
    if (button.dataset.connectionAction === 'edit') void updateConnection(connection);
    if (button.dataset.connectionAction === 'remove') void removeConnectionRow(connection);
  });
  document.getElementById('extension-managed-list')?.addEventListener('click', (event) => {
    const target = event.target as HTMLElement;
    const button = target.closest<HTMLButtonElement>('[data-managed-action]');
    const row = button?.closest<HTMLElement>('.extension-connection');
    const id = row?.dataset.managedId;
    if (!button || !id || button.dataset.managedAction !== 'stop') return;
    void stopManagedRecord(id).then((result) => {
      if (!result.ok) {
        showToast(result.error || 'Could not stop the managed service');
        return;
      }
      void refreshManagedServices();
      showToast('Managed service stopped');
    });
  });
  const launcherList = document.getElementById('extension-launchers-list');
  launcherList?.addEventListener('click', (event) => {
    const target = event.target as HTMLElement;
    const button = target.closest<HTMLButtonElement>('[data-launcher-save]');
    const row = button?.closest<HTMLElement>('.extension-launcher-row');
    const input = row?.querySelector<HTMLInputElement>('[data-launcher-executable]');
    const extensionId = row?.dataset.extensionId;
    const service = row?.dataset.service;
    if (!button || !row || !input || !extensionId || !service) return;
    void saveLauncherExecutable(extensionId, service, input);
  });
  launcherList?.addEventListener('keydown', (event) => {
    const keyboard = event as KeyboardEvent;
    if (keyboard.key !== 'Enter') return;
    const input = (event.target as HTMLElement).closest<HTMLInputElement>('[data-launcher-executable]');
    const row = input?.closest<HTMLElement>('.extension-launcher-row');
    const extensionId = row?.dataset.extensionId;
    const service = row?.dataset.service;
    if (!input || !extensionId || !service) return;
    keyboard.preventDefault();
    void saveLauncherExecutable(extensionId, service, input);
  });
  window.addEventListener('monolith:connectionschange', () => {
    void refreshConnections();
  });
  window.addEventListener('monolith:managedchange', () => {
    void refreshManagedServices();
  });
}
