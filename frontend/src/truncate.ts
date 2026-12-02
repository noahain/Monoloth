const TAIL_CHARS = 4;
const SOLO_WIDTH = 64;

const fullTexts = new WeakMap<HTMLElement, string>();

function render(element: HTMLElement, solo: boolean): void {
  const text = fullTexts.get(element);
  if (text == null) return;

  const head = element.querySelector<HTMLElement>('.trunc__head');
  const tail = element.querySelector<HTMLElement>('.trunc__tail');
  if (!head || !tail) return;

  const split = !solo && text.length > TAIL_CHARS;
  const nextHead = split ? text.slice(0, -TAIL_CHARS) : text;
  const nextTail = split ? text.slice(-TAIL_CHARS) : '';

  if (head.textContent !== nextHead) head.textContent = nextHead;
  if (tail.textContent !== nextTail) tail.textContent = nextTail;
  element.classList.toggle('trunc--solo', solo);
}

export function middleEllipsis(element: HTMLElement, text: string): void {
  fullTexts.set(element, text);
  element.textContent = '';

  const headEl = document.createElement('span');
  headEl.className = 'trunc__head';

  const tailEl = document.createElement('span');
  tailEl.className = 'trunc__tail';

  element.append(headEl, tailEl);
  render(element, element.classList.contains('trunc--solo'));
}

/* When the label is too narrow for both ends, show the whole text with a
   single end ellipsis and drop the tail. */
export function watchMiddleEllipsis(element: HTMLElement, minWidth = SOLO_WIDTH): void {
  if (typeof ResizeObserver === 'undefined') return;

  const update = (): void => {
    render(element, element.clientWidth < minWidth);
  };

  update();
  new ResizeObserver(update).observe(element);
}
