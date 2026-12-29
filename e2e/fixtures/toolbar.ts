import { expect, type Page } from "@playwright/test";

export const phones = [
  { width: 440, height: 768, other: 860 },
  { width: 390, height: 664, other: 745 },
  { width: 440, height: 860, other: 768 },
];

// A toolbar resize can move a reader even if another block shrinks by as much.
// Compare document coordinates of in-flow boxes as well as the total height.
export async function checkToolbar(page: Page, phone: (typeof phones)[number]) {
  const { width, height, other } = phone;
  await page.evaluate(() => document.fonts.ready);
  const measure = () =>
    page.evaluate(
      async (limit) => {
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        const boxes: number[][] = [];
        function visit(el: HTMLElement) {
          if (["fixed", "sticky", "absolute"].includes(getComputedStyle(el).position)) return;
          // Layout offsets exclude the decorative transforms on scroll reveals.
          if (el.offsetHeight && el.getBoundingClientRect().top < limit) {
            let top = 0;
            for (
              let node: HTMLElement | null = el;
              node;
              node = node.offsetParent as HTMLElement | null
            ) {
              top += node.offsetTop;
            }
            boxes.push([top, el.offsetHeight]);
          }
          for (const child of el.children) if (child instanceof HTMLElement) visit(child);
        }
        visit(document.querySelector("main")!);
        return { height: document.documentElement.scrollHeight, scrollY: window.scrollY, boxes };
      },
      Math.min(height, other),
    );
  for (const fraction of [0.12, 0.5, 0.88]) {
    await page.evaluate(
      ({ fraction, limit }) => {
        window.scrollTo({
          top: (document.documentElement.scrollHeight - limit) * fraction,
          behavior: "instant",
        });
      },
      { fraction, limit: Math.max(height, other) },
    );
    const before = await measure();
    expect(before.boxes.length).toBeGreaterThan(1);
    for (const next of [other, height]) {
      await page.setViewportSize({ width, height: next });
      const after = await measure();
      expect(after.height, `page at ${fraction}, height ${next}`).toBe(before.height);
      expect(after.scrollY, `scroll position at ${fraction}, height ${next}`).toBe(before.scrollY);
      expect(after.boxes).toEqual(before.boxes);
    }
  }
}
