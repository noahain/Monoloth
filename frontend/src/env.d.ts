export {};

declare global {
  interface Window {
    __monolithGuardPrefs?: {
      confirmDirtyClose?: boolean;
      confirmSplitClose?: boolean;
      confirmAgentClose?: boolean;
    };
  }
}
