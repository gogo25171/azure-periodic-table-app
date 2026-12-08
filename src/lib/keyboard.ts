/* src/lib/keyboard.ts */

/** The parts of a DOM element the shortcut check reads (keeps it testable). */
type TargetLike = { tagName?: string; isContentEditable?: boolean } | null;

/** The parts of a KeyboardEvent the shortcut check reads. */
type KeyLike = {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  target: unknown;
};

/** True when the visitor is typing in a field: single-key shortcuts must stay off. */
export function isTypingTarget(target: TargetLike): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = (target.tagName ?? '').toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

/** `/` focuses the search box, unless a modifier is held or a field has the focus. */
export function isSearchShortcut(event: KeyLike): boolean {
  return (
    event.key === '/' &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !isTypingTarget(event.target as TargetLike)
  );
}
