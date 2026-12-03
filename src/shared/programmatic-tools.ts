import type { ThreadMessageLike } from "@assistant-ui/react";
import type { TMCPItem } from "./mcp-item";
import { readToolSearchData } from "./tool-search";

/**
 * Tool name of the stored part that stands for a program: code the model
 * wrote and the provider ran in its own sandbox, calling the request's
 * tools from inside. The part is a `tool-call` so it travels through
 * storage and the UI like any other call, but nothing ever runs it here.
 */
export const RUN_PROGRAM_TOOL = "run_program";

/** What a provider needs back to resume or replay a program it ran. */
export type ProgramData = {
  /** Provider type whose API issued the program; no other can replay it. */
  provider: string;
  /** The provider's id of the program item. */
  id?: string;
  /** Opaque replay token, sent back unchanged. */
  fingerprint?: string;
  /** The provider's id of the program's output item. */
  outputId?: string;
  /** The provider's container the program runs in. */
  container?: string;
  /** The provider's own result block, sent back as it came. */
  raw?: unknown;
  /**
   * The provider's reasoning items that led to the program, sent back in
   * front of it as they came: an API that ties a program to the reasoning
   * before it refuses the program alone.
   */
  reasoning?: unknown[];
  /** The same for the reasoning in front of the program's output. */
  outputReasoning?: unknown[];
};

/** The fields this module keeps on a tool-call part's `artifact`. */
type ProgramArtifact = {
  program?: ProgramData;
  caller?: string;
  reasoning?: unknown[];
};

/**
 * The provider's reasoning items that led to a call a program made.
 *
 * @param part - A tool-call part.
 * @returns The items in the order they came; empty when there are none.
 */
export function readCallReasoning(part: unknown): unknown[] {
  const reasoning = readArtifact(part)?.reasoning;
  return Array.isArray(reasoning) ? reasoning : [];
}

const readArtifact = (part: unknown): ProgramArtifact | undefined => {
  const artifact = (part as { artifact?: unknown } | null)?.artifact;
  return artifact && typeof artifact === "object"
    ? (artifact as ProgramArtifact)
    : undefined;
};

/**
 * The provider data of a program part.
 *
 * @param part - A content part of an assistant message.
 * @returns The data, or `undefined` for any other part. A source's own
 *   tool that happens to be named {@link RUN_PROGRAM_TOOL} carries none
 *   and stays an ordinary call.
 */
export function readProgramData(part: unknown): ProgramData | undefined {
  const call = part as { type?: unknown; toolName?: unknown } | null;
  if (call?.type !== "tool-call" || call.toolName !== RUN_PROGRAM_TOOL) {
    return undefined;
  }
  const program = readArtifact(part)?.program;
  return program &&
    typeof program === "object" &&
    typeof program.provider === "string"
    ? program
    : undefined;
}

/**
 * Whether a content part stands for a program the provider ran.
 *
 * @param part - A content part of an assistant message.
 * @returns `true` for a part written by {@link withProgramData}.
 */
export const isProgramPart = (part: unknown): boolean =>
  readProgramData(part) !== undefined;

/**
 * The call id of the program that issued a tool call.
 *
 * @param part - A tool-call part.
 * @returns The id, or `undefined` for a call the model made directly.
 */
export function readProgramCaller(part: unknown): string | undefined {
  const caller = readArtifact(part)?.caller;
  return typeof caller === "string" && caller ? caller : undefined;
}

/**
 * Put program data on a part's `artifact`, next to whatever it holds.
 *
 * @param artifact - The part's current `artifact`.
 * @param program - The fields to set; the ones already stored stay.
 * @returns The new `artifact`.
 */
export function withProgramData(
  artifact: unknown,
  program: ProgramData
): Record<string, unknown> {
  const current = (
    artifact && typeof artifact === "object" ? artifact : {}
  ) as ProgramArtifact;
  return { ...current, program: { ...current.program, ...program } };
}

/**
 * Mark a tool call as issued by a program.
 *
 * @param artifact - The part's current `artifact`.
 * @param caller - The program's call id.
 * @returns The new `artifact`.
 */
export function withProgramCaller(
  artifact: unknown,
  caller: string
): Record<string, unknown> {
  const current = artifact && typeof artifact === "object" ? artifact : {};
  return { ...current, caller };
}

type ContentParts = Exclude<ThreadMessageLike["content"], string>;

/**
 * Append a later round to the content a reply already holds, folding
 * what it says about a program the reply already holds into that
 * program's part. A program paused on a tool call (or by the provider
 * itself) finishes in a later round, and the provider stream of that
 * round only knows the program by its call id: left as a part of its
 * own, the output would show as a second program and the first would
 * never get one.
 *
 * @param base - The content the reply holds so far.
 * @param fresh - The content of the round that continues it.
 * @returns The joined content; neither input is changed.
 */
export function joinProgramParts(
  base: ContentParts,
  fresh: ContentParts
): ContentParts {
  const stored = new Map<string, number>();
  base.forEach((part, idx) => {
    if (part.type === "tool-call" && part.toolCallId && readProgramData(part)) {
      stored.set(part.toolCallId, idx);
    }
  });
  if (stored.size === 0) return [...base, ...fresh];
  const content = [...base];
  for (const part of fresh) {
    const update = readProgramData(part);
    const idx =
      update && part.type === "tool-call" && part.toolCallId
        ? stored.get(part.toolCallId)
        : undefined;
    if (!update || part.type !== "tool-call" || idx === undefined) {
      content.push(part);
      continue;
    }
    const target = content[idx] as typeof part;
    content[idx] = {
      ...target,
      // The round that only reports the output carries no code.
      ...(part.argsText ? { args: part.args, argsText: part.argsText } : {}),
      ...(part.result !== undefined ? { result: part.result } : {}),
      ...(part.isError ? { isError: true } : {}),
      artifact: withProgramData(target.artifact, update),
    } as typeof part;
  }
  return content as ContentParts;
}

/**
 * Whether a program may call the tool.
 *
 * @param tool - A tool of the request.
 * @returns `true` when {@link TMCPItem.allowedCallers} names `"programmatic"`.
 */
export const allowsProgrammaticCalls = (tool: TMCPItem): boolean =>
  tool.allowedCallers?.includes("programmatic") === true;

/**
 * The history without the parts only their own provider can send back: a
 * program and a search for deferred tools (see `shared/tool-search`).
 * Both are stored as a `tool-call` but were run by the provider that
 * issued them, so a provider with no such tool has nothing to send them
 * as: left in, they would go out as a function call nobody answered and
 * the request would be refused. The calls a program made stay; they read
 * as calls the model made itself.
 *
 * @param messages - The request history.
 * @returns The history without those parts and without an assistant
 *   message they were the whole of; `messages` itself when there is none.
 */
export function withoutProviderRunParts(
  messages: ThreadMessageLike[]
): ThreadMessageLike[] {
  let changed = false;
  const result: ThreadMessageLike[] = [];
  for (const message of messages) {
    if (message.role !== "assistant" || !Array.isArray(message.content)) {
      result.push(message);
      continue;
    }
    const content = message.content.filter(
      (part) => !readProgramData(part) && !readToolSearchData(part)
    );
    if (content.length === message.content.length) {
      result.push(message);
      continue;
    }
    changed = true;
    if (content.length > 0) {
      result.push({ ...message, content } as ThreadMessageLike);
    }
  }
  return changed ? result : messages;
}
