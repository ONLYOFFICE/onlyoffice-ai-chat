import { useEffect, useState } from "react";
import { createHighlighterCore } from "shiki/core";
import type { HighlighterCore, LanguageInput } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import logger from "../../../shared/logger";

// Fine-grained shiki bundle for chat code blocks. The plain `react-shiki`
// entry imports the full `shiki` bundle, which lists every theme (~1.4 MB)
// and every grammar (~8 MB) as lazy chunks — never fetched, but emitted into
// every consumer's build. Only the two themes below are ever rendered, and
// the grammars are cut to what chat answers commonly contain; any other
// fence label renders as plain text.

/** Themes loaded into the highlighter — the only names `theme` accepts. */
export type ShikiThemeName = "kanagawa-wave" | "kanagawa-lotus";

const LANGUAGE_LOADERS = new Map<string, LanguageInput>([
  ["c", () => import("shiki/langs/c.mjs")],
  ["cpp", () => import("shiki/langs/cpp.mjs")],
  ["csharp", () => import("shiki/langs/csharp.mjs")],
  ["css", () => import("shiki/langs/css.mjs")],
  ["diff", () => import("shiki/langs/diff.mjs")],
  ["dockerfile", () => import("shiki/langs/dockerfile.mjs")],
  ["go", () => import("shiki/langs/go.mjs")],
  ["html", () => import("shiki/langs/html.mjs")],
  ["ini", () => import("shiki/langs/ini.mjs")],
  ["java", () => import("shiki/langs/java.mjs")],
  ["javascript", () => import("shiki/langs/javascript.mjs")],
  ["json", () => import("shiki/langs/json.mjs")],
  ["jsx", () => import("shiki/langs/jsx.mjs")],
  ["kotlin", () => import("shiki/langs/kotlin.mjs")],
  ["markdown", () => import("shiki/langs/markdown.mjs")],
  ["php", () => import("shiki/langs/php.mjs")],
  ["powershell", () => import("shiki/langs/powershell.mjs")],
  ["python", () => import("shiki/langs/python.mjs")],
  ["rust", () => import("shiki/langs/rust.mjs")],
  ["scss", () => import("shiki/langs/scss.mjs")],
  ["shellscript", () => import("shiki/langs/shellscript.mjs")],
  ["sql", () => import("shiki/langs/sql.mjs")],
  ["swift", () => import("shiki/langs/swift.mjs")],
  ["toml", () => import("shiki/langs/toml.mjs")],
  ["tsx", () => import("shiki/langs/tsx.mjs")],
  ["typescript", () => import("shiki/langs/typescript.mjs")],
  ["xml", () => import("shiki/langs/xml.mjs")],
  ["yaml", () => import("shiki/langs/yaml.mjs")],
]);

// The grammars register these aliases themselves once loaded; the table is
// only needed to pick which grammar to load for a fence label. Copied from
// shiki's `bundledLanguagesInfo` for the languages above.
const LANGUAGE_ALIASES = new Map<string, string>([
  ["bash", "shellscript"],
  ["c#", "csharp"],
  ["c++", "cpp"],
  ["cjs", "javascript"],
  ["cs", "csharp"],
  ["cts", "typescript"],
  ["js", "javascript"],
  ["kt", "kotlin"],
  ["kts", "kotlin"],
  ["md", "markdown"],
  ["mjs", "javascript"],
  ["mts", "typescript"],
  ["properties", "ini"],
  ["ps", "powershell"],
  ["ps1", "powershell"],
  ["py", "python"],
  ["rs", "rust"],
  ["sh", "shellscript"],
  ["shell", "shellscript"],
  ["ts", "typescript"],
  ["yml", "yaml"],
  ["zsh", "shellscript"],
]);

let highlighter: HighlighterCore | null = null;
let highlighterPromise: Promise<HighlighterCore> | null = null;
const languagePromises = new Map<string, Promise<void>>();

/**
 * Map a fence label to the id of a grammar this bundle can load.
 *
 * @param language - The fence label as written, e.g. `"TS"` or `"py"`.
 * @returns The grammar id, or `undefined` when the label is empty or the
 *   language is not bundled (the block then renders as plain text).
 */
const resolveLanguageId = (language?: string): string | undefined => {
  const label = language?.trim().toLowerCase();
  if (!label) return undefined;
  const id = LANGUAGE_ALIASES.get(label) ?? label;
  return LANGUAGE_LOADERS.has(id) ? id : undefined;
};

const getHighlighter = (): Promise<HighlighterCore> => {
  // The JavaScript regex engine handles every bundled grammar and spares
  // the ~600 KB oniguruma WASM payload.
  highlighterPromise ??= createHighlighterCore({
    themes: [
      import("shiki/themes/kanagawa-wave.mjs"),
      import("shiki/themes/kanagawa-lotus.mjs"),
    ],
    engine: createJavaScriptRegexEngine(),
  }).then(
    (instance) => (highlighter = instance),
    (error: unknown) => {
      // Let a later code block retry, e.g. after a failed chunk fetch.
      highlighterPromise = null;
      throw error;
    }
  );
  return highlighterPromise;
};

const loadLanguage = async (languageId: string | undefined): Promise<void> => {
  const instance = await getHighlighter();
  if (!languageId) return;
  let pending = languagePromises.get(languageId);
  if (!pending) {
    pending = instance
      .loadLanguage(LANGUAGE_LOADERS.get(languageId)!)
      .catch((error: unknown) => {
        languagePromises.delete(languageId);
        throw error;
      });
    languagePromises.set(languageId, pending);
  }
  await pending;
};

const isReady = (languageId: string | undefined): boolean =>
  highlighter !== null &&
  (!languageId || highlighter.getLoadedLanguages().includes(languageId));

/**
 * Provide the shared highlighter once it can render `language`.
 *
 * Loads the themes on first use and each grammar the first time a block
 * asks for it, so only the languages actually shown are fetched.
 *
 * @param language - The fence label of the code block.
 * @returns The highlighter and the grammar id to pass to shiki (`"plaintext"`
 *   for an unbundled language), or `null` while loading.
 */
const useShikiHighlighterCore = (
  language?: string
): { highlighter: HighlighterCore; languageId: string } | null => {
  const languageId = resolveLanguageId(language);
  const key = languageId ?? "";
  // Seeded synchronously so a remounted block with an already loaded
  // grammar does not flash the plain fallback.
  const [readyKey, setReadyKey] = useState<string | null>(() =>
    isReady(languageId) ? key : null
  );

  useEffect(() => {
    if (isReady(languageId)) {
      setReadyKey(key);
      return;
    }
    let cancelled = false;
    loadLanguage(languageId).then(
      () => {
        if (!cancelled) setReadyKey(key);
      },
      (error: unknown) => {
        logger.warn("[SyntaxHighlighter] Failed to load highlighter", error);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [languageId, key]);

  if (readyKey !== key || !highlighter) return null;
  return { highlighter, languageId: languageId ?? "plaintext" };
};

export { resolveLanguageId, useShikiHighlighterCore };
