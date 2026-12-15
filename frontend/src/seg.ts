import { placePillFluid } from './motion';

export function syncSegIndicator(container: HTMLElement | null, instant = false): void {
  if (!container || container.offsetWidth === 0) return;

  let indicator = container.querySelector<HTMLElement>(':scope > .seg__indicator');
  if (!indicator) {
    indicator = document.createElement('span');
    indicator.className = 'seg__indicator';
    container.insertBefore(indicator, container.firstChild);
    container.classList.add('has-indicator');
  }

  const pill = indicator;
  const active = container.querySelector<HTMLElement>('button[aria-pressed="true"]');
  const place = (): void => {
    if (!active) {
      pill.style.width = '0px';
      return;
    }
    if (instant) placePillFluid(pill, active.offsetLeft, active.offsetWidth, true);
    else if (pill.style.width && placePillFluid(pill, active.offsetLeft, active.offsetWidth, false)) {
      return;
    }
    pill.style.left = `${active.offsetLeft}px`;
    pill.style.width = `${active.offsetWidth}px`;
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
