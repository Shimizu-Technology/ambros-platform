import { Extension, type AnyExtension, type Editor } from "@tiptap/core";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import StarterKit from "@tiptap/starter-kit";
import Code from "@tiptap/extension-code";
import { Markdown } from "@tiptap/markdown";
import { safeHref, type RichTextPreset } from "@ambros/rich-text";

export type { RichTextPreset };

/**
 * What each preset lets staff add (the public renderer in packages/rich-text allows the same):
 * - full: bold, italic, heading, subheading, bulleted and numbered lists, links
 * - body: bold, italic, lists, links
 * - short: bold, italic, links, one paragraph
 */
export const PRESET_TOOLS: Record<RichTextPreset, { headings: boolean; lists: boolean }> = {
  full: { headings: true, lists: true },
  body: { headings: false, lists: true },
  short: { headings: false, lists: false },
};

// Stored inline code (the Privacy seed has `cg_age`) keeps its markdown so the seed round-trips,
// but it has no button and pasted <code> never becomes code: it pastes as plain words.
const StoredCodeOnly = Code.extend({
  parseHTML() {
    return [];
  },
  addKeyboardShortcuts() {
    return {};
  },
  addInputRules() {
    return [];
  },
  addPasteRules() {
    return [];
  },
});

const guardKey = new PluginKey("richTextPresetGuard");

/**
 * Keeps the document inside the preset after every change, whatever made it (typing, a keyboard
 * shortcut, pasted Word or web content): links must pass `safeHref`, headings exist only in
 * `full`, and `short` is plain paragraphs.
 */
function presetGuard(preset: RichTextPreset) {
  const tools = PRESET_TOOLS[preset];
  return Extension.create({
    name: "richTextPresetGuard",
    addKeyboardShortcuts(): Record<string, () => boolean> {
      // One paragraph only: Enter does nothing in short text.
      if (preset !== "short") return {};
      return { Enter: () => true, "Shift-Enter": () => true, "Mod-Enter": () => true };
    },
    addProseMirrorPlugins() {
      return [
        new Plugin({
          key: guardKey,
          props: {
            // Table cells paste as one line of text; keep a space between them.
            transformPastedHTML: (html) => html.replace(/<\/t[dh]>/gi, " $&"),
          },
          appendTransaction(transactions, _old, state) {
            if (!transactions.some((tr) => tr.docChanged)) return null;
            return sanitizeDocument(state.tr, state.doc, preset, tools);
          },
        }),
      ];
    },
  });
}

/** Removes anything the preset doesn't allow. Returns null when the document is already clean. */
export function sanitizeDocument(
  tr: Transaction,
  doc: PMNode,
  preset: RichTextPreset,
  tools = PRESET_TOOLS[preset],
): Transaction | null {
  const schema = doc.type.schema;
  const linkType = schema.marks.link;
  const paragraph = schema.nodes.paragraph!;
  let changed = false;

  if (linkType) {
    doc.descendants((node, pos) => {
      if (!node.isText) return;
      const link = node.marks.find((mark) => mark.type === linkType);
      if (link && !safeHref(String(link.attrs.href ?? ""))) {
        tr.removeMark(pos, pos + node.nodeSize, link);
        changed = true;
      }
    });
  }

  if (preset === "short") {
    let hasBreak = false;
    doc.descendants((node) => {
      if (node.type.name === "hardBreak") hasBreak = true;
    });
    const single = doc.childCount === 1 && doc.firstChild?.type === paragraph;
    if (!single || hasBreak) {
      // One line only: every line, list item, heading or line break (typed or pasted) joins
      // into one paragraph with a space between, keeping bold, italic and links.
      const parts: PMNode[] = [];
      tr.doc.descendants((node) => {
        if (node.isTextblock) {
          if (node.content.size > 0) {
            if (parts.length) parts.push(schema.text(" "));
            node.content.forEach((child) =>
              parts.push(child.type.name === "hardBreak" ? schema.text(" ") : child),
            );
          }
          return false;
        }
        return true;
      });
      tr.replaceWith(0, tr.doc.content.size, paragraph.create(null, parts));
      changed = true;
    }
  } else if (!tools.headings && schema.nodes.heading) {
    tr.doc.descendants((node, pos) => {
      if (node.type === schema.nodes.heading) {
        tr.setNodeMarkup(pos, paragraph);
        changed = true;
      }
    });
  }

  return changed ? tr : null;
}

/**
 * Extensions for a preset. The schema always knows headings and lists (so stored text never
 * fails to load); the guard and the toolbar decide what staff can add.
 */
export function richTextExtensions(preset: RichTextPreset): AnyExtension[] {
  return [
    StarterKit.configure({
      blockquote: false,
      codeBlock: false,
      horizontalRule: false,
      strike: false,
      underline: false,
      code: false,
      trailingNode: false,
      heading: { levels: [1, 2] },
      link: {
        openOnClick: false,
        autolink: false,
        linkOnPaste: true,
        defaultProtocol: "https",
        isAllowedUri: (url) => safeHref(url) !== null,
        HTMLAttributes: { target: null, rel: null },
      },
    }),
    StoredCodeOnly,
    Markdown,
    // Runs after Markdown has set up `editor.markdown` (lower priority runs later).
    Extension.create({
      name: "richTextEncoding",
      priority: 50,
      onBeforeCreate() {
        installTextEncoding(this.editor);
      },
    }),
    presetGuard(preset),
  ];
}

// Literal text must never turn into a tag or an entity when the markdown is read again, so "<"
// and ">" are escaped; but a plain "&" ("Advertising & Marketing") stays as typed so stored text
// round-trips unchanged. TipTap's default escapes every "&" as "&amp;".
function encodeText(text: string): string {
  return text
    .replace(/&(?=#?[a-z0-9]+;)/gi, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/([\\`*_[\]~])/g, "\\$1");
}

interface MarkdownManagerLike {
  codeTypes: Set<string>;
  encodeTextForMarkdown: (
    text: string,
    node: { marks?: Array<string | { type: string }> },
    parentNode?: { type?: string } | null,
  ) => string;
}

/** Call once after the editor is created (the Markdown extension sets `editor.markdown`). */
export function installTextEncoding(editor: Editor) {
  const manager = (editor as unknown as { markdown?: MarkdownManagerLike }).markdown;
  if (!manager) return;
  manager.encodeTextForMarkdown = (text, node, parentNode) => {
    const inCode =
      (parentNode?.type != null && manager.codeTypes.has(parentNode.type)) ||
      (node.marks ?? []).some((m) => manager.codeTypes.has(typeof m === "string" ? m : m.type));
    return inCode ? text : encodeText(text);
  };
}

/** The editor's content as stored markdown. */
export function editorMarkdown(editor: Editor): string {
  return (editor as unknown as { getMarkdown(): string }).getMarkdown();
}
