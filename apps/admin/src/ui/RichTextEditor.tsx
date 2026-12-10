import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import { EditorState } from "@tiptap/pm/state";
import {
  Bold,
  Heading1,
  Heading2,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  Redo2,
  Undo2,
} from "lucide-react";
import { normalizeLinkInput } from "@ambros/rich-text";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { Field, TextInput } from "./Field";
import { cx } from "./cx";
import {
  editorMarkdown,
  PRESET_TOOLS,
  richTextExtensions,
  sanitizeDocument,
  type RichTextPreset,
} from "./richTextExtensions";

export interface RichTextEditorProps {
  label: ReactNode;
  /** One line under the label that says what goes here. */
  help?: ReactNode;
  error?: string | null;
  /** The stored text. Staff never see it as code: the editor shows the formatting. */
  value: string;
  onChange: (value: string) => void;
  preset?: RichTextPreset;
  disabled?: boolean;
  /** How tall the writing area starts: roomy for legal pages, compact for one line. */
  size?: "roomy" | "normal" | "compact";
  "data-testid"?: string;
}

const MIN_HEIGHT = { roomy: "min-h-80", normal: "min-h-40", compact: "min-h-11" };

interface ToolState {
  bold: boolean;
  italic: boolean;
  heading: boolean;
  subheading: boolean;
  bulletList: boolean;
  orderedList: boolean;
  link: boolean;
  canUndo: boolean;
  canRedo: boolean;
}

/**
 * A word-processor style box for formatted text: big labeled buttons for bold, italic, heading,
 * subheading, lists and links, and the usual shortcuts (Ctrl+B, Ctrl+I, Ctrl+K for a link). It
 * reads and saves the stored text format without ever showing it. Pasted Word or web content
 * keeps only the formatting the preset allows.
 */
