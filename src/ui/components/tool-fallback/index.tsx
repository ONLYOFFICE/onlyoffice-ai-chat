import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { type ComponentProps, type FC, useEffect, useState } from "react";
import { useApi } from "../../providers/ApiProvider";
import { useI18n } from "../../providers/LocalesProvider";
import { useToolCallSource } from "./use-tool-source";
import {
  readPartialToolIntent,
  readToolIntent,
  stripToolIntent,
} from "../../../shared/tool-intent";
import {
  readToolSearchData,
  readToolSearchQuery,
} from "../../../shared/tool-search";
import { cn } from "../../../shared/utils";
import { Icon } from "../icon";
import { LoadingDots } from "../loading-dots";
import { IconButton } from "../icon-button";
import useCopyToClipboard from "../markdown/hooks/useCopyToClipboard";
import { ImageGeneratingPlaceholder } from "./image-generating";
import { ProgressThread } from "./progress-thread";
import { readToolProgress } from "../../../shared/tool-progress";
import { GeneratedImage } from "../generated-image";
import { useIsInCollapsedToolGroup, useIsInToolGroup } from "./tool-group";
import {
  collectResultImages,
  redactResultImages,
  toImageSrc,
} from "./result-images";
import { openExternalUrl, toExternalUrl } from "./external-url";
import { ToolRendererBoundary } from "./renderer-boundary";
import { useWidgetConfig } from "../../../widget-config";

const TOOL_CALL_COLOR = "var(--chat-message-tool-call-name-color)";
// The header row (tool glyph + intent + chevron) reads as a muted aside, not
// as a labelled chip — see the tool-call mockups.
const INTENT_COLOR = "var(--text-tertiary)";
// Pictures rendered under one tool card.
const MAX_SHOWN_IMAGES = 5;

const LABEL_CLASS =
  "flex flex-row items-center justify-between text-[var(--chat-message-tool-call-header-color)] font-bold";
const PRE_CLASS =
  "max-h-[200px] overflow-y-auto whitespace-pre-wrap text-[var(--chat-message-tool-call-pre-color)] border border-[var(--chat-message-tool-call-pre-border-color)] bg-[var(--chat-message-tool-call-pre-background-color)] px-[8px] py-[2px] rounded-[4px]";
// Inside a ToolGroup: muted "Arguments:" / "Result:" labels over a roomier,
// pretty-printed code box — see the grouped tool-call mockup.
const GROUP_LABEL_CLASS =
  "mb-[4px] flex flex-row items-center justify-between font-normal text-[var(--text-tertiary)]";
const GROUP_PRE_CLASS =
  "max-h-[200px] overflow-y-auto whitespace-pre-wrap break-words font-mono text-[var(--chat-message-tool-call-pre-color)] border border-[var(--chat-message-tool-call-pre-border-color)] bg-[var(--chat-message-tool-call-pre-background-color)] px-[8px] py-[6px] rounded-[6px]";

/** Indent JSON for reading; anything that isn't JSON is shown as is. */
const prettyJson = (text: string): string => {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
};

/** The props of a tool-call part, plus the name a caller gives the card. */
export type ToolFallbackProps = ComponentProps<ToolCallMessagePartComponent> & {
  /**
   * Names the card in place of the tool: a call the host ran itself has no
   * tool behind it (see `shared/host-call`).
   */
  label?: string;
};

