/**
 * Diorama - the import codemod: moves a project from the old engine names (`@core`, `@core/draw`, `@core/volume`,
 * `@core/rig`) to the workspace packages (`@diorama/core`, `@diorama/draw`, `@diorama/volume`, `@diorama/rig`).
 *
 *   npm run migrate-imports -- <project|folder> [--dry] [--json]
 *
 * It reads each file with the TypeScript compiler's parser and rewrites only the text of string and template-literal
 * tokens, by position, so formatting and comments stay byte-identical and generated code (a template literal that
 * writes `import ... from '@core/rig'`) is reached too. A specifier is rewritten only as a whole word: `@core-ish`,
 * `@corel` and `my@core/rig` stay as they are. Markdown is rewritten inside code fences and inline code only; an HTML
 * page, inside its `<script>` blocks. Running it twice changes nothing the second time.
 *
 * This is the one file besides its test that keeps the old names on purpose: they are its map.
 */

import ts from 'typescript';

/** The old engine specifiers and the packages that replace them. */
export const ENGINE_SPECIFIERS: Readonly<Record<string, string>> = {
  '@core': '@diorama/core',
  '@core/draw': '@diorama/draw',
  '@core/volume': '@diorama/volume',
  '@core/rig': '@diorama/rig',
};

/** The file kinds the command reads, by extension. */
export const MIGRATABLE_EXTENSIONS = ['.ts', '.tsx', '.js', '.mjs', '.html', '.md'] as const;

export interface Migration {
  text: string;
  /** How many specifiers were rewritten. */
  changes: number;
}

/**
 * A specifier of the map as a whole word: nothing identifier-like, `@`, `/`, `.` or `-` before it, and after it nothing
 * that continues a name (`@corel`, `@core-ish`) or opens an unknown subpath (`@core/other`).
 */
const SPECIFIER = /(?<![A-Za-z0-9_@/.\-])@core(?:\/(draw|volume|rig))?(?![A-Za-z0-9_-])(?!\/[A-Za-z])/g;

/** `text` with every old specifier in it replaced, and how many were. */
function rewriteText(text: string): Migration {
  let changes = 0;
  const out = text.replace(SPECIFIER, (match) => {
    changes++;
    return ENGINE_SPECIFIERS[match];
  });
  return { text: out, changes };
}

const KINDS: Record<string, ts.ScriptKind> = { '.ts': ts.ScriptKind.TS, '.tsx': ts.ScriptKind.TSX, '.js': ts.ScriptKind.JS, '.mjs': ts.ScriptKind.JS };

/** The token kinds that hold text: strings, and every part of a template literal. */
const TEXT_TOKENS = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.StringLiteral,
  ts.SyntaxKind.NoSubstitutionTemplateLiteral,
  ts.SyntaxKind.TemplateHead,
  ts.SyntaxKind.TemplateMiddle,
  ts.SyntaxKind.TemplateTail,
]);

/** Rewrites the specifiers in the string and template tokens of a script (`path` tells TypeScript from JavaScript and JSX). */
export function migrateSource(path: string, text: string): Migration {
  const extension = path.slice(path.lastIndexOf('.')).toLowerCase();
  if (extension === '.md') return migrateMarkdown(text);
  if (extension === '.html') return migrateHtml(text);
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, KINDS[extension] ?? ts.ScriptKind.TS);
  const edits: { start: number; end: number; text: string }[] = [];
  let changes = 0;
  const visit = (node: ts.Node) => {
    if (TEXT_TOKENS.has(node.kind)) {
      const start = node.getStart(source);
      const old = text.slice(start, node.end);
      const next = rewriteText(old);
      if (next.changes) {
        edits.push({ start, end: node.end, text: next.text });
        changes += next.changes;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  let out = text;
  for (const edit of edits.sort((a, b) => b.start - a.start)) out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  return { text: out, changes };
}

/** Rewrites the specifiers inside the code fences and the inline code of a Markdown file; the prose is not touched. */
export function migrateMarkdown(text: string): Migration {
  let changes = 0;
  let fence: string | undefined;
  const lines = text.split('\n').map((line) => {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence === undefined && mark) {
      fence = mark;
      return line;
    }
    if (fence !== undefined) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length && /^\s*[`~]+\s*$/.test(line)) {
        fence = undefined;
        return line;
      }
      const next = rewriteText(line);
      changes += next.changes;
      return next.text;
    }
    return line.replace(/(`+)([^`\n]|[^`\n][^\n]*?[^`\n])\1(?!`)/g, (span, ticks: string, code: string) => {
      const next = rewriteText(code);
      changes += next.changes;
      return `${ticks}${next.text}${ticks}`;
    });
  });
  return { text: lines.join('\n'), changes };
}

/** Rewrites the specifiers in the `<script>` blocks of an HTML page (the runner pages' inline modules). */
export function migrateHtml(text: string): Migration {
  let changes = 0;
  const out = text.replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script>)/gi, (_, open: string, body: string, close: string) => {
    const next = migrateSource('inline.mjs', body);
    changes += next.changes;
    return `${open}${next.text}${close}`;
  });
  return { text: out, changes };
}
