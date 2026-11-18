import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { useEffect, useState } from "react";
import { useApi } from "../../providers/ApiProvider";
import { useI18n } from "../../providers/LocalesProvider";
import { useToolCallSource } from "./use-tool-source";
import {
  readPartialToolIntent,
  readToolIntent,
  stripToolIntent,
} from "../../../shared/tool-intent";
import { cn } from "../../../shared/utils";
import { Icon } from "../icon";
import { LoadingDots } from "../loading-dots";
import { IconButton } from "../icon-button";
import useCopyToClipboard from "../markdown/hooks/useCopyToClipboard";
import { ImageGeneratingPlaceholder } from "./image-generating";
import { ProgressThread } from "./progress-thread";
import { readToolProgress } from "../../../shared/tool-progress";
import { BoundedImage } from "../bounded-image";
import {
  collectResultImages,
  redactResultImages,
  toImageSrc,
} from "./result-images";
import { openExternalUrl, toExternalUrl } from "./external-url";
import { GeneratedImageCard, generatedImageName } from "./generated-image-card";
import { ToolRendererBoundary } from "./renderer-boundary";
import type { GeneratedImage } from "../../pages/chat/generated-image-actions";
import { useWidgetConfig } from "../../../widget-config";

/** What a stored picture's attachment record gives the card. */
type StoredImage = { base64: string; title?: string; path?: string };

/** A picture ready to draw, with its stored record's details when it has one. */
type ResolvedImage = {
  src: string;
  ref?: string;
  title?: string;
  path?: string;
};

const TOOL_CALL_COLOR = "var(--chat-message-tool-call-name-color)";
// The header row (tool glyph + intent + chevron) reads as a muted aside, not
// as a labelled chip — see the tool-call mockups.
const INTENT_COLOR = "var(--text-tertiary)";
// Pictures rendered under one tool card.
const MAX_SHOWN_IMAGES = 5;

