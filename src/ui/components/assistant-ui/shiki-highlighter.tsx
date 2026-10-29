"use client";

import type { SyntaxHighlighterProps as AUIProps } from "@assistant-ui/react-markdown";
import type { FC } from "react";
import ShikiHighlighter, {
  type ShikiHighlighterProps,
  useShikiHighlighter,
} from "react-shiki/core";
import type { HighlighterCore } from "shiki/core";
import { cn } from "../../../shared/utils";
import { useShikiHighlighterCore } from "./shiki-bundle";
import type { ShikiThemeName } from "./shiki-bundle";

import "./styles.css";

/**
 * Props for the SyntaxHighlighter component
 *
 * `theme` accepts only the bundled themes — see `ShikiThemeName`.
 */
export type HighlighterProps = Omit<
  ShikiHighlighterProps,
  "children" | "theme" | "highlighter"
> & {
  theme?: ShikiThemeName | { light: ShikiThemeName; dark: ShikiThemeName };
} & Pick<AUIProps, "node" | "components" | "language" | "code">;

const DEFAULT_THEME = { dark: "kanagawa-wave", light: "kanagawa-lotus" } as const;

const BASE_STYLES =
  "aui-shiki-base [&_pre]:overflow-x-auto [&_pre]:rounded-b-lg [&_pre]:!bg-muted/75 [&_pre]:p-4";

const PlainCode = ({ code, className }: { code: string; className?: string }) => (
  // Matches `.aui-shiki-base` so the block does not flip once shiki loads.
  <div
    dir="ltr"
    className="px-[12px] pb-[12px] bg-[var(--chat-message-code-block-background-color)] rounded-b-[12px]"
  >
    <pre
      className={cn(
        "overflow-x-auto bg-[var(--chat-message-code-block-pre-background-color)] border border-[var(--chat-message-code-block-border-color)] rounded-[4px] p-[6px]",
        className
      )}
    >
      {code.trim()}
    </pre>
  </div>
);

const HighlightedCode = ({
  code,
  language,
  highlighter,
  theme = DEFAULT_THEME,
  className,
  addDefaultStyles = true, // assistant-ui requires custom base styles
  showLanguage = false, // assistant-ui/react-markdown handles language labels
  ...props
}: Omit<HighlighterProps, "node" | "components"> & {
  highlighter: HighlighterCore;
}) => {
  const testCode = useShikiHighlighter(code, language, theme, { highlighter });

  if (!testCode) return <PlainCode code={code} className={className} />;

  return (
    <ShikiHighlighter
      {...props}
      language={language}
      theme={theme}
      highlighter={highlighter}
      addDefaultStyles={addDefaultStyles}
      showLanguage={showLanguage}
      defaultColor="light-dark()"
      className={cn(BASE_STYLES, className)}
    >
      {code.trim()}
    </ShikiHighlighter>
  );
};

/**
 * SyntaxHighlighter component, using react-shiki
 * Use it by passing to `defaultComponents` in `markdown-text.tsx`
 *
 * @example
 * const defaultComponents = memoizeMarkdownComponents({
 *   SyntaxHighlighter,
 *   h1: //...
 *   //...other elements...
 * });
 */
export const SyntaxHighlighter: FC<HighlighterProps> = ({
  node,
  components,
  language,
  ...props
}) => {
  void node;
  void components;
  const core = useShikiHighlighterCore(language);

  if (!core) return <PlainCode code={props.code} className={props.className} />;

  return (
    <HighlightedCode
      {...props}
      language={core.languageId}
      highlighter={core.highlighter}
    />
  );
};

SyntaxHighlighter.displayName = "SyntaxHighlighter";
