export const EVENTS = {
  ptyOutput: 'pty-output',
  fsChange: 'fs-change',
  fsChangeWindow: 'monolith:fschange',
  tasksChange: 'tasks-change',
  browserState: 'browser-state',
  browserMenu: 'browser-menu',
  browserMenuPrepare: 'browser-menu-prepare',
  tasksChangeWindow: 'monolith:taskschange',
  browserStateWindow: 'monolith:browserstate',
  browserMenuWindow: 'monolith:browsermenu',
  browserMenuPrepareWindow: 'monolith:browsermenuprepare'
} as const;
