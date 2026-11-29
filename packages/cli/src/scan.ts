import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { isValidTextKey, MAX_TEXT_LENGTH, type SyncKey } from "@davimurta/stilus-shared";
import ts from "typescript";
import { normalizeJsxText } from "./jsx-text.js";

const SDK_MODULE = "@davimurta/stilus-next";
const SOURCE_EXTENSIONS = /\.(tsx|ts|jsx|js|mjs)$/;
const IGNORED_DIRECTORIES = new Set(["node_modules", ".git", "dist", "build", "out", "coverage"]);

export type Location = { file: string; line: number };

export type FoundText = {
  key: string;
  defaultValue: string;
  description?: string;
  kind: "line" | "multiline";
  /** Character limit declared with `maxLength`. */
  maxLength?: number;
  location: Location;
};

export type ScanProblem = { message: string; location: Location };

export type ScanResult = {
  texts: FoundText[];
  errors: ScanProblem[];
  warnings: ScanProblem[];
};

/** Scans one source file. Only `Text` and `t` imported from @davimurta/stilus-next are considered. */
export function scanSource(fileName: string, code: string): ScanResult {
  const kind = fileName.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, kind);
  return scanSourceFile(source, fileName);
}

/**
 * With a type checker, default texts may also come from constants whose type is a string
 * literal (e.g. `heroContent.title` from an `as const` object). Keys must stay literal.
 */
