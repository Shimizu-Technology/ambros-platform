// @vitest-environment node
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * LC-01: members never read "raffle". Prize drawings are "Prize drawings" and "drawing entries".
 * Every string and JSX text a member can see in Current (this app and the shared item cards) is
 * checked. Identifiers, comments and code-like strings used as keys or in comparisons
 * ("raffle_closed", `category === "raffle"`, "merch/raffle-canopy.webp") are not member copy, so
 * they stay. JSX text, and any string rendered into JSX or a visible attribute (aria-label, title,
 * alt, placeholder), counts even when it looks like a key: `{"raffles"}` still reads "raffles".
 */
const ROOTS = [join(__dirname), join(__dirname, "../../../packages/current-cards/src")];
const CODE_LIKE = /^[a-z0-9_./:-]*$/;
const VISIBLE_ATTRS = new Set(["aria-label", "title", "alt", "placeholder", "label"]);
/** Data fields members read (catalog, fixtures, cards): their values are copy, even one word. */
const MEMBER_FIELDS = new Set([
  "label",
  "name",
  "title",
  "shortName",
  "short_name",
  "kicker",
  "headline",
  "tagline",
  "line",
  "note",
  "body",
  "summary",
  "description",
  "text",
  "message",
  "alt",
  "say",
  "sub",
]);

/** True when the string is the value of a member-copy field, as in `{ label: "raffles" }`. */
function memberField(node: ts.Node): boolean {
  const parent = node.parent;
  return (
    Boolean(parent) &&
    ts.isPropertyAssignment(parent) &&
    parent.initializer === node &&
    MEMBER_FIELDS.has(parent.name.getText().replace(/^["']|["']$/g, ""))
  );
}

/** True when a string ends up on screen: JSX text, a JSX child expression or a visible attribute. */
function rendered(node: ts.Node): boolean {
  let at: ts.Node = node;
  // Climb through wrappers that pass the string along unchanged (a ?: branch, `a || "b"`, (…)).
  while (
    at.parent &&
    (ts.isConditionalExpression(at.parent) ||
      ts.isParenthesizedExpression(at.parent) ||
      ts.isTemplateSpan(at.parent) ||
      ts.isTemplateExpression(at.parent) ||
      (ts.isBinaryExpression(at.parent) &&
        [
          ts.SyntaxKind.BarBarToken,
          ts.SyntaxKind.QuestionQuestionToken,
          ts.SyntaxKind.AmpersandAmpersandToken,
          ts.SyntaxKind.PlusToken,
        ].includes(at.parent.operatorToken.kind)))
  )
    at = at.parent;
  const parent = at.parent;
  if (!parent) return false;
  if (ts.isJsxExpression(parent)) {
    const attr = parent.parent;
    return !ts.isJsxAttribute(attr) || VISIBLE_ATTRS.has(attr.name.getText());
  }
  return ts.isJsxAttribute(parent) && VISIBLE_ATTRS.has(parent.name.getText());
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

/** "file:line text" for each string or JSX text in `code` that says raffle to a member. */
function raffleCopy(path: string, code: string): string[] {
  const source = ts.createSourceFile(
    path,
    code,
    ts.ScriptTarget.Latest,
    true,
    path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    let text: string | null = null;
    if (ts.isJsxText(node)) text = node.getText();
    else if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    )
      text = node.text;
    const member =
      text !== null &&
      /raffle/i.test(text) &&
      (ts.isJsxText(node) || memberField(node) || rendered(node) || !CODE_LIKE.test(text.trim()));
    if (member) {
      const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
      found.push(`${relative(join(__dirname, "../../.."), path)}:${line} ${text!.trim()}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe("member copy (LC-01)", () => {
  it("never says raffle", () => {
    const files = ROOTS.flatMap(sourceFiles);
    expect(files.length).toBeGreaterThan(20);
    expect(files.flatMap((path) => raffleCopy(path, readFileSync(path, "utf8")))).toEqual([]);
  });

  it("would catch a raffle heading, message or label, even in lowercase, but not a key", () => {
    const code = [
      "const a = <h2>Raffles</h2>;",
      "const b = `One raffle entry`;",
      'const c = "raffle_closed";',
      'const d = <p>{isDraw ? "raffles" : "items"}</p>;',
      "const e = <h2>raffles</h2>;",
      '<img alt="raffle" />;',
      'if (item.category === "raffle") go();',
      'const f = { kind: "raffle", id: "raffle-canopy" };',
      '<div data-testid="raffle-legal" className="raffle-legal" />;',
      'const g = { id: "raffle", label: "raffles" };',
      'const h = { slug: "raffle", name: "raffle" };',
    ].join("\n");
    expect(
      raffleCopy(join(__dirname, "probe.tsx"), code).map((f) => f.split(" ").slice(1).join(" ")),
    ).toEqual(["Raffles", "One raffle entry", "raffles", "raffles", "raffle", "raffles", "raffle"]);
  });
});
