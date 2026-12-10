// jsdom has no layout. The rich-text editor (ProseMirror) asks for rects when it scrolls the
// cursor into view, sometimes after a test has finished, and pastes need a ClipboardEvent.
// Import this in any test that renders RichTextEditor.
const noRects = () => [] as unknown as DOMRectList;
const zeroRect = () => new DOMRect(0, 0, 0, 0);

if (typeof Element !== "undefined") {
  Element.prototype.getClientRects ??= noRects;
  Range.prototype.getClientRects ??= noRects;
  Range.prototype.getBoundingClientRect ??= zeroRect;
  (globalThis as Record<string, unknown>).ClipboardEvent ??= class extends Event {
    clipboardData = null;
  };
}

export {};
