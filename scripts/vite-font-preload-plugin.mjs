/**
 * Preloads the web fonts every page paints with (p3.02). Without it the browser finds a font
 * only after the CSS has downloaded and the first text has been laid out, which on a phone
 * pushes the largest text paint back by a full round trip. `patterns` match the hashed
 * file names in the build (e.g. /^fraunces-latin-opsz-normal-.*\.woff2$/), so a renamed or
 * dropped font fails the build instead of preloading nothing.
 */
export function createFontPreloadPlugin({ patterns }) {
  return {
    name: "font-preload",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(_html, ctx) {
        if (!ctx.bundle) return [];
        const files = Object.keys(ctx.bundle);
        return patterns.map((pattern) => {
          const file = files.find((name) => pattern.test(name.split("/").pop() ?? ""));
          if (!file) throw new Error(`font-preload: no built font matches ${pattern}`);
          return {
            tag: "link",
            attrs: {
              rel: "preload",
              href: `/${file}`,
              as: "font",
              type: "font/woff2",
              crossorigin: "",
            },
            injectTo: "head",
          };
        });
      },
    },
  };
}
