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