export function RichTextEditor({
  label,
  help,
  error,
  value,
  onChange,
  preset = "full",
  disabled = false,
  size = "normal",
  ...rest
}: RichTextEditorProps) {
  const id = useId();
  const labelId = `${id}-label`;
  const helpId = help ? `${id}-help` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [helpId, errorId].filter(Boolean).join(" ") || undefined;
  const tools = PRESET_TOOLS[preset];

  // The last text this editor reported, so a value that comes back from the parent unchanged
  // never resets the cursor, and opening a field without typing never changes what is stored.
  const lastValue = useRef(value);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  const [linkOpen, setLinkOpen] = useState(false);

  const editor = useEditor({
    extensions: richTextExtensions(preset),
    content: value,
    contentType: "markdown",
    editable: !disabled,
    enableInputRules: false,
    enablePasteRules: false,
    immediatelyRender: true,
    editorProps: {
      attributes: {
        role: "textbox",
        "aria-multiline": preset === "short" ? "false" : "true",
        "aria-labelledby": labelId,
        ...(describedBy ? { "aria-describedby": describedBy } : {}),
        ...(error ? { "aria-invalid": "true" } : {}),
        class: cx(
          "rt-content w-full px-3.5 py-3 text-base leading-relaxed text-neutral-950 outline-none",
          MIN_HEIGHT[size],
        ),
      },
      handleKeyDown: (view, event) => {
        // Read-only text never opens the link box.
        if (!view.editable) return false;
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
          event.preventDefault();
          setLinkOpen(true);
          return true;
        }
        return false;
      },
    },
    onCreate: ({ editor: created }) => {
      // Stored text that can't load as formatting (should never happen) still shows its words,
      // so a save can never wipe it.
      if (created.isEmpty && value.trim()) {
        created.commands.setContent(
          {
            type: "doc",
            content: value
              .split(/\n{2,}/)
              .map((text) => ({ type: "paragraph", content: [{ type: "text", text }] })),
          },
          { emitUpdate: false },
        );
      }
      // A stored link that isn't allowed (javascript: and the like) is removed right away.
      // Not an edit: keep it out of the Undo history so Undo isn't enabled on open.
      const clean = sanitizeDocument(created.state.tr, created.state.doc, preset);
      if (clean) created.view.dispatch(clean.setMeta("addToHistory", false));
    },
    onUpdate: ({ editor: updated }) => {
      const next = editorMarkdown(updated);
      lastValue.current = next;
      onChangeRef.current(next);
    },
  });

  // A new value from outside (Reset, or the saved record after Save) replaces the content.
  useEffect(() => {
    if (!editor || value === lastValue.current) return;
    lastValue.current = value;
    editor.commands.setContent(value, { contentType: "markdown", emitUpdate: false });
    // A new value from outside starts a new editing session: Undo must never bring back the
    // previous record's text (open promotion A, edit, open promotion B, Undo).
    editor.view.updateState(
      EditorState.create({ doc: editor.state.doc, plugins: editor.state.plugins }),
    );
    // Tell the toolbar (Undo and Redo are now disabled) without recording a change.
    editor.view.dispatch(editor.state.tr.setMeta("addToHistory", false));
  }, [editor, value]);

  useEffect(() => {
    // `false`: switching to read-only is not an edit, so it must not report a change.
    if (editor && editor.isEditable === disabled) editor.setEditable(!disabled, false);
  }, [editor, disabled]);

  const state = useEditorState({
    editor,
    selector: ({ editor: current }): ToolState | null =>
      current
        ? {
            bold: current.isActive("bold"),
            italic: current.isActive("italic"),
            heading: current.isActive("heading", { level: 1 }),
            subheading: current.isActive("heading", { level: 2 }),
            bulletList: current.isActive("bulletList"),
            orderedList: current.isActive("orderedList"),
            link: current.isActive("link"),
            canUndo: current.can().undo(),
            canRedo: current.can().redo(),
          }
        : null,
  });

  const run = (action: (chain: ReturnType<Editor["chain"]>) => ReturnType<Editor["chain"]>) => {
    if (!editor) return;
    action(editor.chain().focus()).run();
  };

  const buttons: Array<{
    key: keyof ToolState;
    label: string;
    icon: ReactNode;
    show: boolean;
    onClick: () => void;
    /** Undo and Redo are actions, not on/off formatting: no pressed state, and disabled when
     * there is nothing to undo or redo. */
    action?: boolean;
  }> = [
    {
      key: "bold",
      label: "Bold",
      icon: <Bold className="h-4 w-4 shrink-0" aria-hidden="true" />,
      show: true,
      onClick: () => run((c) => c.toggleBold()),
    },
    {
      key: "italic",
      label: "Italic",
      icon: <Italic className="h-4 w-4 shrink-0" aria-hidden="true" />,
      show: true,
      onClick: () => run((c) => c.toggleItalic()),
    },
    {
      key: "heading",
      label: "Heading",
      icon: <Heading1 className="h-4 w-4 shrink-0" aria-hidden="true" />,
      show: tools.headings,
      onClick: () => run((c) => c.toggleHeading({ level: 1 })),
    },
    {
      key: "subheading",
      label: "Subheading",
      icon: <Heading2 className="h-4 w-4 shrink-0" aria-hidden="true" />,
      show: tools.headings,
      onClick: () => run((c) => c.toggleHeading({ level: 2 })),
    },
    {
      key: "bulletList",
      label: "Bulleted list",
      icon: <List className="h-4 w-4 shrink-0" aria-hidden="true" />,
      show: tools.lists,
      onClick: () => run((c) => c.toggleBulletList()),
    },
    {
      key: "orderedList",
      label: "Numbered list",
      icon: <ListOrdered className="h-4 w-4 shrink-0" aria-hidden="true" />,
      show: tools.lists,
      onClick: () => run((c) => c.toggleOrderedList()),
    },
    {
      key: "link",
      label: "Link",
      icon: <LinkIcon className="h-4 w-4 shrink-0" aria-hidden="true" />,
      show: true,
      onClick: () => setLinkOpen(true),
    },
    {
      key: "canUndo",
      label: "Undo",
      icon: <Undo2 className="h-4 w-4 shrink-0" aria-hidden="true" />,
      show: true,
      action: true,
      onClick: () => run((c) => c.undo()),
    },
    {
      key: "canRedo",
      label: "Redo",
      icon: <Redo2 className="h-4 w-4 shrink-0" aria-hidden="true" />,
      show: true,
      action: true,
      onClick: () => run((c) => c.redo()),
    },
  ];
  const shown = buttons.filter((b) => b.show);
  const isEnabled = (button: (typeof shown)[number]) =>
    !disabled && Boolean(editor) && (!button.action || Boolean(state?.[button.key]));

  // One Tab stop for the whole toolbar; arrow keys move between its enabled buttons (WAI-ARIA
  // toolbar). If the remembered stop becomes disabled (nothing left to undo), Bold takes it.
  const [focusIndex, setFocusIndex] = useState(0);
  const tabStop = shown[focusIndex] && isEnabled(shown[focusIndex]!) ? focusIndex : 0;
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const onToolbarKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const enabled = Array.from(
      toolbarRef.current?.querySelectorAll<HTMLButtonElement>("button:not([disabled])") ?? [],
    );
    if (enabled.length === 0) return;
    const current = Math.max(0, enabled.indexOf(document.activeElement as HTMLButtonElement));
    const keys: Record<string, (i: number) => number> = {
      ArrowRight: (i) => (i + 1) % enabled.length,
      ArrowLeft: (i) => (i - 1 + enabled.length) % enabled.length,
      Home: () => 0,
      End: () => enabled.length - 1,
    };
    const move = keys[event.key];
    if (!move) return;
    event.preventDefault();
    enabled[move(current)]?.focus();
  };

  return (
    <div className="space-y-1.5" data-testid={rest["data-testid"]}>
      <div
        id={labelId}
        className="block text-sm font-semibold text-neutral-800"
        onClick={() => editor?.commands.focus()}
      >
        {label}
      </div>
      {help && (
        <p id={helpId} className="text-sm text-neutral-600">
          {help}
        </p>
      )}
      <div
        className={cx(
          "overflow-hidden rounded-lg border bg-white focus-within:border-neutral-950",
          error ? "border-red-600" : "border-neutral-300",
          disabled && "bg-neutral-100",
        )}
      >
        <div
          ref={toolbarRef}
          role="toolbar"
          // Named after its field, so pages with several editors have distinguishable toolbars.
          aria-label={typeof label === "string" ? `${label} formatting` : "Formatting"}
          onKeyDown={onToolbarKeyDown}
          // Phones: an even two-column grid, never a ragged wrap. Wider: one row.
          className="grid grid-cols-2 gap-2 border-b border-neutral-200 bg-neutral-50 p-2 sm:flex sm:flex-wrap"
        >
          {shown.map((button, index) => {
            const active = !button.action && Boolean(state?.[button.key]);
            return (
              <Button
                key={button.key}
                icon={button.icon}
                aria-pressed={button.action ? undefined : active}
                tabIndex={index === tabStop ? 0 : -1}
                disabled={!isEnabled(button)}
                onFocus={() => setFocusIndex(index)}
                // Keep the selection in the text while clicking a button.
                onMouseDown={(event) => event.preventDefault()}
                onClick={button.onClick}
                className={cx(
                  "px-2 sm:px-3",
                  // Every preset has an odd number of formatting buttons ending with Link, so on
                  // phones Link takes a full row and Undo and Redo share the last one.
                  button.key === "link" && "col-span-2",
                  active && "border-neutral-900! bg-neutral-900! text-white! hover:bg-neutral-800!",
                )}
              >
                {button.label}
              </Button>
            );
          })}
        </div>
        <EditorContent editor={editor} />
      </div>
      {error && (
        <p id={errorId} className="text-sm font-medium text-red-700">
          {error}
        </p>
      )}
      {editor && <LinkDialog open={linkOpen} editor={editor} onClose={() => setLinkOpen(false)} />}
    </div>
  );
}

