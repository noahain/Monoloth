export {};

declare global {
  interface Window {
    __monolithGuardPrefs?: {
      [key: string]: boolean | undefined;
      confirmDirtyClose?: boolean;
      confirmAgentClose?: boolean;
    };
    __monolithAgentSettings?: {
      default?: string;
      custom?: Array<{ name: string; command: string }>;
      pickOnNewTab?: boolean;
      webgl?: boolean;
    };
    __monolithSidebarSettings?: {
      fileIcons?: 'mono' | 'color' | 'off';
      iconSaturation?: number;
      folderIcons?: boolean;
      externalDrop?: 'copy' | 'move';
    };
    __monolithWorkspaceSettings?: {
      saveState?: boolean;
      cacheLimit?: number;
      keepLoaded?: 'off' | 'dynamic' | 'on';
      customButtons?: Array<{ name: string; command: string }>;
    };
    __monolithTerminalSettings?: {
      shell?: string;
      scrollback?: number;
      fontSize?: number;
      webgl?: boolean;
    };
    MonolothMenuFusion?: typeof import('./context-menu').createMenuFusion;
    MonolothTooltip?: { init(): void; scan(container: Element): void };
    MonolothUpdater?: { init(): void; checkFromFooter(): void };
  }
}
