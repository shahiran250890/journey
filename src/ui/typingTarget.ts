const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

export interface TextEntryLike {
  tagName?: string;
  type?: string;
  isContentEditable?: boolean;
}

/**
 * True when gameplay keys should be ignored: a text field, or any focused
 * control inside a character sheet (or another `[data-blocks-gameplay]` panel).
 */
export function blocksGameplayInput(target: object | null): boolean {
  if (isTextEntryTarget(target)) return true;
  if (target === null) return false;
  const element = target as { closest?: (selector: string) => unknown };
  return typeof element.closest === 'function' && element.closest('[data-blocks-gameplay]') != null;
}

export function isTextEntryTarget(target: object | null): boolean {
  if (target === null) return false;
  const element = target as TextEntryLike;
  if (element.isContentEditable === true) return true;
  const tag = typeof element.tagName === 'string' ? element.tagName.toUpperCase() : '';
  if (tag === 'TEXTAREA') return true;
  if (tag !== 'INPUT') return false;
  const type =
    typeof element.type === 'string' && element.type !== '' ? element.type.toLowerCase() : 'text';
  return !NON_TEXT_INPUT_TYPES.has(type);
}

/**
 * Blurs whatever has focus so gameplay keys reach the game again. The page
 * body is left alone. Returns true when something was blurred.
 */
export function releaseFocus(active: object | null, body: object | null): boolean {
  if (active === null || active === body) return false;
  const element = active as { blur?: () => void };
  if (typeof element.blur !== 'function') return false;
  element.blur();
  return true;
}