function LinkDialog({
  open,
  editor,
  onClose,
}: {
  open: boolean;
  editor: Editor;
  onClose: () => void;
}) {
  const [address, setAddress] = useState("");
  const [words, setWords] = useState("");
  const [error, setError] = useState<string | null>(null);
  const addressRef = useRef<HTMLInputElement | null>(null);
  const editing = open && editor.isActive("link");
  const needsWords = open && !editing && editor.state.selection.empty;

  useEffect(() => {
    if (!open) return;
    setError(null);
    setWords("");
    setAddress(editor.isActive("link") ? String(editor.getAttributes("link").href ?? "") : "");
  }, [open, editor]);

  const close = () => {
    onClose();
    editor.commands.focus();
  };

  const save = () => {
    const result = normalizeLinkInput(address);
    if (!result.ok) {
      setError(result.message);
      addressRef.current?.focus();
      return;
    }
    if (needsWords) {
      const text = words.trim() || address.trim();
      editor
        .chain()
        .focus()
        .insertContent({
          type: "text",
          text,
          marks: [{ type: "link", attrs: { href: result.href } }],
        })
        .run();
    } else {
      editor.chain().focus().extendMarkRange("link").setLink({ href: result.href }).run();
    }
    onClose();
  };

  const remove = () => {
    editor.chain().focus().extendMarkRange("link").unsetLink().run();
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      title={editing ? "Change link" : "Add a link"}
      size="sm"
      initialFocusRef={addressRef}
      onSubmit={save}
      footer={
        <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {editing && (
            <Button variant="secondary" onClick={remove} fullWidthOnMobile>
              Remove link
            </Button>
          )}
          <Button variant="secondary" onClick={close} fullWidthOnMobile>
            Cancel
          </Button>
          <Button variant="primary" type="submit" fullWidthOnMobile>
            {editing ? "Save link" : "Add link"}
          </Button>
        </div>
      }
    >
      <Field
        label="Web address"
        help="For example ambros.com/careers, an email address or a phone number."
        error={error}
      >
        <TextInput
          ref={addressRef}
          value={address}
          inputMode="url"
          autoComplete="off"
          onChange={(event) => {
            setAddress(event.target.value);
            if (error) setError(null);
          }}
        />
      </Field>
      {needsWords && (
        <Field label="Words to show" help="Leave blank to show the address itself.">
          <TextInput value={words} onChange={(event) => setWords(event.target.value)} />
        </Field>
      )}
    </Dialog>
  );
}
