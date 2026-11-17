"use client";

import {
  Component,
  lazy,
  memo,
  Suspense,
  type ComponentType,
  type ErrorInfo,
  type LazyExoticComponent,
  type ReactNode,
} from "react";

// Markdown / KaTeX stylesheets are imported *statically* here, not inside the
// lazy Promise.all blocks below, on purpose. As peer dependencies their CSS is
// external, so a dynamic `import(".../dot.css")` ships to consumers as a
// code-split chunk that the consumer's bundler (Vite) guards with
// `__vitePreload`. That helper injects a <link> and rejects if it fails to
// load — a single 404 on the CSS asset then propagates through this lazy
// markdown Suspense boundary and crashes rendering (observed on send /
// open-from-history). A static import is bundled into the consumer's main
// stylesheet and loaded via a plain <link>, which can't tear down rendering.
// This module is imported statically by the chat message components, so the
// CSS loads eagerly with the chat UI; only the heavy JS below stays lazy.
import "@assistant-ui/react-markdown/styles/dot.css";
import "katex/dist/katex.min.css";

import logger from "../../../shared/logger";
import { normalizeLinkDestinations } from "./normalize-links";
import { normalizeMathDelimiters } from "./normalize-math";
import { markdownUrlTransform } from "./url-transform";
import { rehypeSkillRefs, SKILL_TEXT_TAG } from "./skill-refs";
import { SkillText } from "./SkillRefs";

// Single-dollar inline math is off: model prose is full of money ("$4.60
// million to $5.1 million") and `remark-math` would hand the span between two
// amounts to KaTeX, which renders it in italic math font, collapses spaces and
// drops everything after a `%` as a TeX comment. Inline formulas still work:
// `normalizeMathDelimiters` rewrites `\(...\)` to `$$...$$`, which stays
// inline when it does not sit on its own line.
const remarkMathOptions = { singleDollarTextMath: false };

// Raw-string fixes that must run before the parser: math delimiters the
// models emit, and file links whose path holds a space.
const preprocessMarkdown = (text: string): string =>
  normalizeLinkDestinations(normalizeMathDelimiters(text));

/**
 * `React.lazy` keeps a rejected load forever, so a renderer chunk that failed
 * once (host offline) would stay broken after the connection is back. This
 * holder swaps in a fresh `lazy` on `retry()` — only after a failure, so the
 * many boundaries that all hear the same `online` event trigger one reload.
 */
const retryableLazy = <P extends object>(
  load: () => Promise<{ default: ComponentType<P> }>
) => {
  let failed = false;
  const create = () =>
    lazy(() =>
      load().catch((err: unknown) => {
        failed = true;
        throw err;
      })
    );
  let current: LazyExoticComponent<ComponentType<P>> = create();
  return {
    get: () => current,
    retry: () => {
      if (!failed) return;
      failed = false;
      current = create();
    },
  };
};

const LazyMarkdownText = retryableLazy(async () => {
  const [
    { MarkdownTextPrimitive },
    { default: remarkGfm },
    { default: remarkMath },
    { default: rehypeKatex },
    defaultComponents,
  ] = await Promise.all([
    import("@assistant-ui/react-markdown"),
    import("remark-gfm"),
    import("remark-math"),
    import("rehype-katex"),
    import("./Markdown.utils").then((m) => m.default),
  ]);
  // `skill-text` is the element `rehypeSkillRefs` wraps a text in; it is not
  // an HTML tag, so the components type has no key for it.
  const components = {
    ...defaultComponents,
    [SKILL_TEXT_TAG]: SkillText,
  } as unknown as typeof defaultComponents;
  return {
    default: () => (
      <MarkdownTextPrimitive
        preprocess={preprocessMarkdown}
        remarkPlugins={[remarkGfm, [remarkMath, remarkMathOptions]]}
        rehypePlugins={[rehypeKatex, rehypeSkillRefs]}
        urlTransform={markdownUrlTransform}
        className="aui-md"
        components={components}
      />
    ),
  };
});

const LazyMarkdownContent = retryableLazy(async () => {
  const [
    { default: ReactMarkdown },
    { default: remarkGfm },
    { default: remarkMath },
    { default: rehypeKatex },
    // Not `defaultComponents`: that map relies on assistant-ui context
    // (PreContext / special SyntaxHighlighter and CodeHeader keys) that
    // plain react-markdown never provides — code blocks would render as
    // unhighlighted inline code.
    plainComponents,
  ] = await Promise.all([
    import("react-markdown"),
    import("remark-gfm"),
    import("remark-math"),
    import("rehype-katex"),
    import("./Markdown.utils").then((m) => m.plainMarkdownComponents),
  ]);
  return {
    default: ({ children }: { children: string }) => (
      <div className="aui-md">
        <ReactMarkdown
          remarkPlugins={[remarkGfm, [remarkMath, remarkMathOptions]]}
          rehypePlugins={[rehypeKatex]}
          urlTransform={markdownUrlTransform}
          components={plainComponents}
        >
          {preprocessMarkdown(children)}
        </ReactMarkdown>
      </div>
    ),
  };
});

const PlainText = ({ text }: { text: string }) => (
  <div className="aui-md">
    <p className="whitespace-pre-wrap break-words">{text}</p>
  </div>
);

type FallbackBoundaryProps = {
  text: string;
  onRetry: () => void;
  children: ReactNode;
};

/**
 * The renderer chunks above are fetched on first use — in a new chat that is
 * the first message sent. With the host offline the fetch fails, and without
 * a boundary the rejected `lazy` tears down the whole widget root, error
 * banner included. Show the raw text instead and try the renderer again once
 * the browser reports the connection is back.
 */
class FallbackBoundary extends Component<
  FallbackBoundaryProps,
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(err: Error, info: ErrorInfo) {
    logger.warn(
      "markdown: renderer failed, showing plain text:",
      err,
      info.componentStack
    );
  }

  componentDidMount() {
    window.addEventListener("online", this.handleOnline);
  }

  componentWillUnmount() {
    window.removeEventListener("online", this.handleOnline);
  }

  private handleOnline = () => {
    if (!this.state.failed) return;
    this.props.onRetry();
    this.setState({ failed: false });
  };

  render() {
    if (this.state.failed) return <PlainText text={this.props.text} />;
    return this.props.children;
  }
}

// assistant-ui renders this as a message part's `Text` component and passes
// the part's `text`; the primitive itself reads it from context, the prop
// only feeds the fallback.
const MarkdownTextImpl = ({ text = "" }: { text?: string }) => {
  if (typeof document === "undefined") return null;
  const Lazy = LazyMarkdownText.get();
  return (
    <FallbackBoundary text={text} onRetry={LazyMarkdownText.retry}>
      <Suspense fallback={null}>
        <Lazy />
      </Suspense>
    </FallbackBoundary>
  );
};

const MarkdownContentImpl = ({ children }: { children: string }) => {
  if (typeof document === "undefined") return null;
  const Lazy = LazyMarkdownContent.get();
  return (
    <FallbackBoundary text={children} onRetry={LazyMarkdownContent.retry}>
      <Suspense fallback={null}>
        <Lazy>{children}</Lazy>
      </Suspense>
    </FallbackBoundary>
  );
};

export const MarkdownText = memo(MarkdownTextImpl);
export const MarkdownContent = memo(MarkdownContentImpl);