export const ToolFallback: ToolCallMessagePartComponent = ({
  toolName,
  toolCallId,
  argsText,
  result,
  artifact,
}) => {
  const { t, isRTL } = useI18n();
  const api = useApi();

  const [isCollapsed, setIsCollapsed] = useState(true);
  const { isCopied: isArgsCopied, copyToClipboard: copyArgs } =
    useCopyToClipboard({ copiedDuration: 2000 });
  const { isCopied: isResultCopied, copyToClipboard: copyResult } =
    useCopyToClipboard({ copiedDuration: 2000 });

  // "Source" shown in the expanded card — resolved the way the MCP Servers
  // page names its cards (see `useToolCallSource`).
  const {
    type: serverType,
    name,
    displayName,
    sourceLabel,
  } = useToolCallSource(toolName);
  const { toolResultRenderers } = useWidgetConfig();
  // The host's renderer of this tool, by the name the model called or by
  // the bare one; the full name wins.
  const HostRenderer =
    toolResultRenderers?.[toolName] ?? toolResultRenderers?.[name];

  const isLoading = result === undefined;
  // MCP-shaped progress the tool reports while it runs, when progress is
  // switched on (see `shared/tool-progress`).
  const progress = isLoading ? readToolProgress(artifact) : [];

  const isWebSearch = name === "web_search";
  const isWebCrawling = name === "web_crawling";
  const isImageGeneration = name === "generate_image";

  let webSearchName = "";

  let argsTextFinal = argsText;
  let toolIntent: string | undefined;
  let argsObject: Record<string, unknown> = {};
  try {
    const parsedArgs = JSON.parse(argsTextFinal);
    // Some providers wrap the real arguments in an `args` envelope.
    const inner = parsedArgs?.args ? parsedArgs.args : parsedArgs;

    // The synthetic `aiChatIntent` field (injected into every tool schema)
    // carries the model's one-line description of the call. Use it as the
    // label, then strip it so it never leaks into the raw arguments view.
    toolIntent = readToolIntent(inner);
    const stripped = stripToolIntent(inner);
    argsTextFinal = JSON.stringify(stripped);
    if (stripped && typeof stripped === "object" && !Array.isArray(stripped)) {
      argsObject = stripped;
    }

    webSearchName = argsTextFinal
      ? isWebSearch
        ? JSON.parse(argsTextFinal).query
        : isWebCrawling
          ? JSON.parse(argsTextFinal).urls[0]
          : ""
      : "";
  } catch {
    // Arguments still streaming: not valid JSON yet, but the intent (listed
    // first in the schema) is usually complete long before the rest.
    toolIntent = readPartialToolIntent(argsText);
  }

  // The crawled page the header links to. The URL is model-chosen, so a
  // non-http(s) one (or one still streaming) leaves the card a plain,
  // expandable tool call instead of a link.
  const crawlUrl = isWebCrawling ? toExternalUrl(webSearchName) : null;

  let parsedResult = result;
  try {
    parsedResult = typeof result === "string" ? JSON.parse(result) : result;
  } catch {
    // ignore
  }

  // Pictures the tool returned — the built-in `generate_image` payload or
  // MCP `image` content blocks, either inline or as `storage.attachments`
  // refs once persisted (see `collectResultImages`). Refs are hydrated
  // through `api.attachments`, which routes in-process or over HTTP
  // depending on the deployment mode, so the megabyte-scale base64 is
  // never re-sent to the model or kept in the message list.
  const resultImages = collectResultImages(parsedResult);
  // A screenshot loop can return any number of pictures; the card shows the
  // first few and leaves the rest unfetched. The model still gets them all.
  const shownImages = resultImages.slice(0, MAX_SHOWN_IMAGES);
  const refKey = shownImages
    .map((img) => (img.kind === "ref" ? img.ref : ""))
    .join("|");
  const [refImages, setRefImages] = useState<Record<string, StoredImage>>({});

  useEffect(() => {
    if (!refKey.replace(/\|/g, "")) {
      // Keep the same (empty) object: a fresh `{}` would re-render, and a
      // host whose `useApi` returns a new object per render would loop.
      setRefImages((prev) => (Object.keys(prev).length ? {} : prev));
      return;
    }
    let cancelled = false;
    const refs = refKey.split("|").filter(Boolean);
    Promise.all(
      refs.map((ref) =>
        api.attachments
          .get(ref)
          .then((record) => [ref, record] as const)
          .catch(() => [ref, null] as const)
      )
    ).then((entries) => {
      if (cancelled) return;
      const next: Record<string, StoredImage> = {};
      for (const [ref, record] of entries) {
        if (!record?.base64) continue;
        next[ref] = {
          base64: record.base64,
          title: record.title,
          path: record.path,
        };
      }
      setRefImages(next);
    });
    return () => {
      cancelled = true;
    };
  }, [api, refKey]);

  // Each shown picture once it can be drawn, with what its stored record
  // says about it (a generated image's card names the file).
  const resolvedImages = shownImages
    .map((img): ResolvedImage | null => {
      if (img.kind === "inline") return { src: img.src };
      const stored = refImages[img.ref];
      return stored
        ? {
            src: toImageSrc(stored.base64),
            ref: img.ref,
            title: stored.title,
            path: stored.path,
          }
        : null;
    })
    .filter((img): img is ResolvedImage => img !== null);

  // While an image is being generated (or its stored ref is still hydrating)
  // show a placeholder box with a loader, then swap in the finished image —
  // ChatGPT-style. The `error` guard prevents an infinite placeholder when
  // generation failed. A hydrating ref of any tool shows the same box.
  const hasPendingRef = shownImages.some(
    (img) => img.kind === "ref" && !refImages[img.ref]
  );
  const isImagePending =
    resolvedImages.length === 0 &&
    !parsedResult?.data?.error &&
    ((isImageGeneration && isLoading) || hasPendingRef);

  // The raw-result view hides inline base64 behind a placeholder; the
  // picture itself renders below the card.
  const displayResult =
    resultImages.some((img) => img.kind === "inline") && parsedResult !== result
      ? JSON.stringify(redactResultImages(parsedResult), null, 2)
      : typeof result === "string"
        ? result
        : JSON.stringify(result, null, 2);

  // The model describes each call in one line via the synthetic `aiChatIntent`
  // field. When it did, that sentence is a better chip label than the raw tool
  // id — same treatment `web_search` already gets with its query. The real tool
  // name then moves into the expanded body so it stays available (the approval
  // dialog and debugging both need it). A trailing ellipsis the model wrote is
  // dropped: the running dots already carry the "still working" cue.
  const chipLabel = toolIntent?.replace(/[.…\s]+$/, "") || undefined;

  const imageSlot =
    resolvedImages.length > 0 ? (
      <div className="flex flex-col gap-[8px]">
        {resolvedImages.map((img, i) => {
          // A generated image is the answer itself: a card that names the
          // file and offers Download and the host's actions. A picture
          // another tool returns (a screenshot, a chart) is a preview,
          // capped so a tall one doesn't push the reply away.
          if (isImageGeneration) {
            const image: GeneratedImage = {
              name: generatedImageName(img.title, img.src, t("GeneratedImage")),
              src: img.src,
              ...(img.ref ? { ref: img.ref } : {}),
              ...(img.path ? { path: img.path } : {}),
              toolName,
              ...(toolCallId ? { toolCallId } : {}),
            };
            return <GeneratedImageCard key={img.ref ?? i} image={image} />;
          }
          return (
            <BoundedImage
              key={img.ref ?? i}
              src={img.src}
              alt={t("ToolCallResult")}
              data-testid="tool-call-generated-image"
              maxHeightVar="--chat-message-tool-call-image-max-height"
              className="rounded-[8px]"
            />
          );
        })}
      </div>
    ) : isImagePending ? (
      <ImageGeneratingPlaceholder />
    ) : null;

  // A host that draws this tool's result draws it in place of the pictures
  // above; a renderer that throws falls back to them. The boundary starts
  // over once the result lands.
  const resultSlot = HostRenderer ? (
    <ToolRendererBoundary
      key={isLoading ? "running" : "done"}
      toolName={toolName}
      fallback={imageSlot}
    >
      <HostRenderer
        toolName={toolName}
        name={name}
        serverType={serverType}
        toolCallId={toolCallId}
        args={argsObject}
        result={result}
        parsedResult={parsedResult}
        isRunning={isLoading}
        isError={
          Boolean(parsedResult?.data?.error) || parsedResult?.isError === true
        }
      />
    </ToolRendererBoundary>
  ) : (
    imageSlot
  );

  return (
    <div
      data-testid="tool-call"
      data-tool-name={name}
      className="my-[8px] flex w-full flex-col gap-[8px]"
    >
      <div
        data-testid="tool-call-header"
        className={cn(
          "flex items-center gap-[10px]",
          (!isLoading || crawlUrl) && "cursor-pointer"
        )}
        onClick={() => {
          if (crawlUrl) {
            openExternalUrl(crawlUrl);
            return;
          }

          // Still running: no toggle is shown, so the row isn't interactive.
          if (isLoading) {
            return;
          }

          setIsCollapsed(!isCollapsed);
        }}
      >
        {/* Icon slot: the tool glyph, swapped for the error mark when the call
            came back with one. No success tick — a resolved call is signalled
            by the toggle chevron replacing the running dots. */}
        {parsedResult?.data?.error ? (
          <Icon name="status.error" size={16} noColor />
        ) : isWebSearch ? (
          <Icon name="btn-web-search" size={24} color={INTENT_COLOR} />
        ) : (
          <Icon name="code" size={24} color={INTENT_COLOR} isStroke />
        )}
        <span
          data-testid="tool-call-label"
          className="min-w-0 truncate font-normal text-[var(--text-tertiary)]"
        >
          {isWebSearch
            ? webSearchName
            : isWebCrawling
              ? `${name} | ${webSearchName}`
              : (chipLabel ?? name)}
          {/* Running: animated dots trail the intent. Resolved: they give way
              to the chevron below. */}
          {isLoading ? <LoadingDots /> : null}
        </span>
        {crawlUrl ? (
          <Icon name="btn-external" size={16} color={INTENT_COLOR} isStroke />
        ) : isLoading ? null : (
          <span className={isRTL && isCollapsed ? "rotate-180" : ""}>
            <Icon
              name={!isCollapsed ? "arrow.bottom" : "arrow.right"}
              size={16}
              width={8}
              height={8}
              color={INTENT_COLOR}
              isStroke
            />
          </span>
        )}
      </div>
      {progress.length > 0 ? <ProgressThread entries={progress} /> : null}
      {!isCollapsed ? (
        <div
          data-testid="tool-call-body"
          className="flex flex-col gap-[8px] mt-[8px] px-[12px] py-[8px] bg-[var(--chat-message-tool-call-body-background-color)] rounded-[12px]"
        >
          <div className="flex flex-col gap-[4px]">
            <p
              data-testid="tool-call-title"
              className="truncate font-bold text-[var(--chat-message-tool-call-header-color)]"
            >
              {t("ToolCall")} · {displayName}
            </p>
            <p
              data-testid="tool-call-source"
              className="truncate text-[var(--text-tertiary)]"
            >
              {t("ToolCallSource")}: {sourceLabel}
            </p>
          </div>
          {isWebSearch ? null : (
            <div className="">
              <p className="flex flex-row items-center justify-between text-[var(--chat-message-tool-call-header-color)] font-bold">
                {t("ToolCallArguments")}
                <span
                  data-testid="tool-call-copy-arguments-button"
                  onClick={() => copyArgs(argsTextFinal ? argsTextFinal : "{}")}
                  className="cursor-pointer"
                >
                  <Icon
                    name={isArgsCopied ? "checked" : "btn-copy"}
                    size={24}
                    color={TOOL_CALL_COLOR}
                    isStroke
                  />
                </span>
              </p>
              <pre
                data-testid="tool-call-arguments"
                className="max-h-[200px] overflow-y-auto whitespace-pre-wrap text-[var(--chat-message-tool-call-pre-color)] border border-[var(--chat-message-tool-call-pre-border-color)] bg-[var(--chat-message-tool-call-pre-background-color)] px-[8px] py-[2px] rounded-[4px]"
              >
                {argsTextFinal ? argsTextFinal : "{}"}
              </pre>
            </div>
          )}
          {result !== undefined && (
            <div className="">
              {isWebSearch ? (
                <div>
                  {(() => {
                    try {
                      // Check if there's an error in the result

                      if (parsedResult?.data?.error) {
                        return (
                          <pre className="max-h-[200px] overflow-y-auto whitespace-pre-wrap text-[var(--chat-message-tool-call-pre-color)] border border-[var(--chat-message-tool-call-pre-border-color)] bg-[var(--chat-message-tool-call-pre-background-color)] px-[8px] py-[2px] rounded-[4px]">
                            {typeof parsedResult === "string"
                              ? result
                              : parsedResult?.data?.error}
                          </pre>
                        );
                      }

                      const searchResults = parsedResult?.data || [];

                      return searchResults.length > 0 ? (
                        <div className="flex flex-col gap-[10px]">
                          {searchResults.map(
                            (item: {
                              id: string;
                              title: string;
                              url: string;
                              publishedDate?: string;
                              author?: string;
                            }) => (
                              <div
                                key={item.id}
                                data-testid="tool-call-web-search-result"
                                className="group h-[36px] px-[8px] rounded-[4px] flex flex-row items-center justify-between cursor-pointer hover:bg-[var(--drop-down-menu-item-hover-color)] transition-colors"
                                onClick={() => openExternalUrl(item.url)}
                              >
                                <div className="flex flex-row items-center gap-[8px] min-w-0 flex-1">
                                  <IconButton
                                    iconName="btn-web-search"
                                    size={24}
                                    disableHover
                                  />
                                  <h4 className="font-normal text-[var(--chat-message-tool-call-pre-color)] truncate">
                                    {item.title}
                                  </h4>
                                </div>
                                <div className="opacity-0 group-hover:opacity-100 transition-opacity">
                                  <IconButton
                                    iconName="btn-external"
                                    size={24}
                                    disableHover
                                  />
                                </div>
                              </div>
                            )
                          )}
                        </div>
                      ) : (
                        <pre className="max-h-[200px] overflow-y-auto whitespace-pre-wrap text-[var(--chat-message-tool-call-pre-color)] border border-[var(--chat-message-tool-call-pre-border-color)] bg-[var(--chat-message-tool-call-pre-background-color)] px-[8px] py-[2px] rounded-[4px]">
                          {typeof result === "string"
                            ? result
                            : JSON.stringify(result, null, 2)}
                        </pre>
                      );
                    } catch {
                      return (
                        <pre className="max-h-[200px] overflow-y-auto whitespace-pre-wrap text-[var(--chat-message-tool-call-pre-color)] border border-[var(--chat-message-tool-call-pre-border-color)] bg-[var(--chat-message-tool-call-pre-background-color)] px-[8px] py-[2px] rounded-[4px]">
                          {typeof result === "string"
                            ? result
                            : JSON.stringify(result, null, 2)}
                        </pre>
                      );
                    }
                  })()}
                </div>
              ) : (
                <>
                  <p className="flex flex-row items-center justify-between text-[var(--chat-message-tool-call-header-color)] font-bold">
                    {t("ToolCallResult")}
                    <span
                      data-testid="tool-call-copy-result-button"
                      onClick={() =>
                        copyResult(
                          typeof result === "string"
                            ? result
                            : JSON.stringify(result, null, 2)
                        )
                      }
                      className="cursor-pointer"
                    >
                      <Icon
                        name={isResultCopied ? "checked" : "btn-copy"}
                        size={24}
                        color={TOOL_CALL_COLOR}
                        isStroke
                      />
                    </span>
                  </p>
                  <pre
                    data-testid="tool-call-result"
                    className="max-h-[200px] overflow-y-auto whitespace-pre-wrap text-[var(--chat-message-tool-call-pre-color)] border border-[var(--chat-message-tool-call-pre-border-color)] bg-[var(--chat-message-tool-call-pre-background-color)] px-[8px] py-[2px] rounded-[4px]"
                  >
                    {displayResult}
                  </pre>
                </>
              )}
            </div>
          )}
        </div>
      ) : null}
      {resultSlot}
    </div>
  );
};