export const ToolFallback: FC<ToolFallbackProps> = ({
  toolName,
  toolCallId,
  argsText,
  result,
  artifact,
  label,
}) => {
  const { t, isRTL } = useI18n();
  const api = useApi();
  // Inside a ToolGroup the call renders as a compact list row: no glyph,
  // chevron pinned to the row's end, details opening in place.
  const inGroup = useIsInToolGroup();
  const inCollapsedGroup = useIsInCollapsedToolGroup();

  const [isCollapsed, setIsCollapsed] = useState(true);
  const { isCopied: isArgsCopied, copyToClipboard: copyArgs } =
    useCopyToClipboard({ copiedDuration: 2000 });
  const { isCopied: isResultCopied, copyToClipboard: copyResult } =
    useCopyToClipboard({ copiedDuration: 2000 });

  // "Source" shown in the expanded card — resolved the way the MCP Servers
  // page names its cards (see `useToolCallSource`).
  const source = useToolCallSource(toolName);
  const { type: serverType, name, sourceLabel } = source;
  const displayName = label ?? source.displayName;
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
  const [refImages, setRefImages] = useState<Record<string, string>>({});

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
          .then((record) => [ref, record?.base64] as const)
          .catch(() => [ref, undefined] as const)
      )
    ).then((entries) => {
      if (cancelled) return;
      const next: Record<string, string> = {};
      for (const [ref, base64] of entries) if (base64) next[ref] = base64;
      setRefImages(next);
    });
    return () => {
      cancelled = true;
    };
  }, [api, refKey]);

  const imageSources = shownImages
    .map((img) =>
      img.kind === "inline"
        ? img.src
        : refImages[img.ref]
          ? toImageSrc(refImages[img.ref])
          : undefined
    )
    .filter((src): src is string => Boolean(src));

  // While an image is being generated (or its stored ref is still hydrating)
  // show a placeholder box with a loader, then swap in the finished image —
  // ChatGPT-style. The `error` guard prevents an infinite placeholder when
  // generation failed. A hydrating ref of any tool shows the same box.
  const hasPendingRef = shownImages.some(
    (img) => img.kind === "ref" && !refImages[img.ref]
  );
  const isImagePending =
    imageSources.length === 0 &&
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
  //
  // A search for deferred tools is run by the provider through a tool of its
  // own, whose schema has no place for the intent: the row says what it is
  // and what the model looked for.
  const isToolSearch =
    readToolSearchData({ type: "tool-call", toolName, artifact }) !== undefined;
  const searchLabel = isToolSearch
    ? [t("ToolSearch"), readToolSearchQuery(argsObject)]
        .filter(Boolean)
        .join(" · ")
    : undefined;
  const chipLabel =
    label ??
    searchLabel ??
    (toolIntent?.replace(/[.…\s]+$/, "") || undefined);

  const imageSlot =
    imageSources.length > 0 ? (
      <div className="flex flex-col gap-[8px]">
        {imageSources.map((src, i) => (
          // A generated image is the answer itself and keeps its size; a
          // picture another tool returns (a screenshot, a chart) is a
          // preview, capped so a tall one doesn't push the reply away.
          // Either opens full size in the image viewer on a click.
          <GeneratedImage
            key={i}
            src={src}
            alt={t("ToolCallResult")}
            maxHeightVar={
              isImageGeneration
                ? undefined
                : "--chat-message-tool-call-image-max-height"
            }
          />
        ))}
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

  // A closed group hides the row, not what the call produced: the pictures
  // (or the host's own rendering) stay on screen under the "N actions" line.
  // The row keeps one shape whatever the group does — same root, same
  // wrapper around the result — so opening or closing the group never
  // remounts a picture or a host's renderer. Closed, the root is
  // `display: contents`: a call with nothing to show takes no room.
  return (
    <div
      data-testid={inCollapsedGroup ? "tool-call-result-slot" : "tool-call"}
      data-tool-name={name}
      data-in-group={inGroup || undefined}
      className={
        inCollapsedGroup
          ? "contents"
          : inGroup
            ? "flex w-full flex-col py-[10px]"
            : "my-[8px] flex w-full flex-col gap-[8px]"
      }
    >
      <div
        data-testid="tool-call-header"
        // A class, not the `hidden` attribute: `flex` would win over it.
        className={cn(
          inCollapsedGroup ? "hidden" : "flex items-center gap-[10px]",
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
        ) : inGroup ? null : isWebSearch ? (
          <Icon name="btn-web-search" size={24} color={INTENT_COLOR} />
        ) : (
          <Icon name="code" size={24} color={INTENT_COLOR} isStroke />
        )}
        <span
          data-testid="tool-call-label"
          className={`min-w-0 truncate font-normal ${inGroup ? "flex-1 text-[var(--chat-message-tool-call-header-color)]" : "text-[var(--text-tertiary)]"}`}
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
      {progress.length > 0 && !inCollapsedGroup ? (
        <ProgressThread entries={progress} />
      ) : null}
      {!isCollapsed && !inCollapsedGroup ? (
        <div
          data-testid="tool-call-body"
          className={
            inGroup
              ? "flex flex-col gap-[12px] mt-[4px]"
              : "flex flex-col gap-[8px] mt-[8px] px-[12px] py-[8px] bg-[var(--chat-message-tool-call-body-background-color)] rounded-[12px]"
          }
        >
          <div className="flex flex-col gap-[4px]">
            {/* In a group the row header already names the call. */}
            <p
              hidden={inGroup}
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
              <p className={inGroup ? GROUP_LABEL_CLASS : LABEL_CLASS}>
                {inGroup
                  ? `${t("ToolGroupArguments")}:`
                  : t("ToolCallArguments")}
                <span
                  data-testid="tool-call-copy-arguments-button"
                  onClick={() => copyArgs(argsTextFinal ? argsTextFinal : "{}")}
                  className="cursor-pointer"
                >
                  <Icon
                    name={isArgsCopied ? "checked" : "btn-copy"}
                    size={24}
                    color={inGroup ? INTENT_COLOR : TOOL_CALL_COLOR}
                    isStroke
                  />
                </span>
              </p>
              <pre
                data-testid="tool-call-arguments"
                className={inGroup ? GROUP_PRE_CLASS : PRE_CLASS}
              >
                {inGroup
                  ? prettyJson(argsTextFinal || "{}")
                  : argsTextFinal
                    ? argsTextFinal
                    : "{}"}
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
                  <p className={inGroup ? GROUP_LABEL_CLASS : LABEL_CLASS}>
                    {inGroup ? `${t("ToolGroupResult")}:` : t("ToolCallResult")}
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
                        color={inGroup ? INTENT_COLOR : TOOL_CALL_COLOR}
                        isStroke
                      />
                    </span>
                  </p>
                  <pre
                    data-testid="tool-call-result"
                    className={inGroup ? GROUP_PRE_CLASS : PRE_CLASS}
                  >
                    {/* A group's row shows the result indented. It is
                        built from the result parsed above; `displayResult`
                        is that already whenever it was re-serialized. */}
                    {inGroup &&
                    typeof result === "string" &&
                    displayResult === result &&
                    parsedResult !== result
                      ? JSON.stringify(parsedResult, null, 2)
                      : displayResult}
                  </pre>
                </>
              )}
            </div>
          )}
        </div>
      ) : null}
      {/* `empty:hidden`: a host renderer that draws nothing must not leave
          a gap behind. */}
      <div className={cn("empty:hidden", inGroup && "mt-[8px]")}>
        {resultSlot}
      </div>
    </div>
  );
};