function scanSourceFile(
  source: ts.SourceFile,
  fileName: string,
  checker?: ts.TypeChecker,
): ScanResult {
  const result: ScanResult = { texts: [], errors: [], warnings: [] };

  const textNames = new Set<string>();
  const tNames = new Set<string>();
  // editableText(key, default, options) works like t() and also accepts `multiline`.
  const editableNames = new Set<string>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    if (!ts.isStringLiteral(statement.moduleSpecifier)) continue;
    if (statement.moduleSpecifier.text !== SDK_MODULE) continue;
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    for (const element of bindings.elements) {
      const imported = (element.propertyName ?? element.name).text;
      if (imported === "Text") textNames.add(element.name.text);
      if (imported === "t") tNames.add(element.name.text);
      if (imported === "editableText") editableNames.add(element.name.text);
    }
  }
  if (textNames.size === 0 && tNames.size === 0 && editableNames.size === 0) return result;

  const at = (node: ts.Node): Location => ({
    file: fileName,
    line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
  });
  const error = (node: ts.Node, message: string) =>
    result.errors.push({ message, location: at(node) });

  function staticString(node: ts.Node | undefined): string | null {
    if (!node) return null;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
    if (ts.isJsxExpression(node)) return staticString(node.expression);
    if (ts.isParenthesizedExpression(node)) return staticString(node.expression);
    return null;
  }

  /** A literal, or an expression whose type is a single string literal (needs the checker). */
  function constantString(node: ts.Node | undefined): string | null {
    const literal = staticString(node);
    if (literal !== null || !node || !checker) return literal;
    const expression = ts.isJsxExpression(node) ? node.expression : node;
    if (!expression) return null;
    const type = checker.getTypeAtLocation(expression);
    return type.isStringLiteral() ? type.value : null;
  }

  function addText(
    node: ts.Node,
    key: string,
    defaultValue: string,
    extra: { description?: string; multiline: boolean; maxLength?: number },
  ) {
    if (!isValidTextKey(key)) {
      error(node, `Invalid key "${key}". Use lowercase segments separated by dots.`);
      return;
    }
    result.texts.push({
      key,
      defaultValue,
      kind: extra.multiline ? "multiline" : "line",
      location: at(node),
      ...(extra.description !== undefined ? { description: extra.description } : {}),
      ...(extra.maxLength !== undefined ? { maxLength: extra.maxLength } : {}),
    });
  }

  function visitTextElement(node: ts.JsxElement | ts.JsxSelfClosingElement) {
    const opening = ts.isJsxElement(node) ? node.openingElement : node;
    let key: string | null = null;
    let keyNode: ts.Node = opening;
    let description: string | undefined;
    let multiline = false;
    let maxLength: number | undefined;
    let hasKey = false;

    for (const attribute of opening.attributes.properties) {
      if (!ts.isJsxAttribute(attribute)) {
        error(attribute, "Spread props are not allowed on <Text>: the CLI cannot read them.");
        continue;
      }
      const name = attribute.name.getText(source);
      if (name === "k") {
        hasKey = true;
        keyNode = attribute;
        key = staticString(attribute.initializer);
      } else if (name === "description") {
        const value = staticString(attribute.initializer);
        if (value === null) error(attribute, "description must be a string literal.");
        else description = value;
      } else if (name === "maxLength") {
        const init = attribute.initializer;
        const expression = init && ts.isJsxExpression(init) ? init.expression : undefined;
        const limit =
          expression && ts.isNumericLiteral(expression) ? Number(expression.text) : Number.NaN;
        if (!Number.isInteger(limit) || limit < 1 || limit > MAX_TEXT_LENGTH) {
          error(attribute, `maxLength must be a whole number from 1 to ${MAX_TEXT_LENGTH}.`);
        } else maxLength = limit;
      } else if (name === "multiline") {
        const init = attribute.initializer;
        multiline =
          init === undefined ||
          (ts.isJsxExpression(init) && init.expression?.kind === ts.SyntaxKind.TrueKeyword);
      }
    }

    if (!hasKey) return error(opening, "<Text> needs a k prop with the text key.");
    if (key === null) return error(keyNode, "The k prop of <Text> must be a string literal.");

    if (!ts.isJsxElement(node) || node.children.length === 0) {
      return error(opening, `<Text k="${key}"> needs a default text as its child.`);
    }
    let defaultValue = "";
    for (const child of node.children) {
      if (ts.isJsxText(child)) {
        // Each JSX text chunk is normalized on its own, like React does.
        defaultValue += normalizeJsxText(child.text);
      } else {
        const value = constantString(child);
        if (value === null) {
          return error(
            child,
            `The default text of <Text k="${key}"> must be plain text or a constant string (as const).`,
          );
        }
        defaultValue += value;
      }
    }
    if (maxLength !== undefined && [...defaultValue].length > maxLength) {
      return error(
        opening,
        `The default text of <Text k="${key}"> is longer than its maxLength (${maxLength}).`,
      );
    }
    addText(node, key, defaultValue, { description, multiline, maxLength });
  }

  type CallOptions = { description?: string; maxLength?: number; multiline?: boolean };

  /**
   * Third argument of t() and editableText(): an object literal with a literal description and
   * maxLength (and multiline, for editableText).
   */
  function tOptions(
    node: ts.Expression | undefined,
    fn: string,
    allowMultiline: boolean,
  ): CallOptions | null {
    if (!node) return {};
    if (!ts.isObjectLiteralExpression(node)) {
      error(node, `The options of ${fn}() must be an object literal.`);
      return null;
    }
    const options: CallOptions = {};
    for (const property of node.properties) {
      const name = property.name?.getText(source);
      const value = ts.isPropertyAssignment(property) ? property.initializer : undefined;
      if (name === "description") {
        const text = staticString(value);
        if (text === null) {
          error(property, "description must be a string literal.");
          return null;
        }
        options.description = text;
      } else if (name === "maxLength") {
        const limit = value && ts.isNumericLiteral(value) ? Number(value.text) : Number.NaN;
        if (!Number.isInteger(limit) || limit < 1 || limit > MAX_TEXT_LENGTH) {
          error(property, `maxLength must be a whole number from 1 to ${MAX_TEXT_LENGTH}.`);
          return null;
        }
        options.maxLength = limit;
      } else if (name === "multiline" && allowMultiline) {
        const kind = value?.kind;
        if (kind !== ts.SyntaxKind.TrueKeyword && kind !== ts.SyntaxKind.FalseKeyword) {
          error(property, "multiline must be true or false.");
          return null;
        }
        options.multiline = kind === ts.SyntaxKind.TrueKeyword;
      } else {
        error(property, `Unknown option of ${fn}(): ${name ?? "?"}.`);
        return null;
      }
    }
    return options;
  }

  function visitTCall(node: ts.CallExpression, fn: "t" | "editableText") {
    const [keyArg, fallbackArg, optionsArg] = node.arguments;
    const key = staticString(keyArg);
    if (key === null) {
      return error(node, `The first argument of ${fn}() must be a string literal key.`);
    }
    const fallback = constantString(fallbackArg);
    if (fallback === null) {
      return error(
        node,
        `The second argument of ${fn}("${key}") must be a string literal or a constant string (as const).`,
      );
    }
    const options = tOptions(optionsArg, fn, fn === "editableText");
    if (options === null) return;
    if (options.maxLength !== undefined && [...fallback].length > options.maxLength) {
      return error(node, `The default text of ${fn}("${key}") is longer than its maxLength.`);
    }
    addText(node, key, fallback, { ...options, multiline: options.multiline ?? false });
  }

  function visit(node: ts.Node) {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = (ts.isJsxElement(node) ? node.openingElement : node).tagName;
      if (ts.isIdentifier(tag) && textNames.has(tag.text)) visitTextElement(node);
    } else if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      (tNames.has(node.expression.text) || editableNames.has(node.expression.text))
    ) {
      visitTCall(node, tNames.has(node.expression.text) ? "t" : "editableText");
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return result;
}

