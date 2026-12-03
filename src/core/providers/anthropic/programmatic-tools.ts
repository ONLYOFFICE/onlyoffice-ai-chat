import type { ThreadMessageLike } from "@assistant-ui/react";
import type { TMCPItem } from "../../../shared/mcp-item";
import {
  allowsProgrammaticCalls,
  readProgramData,
} from "../../../shared/programmatic-tools";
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
 * Whether a program may call the tool on this API. A strict tool may
 * not: the API refuses `strict` together with a code execution caller,
 * and the schema guarantee is the one the source asked for.
 *
 * @param tool - A tool of the request.
 * @returns Whether the tool goes out with a code execution caller.
 */
export const isOpenToPrograms = (tool: TMCPItem): boolean =>
  allowsProgrammaticCalls(tool) && tool.strict !== true;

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
