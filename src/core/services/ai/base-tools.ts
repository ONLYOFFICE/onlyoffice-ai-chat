import type { ThreadMessageLike } from "@assistant-ui/react";
import type { TMCPItem } from "../../../shared/mcp-item";

/**
 * Key under `metadata.custom` of a user message that carries the base
 * tools a thread settled on with that round.
 */
export const BASE_TOOLS_KEY = "baseTools";

/**
 * The base tools of a thread: per server, the names of the tools it
 * listed by the first round of the thread that saw it.
 */
export type BaseTools = Record<string, string[]>;

/**
 * The base tools a thread has stored. A server appears once, on the
 * first round that saw it, so the earliest message that names it wins.
 *
 * @param messages - The thread's messages, oldest first.
 * @returns The stored sets; empty when none was stored yet.
 */
export function readBaseTools(
  messages: ReadonlyArray<Pick<ThreadMessageLike, "metadata">>
): BaseTools {
  const base: BaseTools = {};
  for (const message of messages) {
    const stored = message.metadata?.custom?.[BASE_TOOLS_KEY];
    if (!stored || typeof stored !== "object") continue;
    for (const [server, names] of Object.entries(stored)) {
      if (server in base || !Array.isArray(names)) continue;
      base[server] = names.filter(
        (name): name is string => typeof name === "string"
      );
    }
  }
  return base;
}

/**
 * Put base tools on a message's `metadata.custom`, next to whatever it
 * holds there.
 *
 * @param message - The user message of the round.
 * @param base - The sets the round settled on.
 * @returns The message to store.
 */
export function withBaseTools(
  message: ThreadMessageLike,
  base: BaseTools
): ThreadMessageLike {
  const stored = message.metadata?.custom?.[BASE_TOOLS_KEY] as
    BaseTools | undefined;
  return {
    ...message,
    metadata: {
      ...message.metadata,
      custom: {
        ...message.metadata?.custom,
        [BASE_TOOLS_KEY]: { ...base, ...stored },
      },
    },
  };
}

/** What {@link pinBaseTools} settled. */
export type PinnedBaseTools = {
  /** The tools of the round, the base ones marked to stay loaded. */
  tools: TMCPItem[];
  /**
   * Servers seen for the first time in the thread, with the tools they
   * list now. Absent when every server already has its set.
   */
  added?: BaseTools;
};

/**
 * Keep the base tools of the given servers loaded: the ones a server
 * listed by the thread's first round with it. They stay in the cached
 * head of every request, and whatever the server lists later is left to
 * the round's own rule (deferred behind the provider's tool search). A
 * server with no stored set yet has all its current tools kept, and
 * they are returned in `added` for the caller to store.
 *
 * A tool whose source set `deferLoading` itself is left alone.
 *
 * @param tools - The tools of the round.
 * @param servers - Server types whose base tools stay loaded.
 * @param known - The sets the thread has stored.
 * @returns The marked tools, and the sets to store if any is new.
 */
export function pinBaseTools(
  tools: TMCPItem[],
  servers: ReadonlyArray<string>,
  known: BaseTools
): PinnedBaseTools {
  if (servers.length === 0) return { tools };
  const added: BaseTools = {};
  const pinned = tools.map((tool) => {
    const server = tool.serverType;
    if (server === undefined || !servers.includes(server)) return tool;
    if (!(server in known)) (added[server] ??= []).push(tool.name);
    else if (!known[server].includes(tool.name)) return tool;
    return tool.deferLoading === undefined
      ? { ...tool, deferLoading: false }
      : tool;
  });
  return Object.keys(added).length > 0
    ? { tools: pinned, added }
    : { tools: pinned };
}
