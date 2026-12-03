import type { ThreadMessageLike } from "@assistant-ui/react";
import type { TMCPItem } from "../../../shared/mcp-item";
import {
  allowsProgrammaticCalls,
  joinProgramParts,
  readProgramData,
} from "../../../shared/programmatic-tools";
import { markStrictTools } from "../../../shared/strict-tools";
import { parseClaudeModel } from "./reasoning";

/** Provider type stamped on the programs the Messages API ran. */
export const ANTHROPIC_PROGRAM_PROVIDER = "anthropic";

/**
 * The code execution tool version programs run under. It is also the
 * caller name a tool lists to be callable from a program, and the one
 * the API reports on the calls a program makes.
 */
export const CODE_EXECUTION_TOOL_TYPE = "code_execution_20260120";

/** The fixed name of the code execution tool. */
export const CODE_EXECUTION_TOOL_NAME = "code_execution";

/**
 * Whether a Claude model runs programs that call the request's tools:
 * Opus 4.5, the 4.6 generation and everything after it. Haiku 4.5 and
 * Sonnet 4.5 do not. An id that is not a Claude one reads as unsupported.
 *
 * @param model - The model id of the profile.
 * @returns Whether the model can run programs that call tools.
 * @see https://platform.claude.com/docs/en/agents-and-tools/tool-use/programmatic-tool-calling
 */
export function anthropicSupportsProgrammaticTools(model: string): boolean {
  const parsed = parseClaudeModel(model);
  if (!parsed) return false;
  if (parsed.family === "fable" || parsed.family === "mythos") return true;
  if (parsed.version >= 4.6) return true;
  return parsed.family === "opus" && parsed.version === 4.5;
}

/**
 * Whether a program may call the tool on this API. The API refuses
 * `strict` together with a code execution caller, and the caller wins:
 * `strict` is the chat action's own pick among the closed schemas (see
 * `markStrictTools`), not something a source asked for, while the
 * programmatic mark is the user's switch. Letting `strict` win would
 * switch programs off for every tool the action happened to pick, and
 * for the whole request once it picked them all. `convertTools` sends
 * such a tool without `strict`, and {@link repickStrictTools} hands its
 * place to a tool that can keep the mark.
 *
 * @param tool - A tool of the request.
 * @returns Whether the tool goes out with a code execution caller.
 */
export const isOpenToPrograms = (tool: TMCPItem): boolean =>
  allowsProgrammaticCalls(tool);

/**
 * Choose the strict tools of the request again, among the tools that can
 * keep the mark here. The chat action picks them before it knows the
 * provider, the smallest closed schemas first, and those are often the
 * very tools opened to programs: left as picked, they would hold the
 * places of the request and go out without `strict`, and the request
 * could end up with no strict tool at all. A list the action marked
 * nothing in (the profile does not take `strict`) is left alone.
 *
 * @param tools - The tools of the request, as the chat action marked them.
 * @returns The list with `strict` on tools no program may call only.
 */
export function repickStrictTools(tools: TMCPItem[]): TMCPItem[] {
  if (!tools.some((tool) => tool.strict && isOpenToPrograms(tool))) {
    return tools;
  }
  const unmarked = tools.map((tool): TMCPItem => {
    if (!tool.strict) return tool;
    const { strict, ...rest } = tool;
    void strict;
    return rest;
  });
  return markStrictTools(unmarked, (tool) => !isOpenToPrograms(tool));
}

/**
 * How many times in a row one reply is continued after the API paused
 * it. A pause comes every few minutes of a program's run, so the cap
 * only stops a turn that never ends.
 */
export const MAX_PAUSED_TURNS = 8;

/**
 * The thread to send after the API paused the turn (`stop_reason:
 * "pause_turn"`): the same one with what the paused response holds at
 * its end, which is all the API needs to carry on. A reply that was
 * already being resumed takes the content into its last message, the way
 * the engine will store it, so the program the reply is paused on stays
 * in the last message with the calls it made.
 *
 * @param messages - The thread the paused request was built from.
 * @param paused - The response so far, every paused round joined.
 * @returns The thread of the request that continues the turn.
 */
export function withPausedTurn(
  messages: ThreadMessageLike[],
  paused: ThreadMessageLike
): ThreadMessageLike[] {
  const last = messages[messages.length - 1];
  if (
    last?.role !== "assistant" ||
    !Array.isArray(last.content) ||
    !Array.isArray(paused.content)
  ) {
    return [...messages, paused];
  }
  const content = joinProgramParts(last.content, paused.content);
  return [...messages.slice(0, -1), { ...last, content } as ThreadMessageLike];
}

/**
 * The container of the program the thread is paused on. While a call a
 * program made waits for its result the API refuses a request without
 * the container the program runs in; once the program is over the id is
 * not sent, since an expired container fails the whole request.
 *
 * @param messages - The thread as handed to the provider.
 * @returns The container id, or `undefined` when no program is running.
 */
export function findRunningContainer(
  messages: ThreadMessageLike[]
): string | undefined {
  const last = messages[messages.length - 1];
  if (last?.role !== "assistant" || !Array.isArray(last.content)) {
    return undefined;
  }
  for (let i = last.content.length - 1; i >= 0; i--) {
    const part = last.content[i];
    const program = readProgramData(part);
    if (program?.provider !== ANTHROPIC_PROGRAM_PROVIDER) continue;
    const running = (part as { result?: unknown }).result === undefined;
    return running ? program.container : undefined;
  }
  return undefined;
}
