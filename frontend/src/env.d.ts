export {};

declare global {
  interface Window {
    __monolithGuardPrefs?: {
      confirmDirtyClose?: boolean;
      confirmSplitClose?: boolean;
      confirmAgentClose?: boolean;
    };
    __monolithAgentSettings?: {
      default?: string;
      custom?: Array<{ name: string; command: string }>;
      pickOnNewTab?: boolean;
    };
    MonolothTooltip?: { init(): void; scan(container: Element): void };
    MonolothUpdater?: { init(): void; checkFromFooter(): void };
  }
}
