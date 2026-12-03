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
 * True when WASD should be ignored because the player is typing.
 * Checkboxes, radios, ranges, and selects do not count.
 */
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