function listSourceFiles(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory)) {
    if (IGNORED_DIRECTORIES.has(entry) || entry.startsWith(".")) continue;
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) files.push(...listSourceFiles(path));
    else if (SOURCE_EXTENSIONS.test(entry) && !entry.endsWith(".d.ts")) files.push(path);
  }
  return files.sort();
}

function compilerOptions(directory: string): ts.CompilerOptions {
  const fallback: ts.CompilerOptions = {
    jsx: ts.JsxEmit.Preserve,
    allowJs: true,
    target: ts.ScriptTarget.Latest,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
  };
  const configPath = ts.findConfigFile(directory, ts.sys.fileExists, "tsconfig.json");
  if (!configPath || !configPath.startsWith(directory)) return fallback;
  const config = ts.readConfigFile(configPath, ts.sys.readFile);
  if (config.error) return fallback;
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, dirname(configPath));
  return { ...parsed.options, noEmit: true, allowJs: true };
}

/** Scans a project directory and merges what it finds into one entry per key. */
export function scanProject(directory: string): ScanResult & { keys: SyncKey[] } {
  const merged: ScanResult = { texts: [], errors: [], warnings: [] };
  const files = listSourceFiles(directory);
  // The program follows imports (and tsconfig paths) so constants can be resolved.
  const program = ts.createProgram({ rootNames: files, options: compilerOptions(directory) });
  const checker = program.getTypeChecker();
  for (const path of files) {
    const fileName = relative(directory, path);
    const source = program.getSourceFile(path);
    const result = source
      ? scanSourceFile(source, fileName, checker)
      : scanSource(fileName, readFileSync(path, "utf8"));
    merged.texts.push(...result.texts);
    merged.errors.push(...result.errors);
    merged.warnings.push(...result.warnings);
  }

  const byKey = new Map<string, FoundText>();
  for (const text of merged.texts) {
    const first = byKey.get(text.key);
    if (!first) {
      byKey.set(text.key, text);
    } else if (first.defaultValue !== text.defaultValue) {
      merged.warnings.push({
        message: `Key "${text.key}" has different default texts here and in ${first.location.file}:${first.location.line}. Using the first one.`,
        location: text.location,
      });
    }
  }

  const keys = [...byKey.values()].map((text) => ({
    key: text.key,
    defaultValue: text.defaultValue,
    page: text.key.split(".")[0],
    kind: text.kind,
    // Always sent, so removing maxLength from the code clears the limit on the panel.
    maxLength: text.maxLength ?? null,
    ...(text.description !== undefined ? { description: text.description } : {}),
  }));
  return { ...merged, keys };
}
