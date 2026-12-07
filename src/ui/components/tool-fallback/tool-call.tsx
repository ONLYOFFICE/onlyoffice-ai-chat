import {
  type ToolCallMessagePartComponent,
  useAuiState,
} from "@assistant-ui/react";
import {
  isProgramPart,
  readProgramCaller,
} from "../../../shared/programmatic-tools";
import { HOST_CALL_TOOL_NAME, readHostCall } from "../../../shared/host-call";
import { ToolFallback } from "./index";
import { ProgramCard } from "./program-card";
import { useIsInCollapsedToolGroup } from "./tool-group";

const readCode = (args: unknown, argsText: string | undefined): string => {
  const code = (args as { code?: unknown } | null | undefined)?.code;
  if (typeof code === "string") return code;
  try {
    const parsed = JSON.parse(argsText || "{}") as { code?: unknown };
    return typeof parsed.code === "string" ? parsed.code : "";
  } catch {
    // still streaming
    return "";
  }
};

/**
 * The card of any tool call of a reply. A program (see
 * `shared/programmatic-tools`) gets {@link ProgramCard} with the calls it
 * made folded inside; such a call draws nothing where it stands in the
 * reply, as long as its program is there to show it. Everything else is
 * {@link ToolFallback}.
 */
const ToolCall: ToolCallMessagePartComponent = (props) => {
  const content = useAuiState((s) => s.message.content);
  const { toolName, toolCallId, artifact } = props;
  const inCollapsedGroup = useIsInCollapsedToolGroup();
  // A call the host ran itself is named by the host, not by a tool list.
  const hostCallTitle = useAuiState((s) =>
    toolName === HOST_CALL_TOOL_NAME ? readHostCall(s.message)?.title : undefined
  );

  if (isProgramPart({ type: "tool-call", toolName, artifact })) {
    // A closed group shows only what its calls produced for the reader; a
    // program's card is a row like any other.
    if (inCollapsedGroup) return null;
    const calls = content.filter(
      (part) =>
        part.type === "tool-call" && readProgramCaller(part) === toolCallId
    );
    return (
      <ProgramCard
        code={readCode(props.args, props.argsText)}
        result={props.result}
        isError={props.isError}
        calls={calls as unknown as Parameters<typeof ProgramCard>[0]["calls"]}
      />
    );
  }

  const caller = readProgramCaller({ artifact });
  const isFolded =
    caller !== undefined &&
    content.some(
      (part) =>
        part.type === "tool-call" &&
        part.toolCallId === caller &&
        isProgramPart(part)
    );
  return isFolded ? null : <ToolFallback {...props} label={hostCallTitle} />;
};

export { ToolCall };
