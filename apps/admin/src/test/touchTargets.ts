/**
 * jsdom has no layout, so the 44px rule is checked through the kit's size classes: every
 * interactive element must carry one of the classes that set a 44px (or larger) minimum height.
 * The admin Playwright check (e2e/admin-ui-kit.spec.ts) measures the real boxes.
 */
const TARGET_CLASS = /(^|\s)(min-h-11|h-11|min-h-13|min-h-16)(\s|$)/;
const INTERACTIVE =
  'button, select, textarea, a[href], input:not([type="hidden"]), [role="radio"], [role="tab"], [role="switch"]';

export function undersizedTargets(root: ParentNode = document.body): string[] {
  return Array.from(root.querySelectorAll<HTMLElement>(INTERACTIVE))
    .filter((element) => !TARGET_CLASS.test(element.getAttribute("class") ?? ""))
    .map(
      (element) =>
        `${element.tagName.toLowerCase()} "${element.getAttribute("aria-label") ?? element.textContent?.trim() ?? ""}"`,
    );
}

/** Classes that would let flexbox squeeze or a scroller hide part of a label. */
const CLIPPING =
  /(^|\s)(overflow-x-auto|overflow-x-hidden|overflow-hidden|overflow-auto|truncate)(\s|$)/;

/** A label that can never be cut off: no wrapping, no shrinking, no clipping ancestor up to `stop`. */
export function canClip(element: HTMLElement, stop: HTMLElement): boolean {
  const own = element.getAttribute("class") ?? "";
  if (!/(^|\s)whitespace-nowrap(\s|$)/.test(own) || !/(^|\s)shrink-0(\s|$)/.test(own)) return true;
  let node: HTMLElement | null = element.parentElement;
  while (node && node !== stop) {
    if (CLIPPING.test(node.getAttribute("class") ?? "")) return true;
    node = node.parentElement;
  }
  return false;
}
