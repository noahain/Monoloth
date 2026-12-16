interface IndicatorSpec {
  active: string;
  indicator: string;
  vertical?: boolean;
}

function lensBusy(container: HTMLElement): boolean {
  return container.classList.contains('is-holding')
    || container.classList.contains('is-dragging')
    || container.classList.contains('is-pulsing');
}

function syncIndicator(container: HTMLElement | null, instant: boolean, spec: IndicatorSpec): void {
  if (!container || container.offsetWidth === 0) return;

  let indicator = container.querySelector<HTMLElement>(`:scope > .${spec.indicator}`);
  if (!indicator) {
    indicator = document.createElement('span');
    indicator.className = spec.indicator;
    container.insertBefore(indicator, container.firstChild);
    container.classList.add('has-indicator');
  }

  const pill = indicator;
  const active = container.querySelector<HTMLElement>(spec.active);
  const place = (): void => {
    if (lensBusy(container)) return;
    if (!active) {
      if (spec.vertical) pill.style.height = '0px';
      else pill.style.width = '0px';
      return;
    }
    pill.style.left = `${active.offsetLeft}px`;
    if (spec.vertical) {
      pill.style.top = `${active.offsetTop}px`;
      pill.style.width = `${active.offsetWidth}px`;
      pill.style.height = `${active.offsetHeight}px`;
    } else {
      pill.style.width = `${active.offsetWidth}px`;
    }
  };

  if (!instant) {
    place();
    return;
  }

  pill.classList.add('is-instant');
  place();
  pill.getBoundingClientRect();
  requestAnimationFrame(() => pill.classList.remove('is-instant'));
}

export function syncSegIndicator(container: HTMLElement | null, instant = false): void {
  syncIndicator(container, instant, { active: 'button[aria-pressed="true"]', indicator: 'seg__indicator' });
}

export function syncNavIndicator(container: HTMLElement | null, instant = false): void {
  syncIndicator(container, instant, {
    active: 'button.is-active',
    indicator: 'settings__nav-indicator',
    vertical: true
  });
}

export interface CardItem {
  card: HTMLElement;
  button: HTMLElement;
}

export interface CardRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export const CARD_LIST_SELECTOR = '.skin-list, .color-list, .agent-list';

export function cardItems(container: HTMLElement): CardItem[] {
  if (container.classList.contains('color-list')) {
    return [...container.querySelectorAll<HTMLElement>(':scope > .color-option > .color-option__pick')]
      .map((pick) => ({ card: pick, button: pick }));
  }
  if (container.classList.contains('agent-list')) {
    return [...container.querySelectorAll<HTMLElement>(':scope > .agent-choice')].flatMap((card) => {
      const pick = card.querySelector<HTMLElement>(':scope > .agent-choice__pick');
      return pick ? [{ card, button: pick }] : [];
    });
  }
  return [...container.querySelectorAll<HTMLElement>(':scope > .skin-option')]
    .map((button) => ({ card: button, button }));
}

export function cardRect(container: HTMLElement, card: HTMLElement): CardRect {
  let left = 0;
  let top = 0;
  let node: HTMLElement | null = card;
  while (node && node !== container) {
    left += node.offsetLeft;
    top += node.offsetTop;
    node = node.offsetParent as HTMLElement | null;
  }
  return {
    left,
    top,
    width: card.offsetWidth,
    height: card.offsetHeight
  };
}

export function syncCardIndicator(container: HTMLElement | null, instant = false): void {
  if (!container || container.offsetWidth === 0) return;

  let indicator = container.querySelector<HTMLElement>(':scope > .card-indicator');
  if (!indicator) {
    indicator = document.createElement('span');
    indicator.className = 'card-indicator';
    container.appendChild(indicator);
    container.classList.add('has-card-indicator');
  }

  const pill = indicator;
  const active = cardItems(container).find((item) => item.button.getAttribute('aria-pressed') === 'true');
  const place = (): void => {
    if (lensBusy(container)) return;
    if (!active) {
      pill.style.opacity = '0';
      pill.style.width = '0px';
      pill.style.height = '0px';
      return;
    }
    pill.style.opacity = '';
    const rect = cardRect(container, active.card);
    pill.style.left = `${rect.left}px`;
    pill.style.top = `${rect.top}px`;
    pill.style.width = `${rect.width}px`;
    pill.style.height = `${rect.height}px`;
  };

  if (!instant) {
    place();
    return;
  }

  pill.classList.add('is-instant');
  place();
  pill.getBoundingClientRect();
  requestAnimationFrame(() => pill.classList.remove('is-instant'));
}

export function syncCardIndicators(instant = false): void {
  document.querySelectorAll<HTMLElement>(CARD_LIST_SELECTOR).forEach((container) => {
    syncCardIndicator(container, instant);
  });
}
