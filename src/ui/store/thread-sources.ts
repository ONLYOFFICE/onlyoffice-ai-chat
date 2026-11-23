import type { StoreApi, UseBoundStore } from "zustand";
import type { ContextRoom } from "../../core/storage";
import type { SettingsAdapter } from "../../shared/settings-adapter";
import logger from "../../shared/logger";
import {
  FOLDER_CONTEXTS_LIMIT,
  type CloudsStoreState,
  type SelectedContextFolder,
  type ThreadSourceList,
  type ThreadSources,
} from "./create-clouds-store";
import type { ThreadsStoreState } from "./create-threads-store";

/**
 * Where the sources connected to each conversation are kept between page
 * loads (`CreateStoresConfig.threadSources`). The thread storage has no
 * field for them, so they go to a key/value store of the host's - the one
 * it hands the widget as its `SettingsAdapter` will do.
 */
export interface ThreadSourcesConfig {
  /** Kept per conversation, under keys starting with `ai-chat.thread-sources`. */
  storage: SettingsAdapter;
  /**
   * Keeps apart the records of different users of one browser profile -
   * the host's user id. Omitted: one set of records for everyone.
   */
  scope?: string;
}

const KEY_PREFIX = "ai-chat.thread-sources";
const RECORD_VERSION = 1;

const toRoom = (value: unknown): ContextRoom | null => {
  if (!value || typeof value !== "object") return null;
  const { id, name, path, kind } = value as Record<string, unknown>;
  if (typeof id !== "string" || typeof name !== "string") return null;
  return {
    id,
    name,
    ...(typeof path === "string" ? { path } : {}),
    // An entry saved before the kind existed has none, and stays a folder.
    ...(kind === "room" || kind === "folder" ? { kind } : {}),
  };
};

const toList = (value: unknown, limit?: number): SelectedContextFolder[] => {
  if (!Array.isArray(value)) return [];
  const list: SelectedContextFolder[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const { cloud, room } = entry as Record<string, unknown>;
    const parsed = toRoom(room);
    if (typeof cloud !== "string" || !parsed) continue;
    const key = `${cloud}:${parsed.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    list.push({ cloud, room: parsed });
  }
  return limit === undefined ? list : list.slice(0, limit);
};

/**
 * A conversation's record as {@link ThreadSources}, or `null` when there is
 * none or it cannot be read. Entries that are not a source are dropped, a
 * list the record lacks is empty, and the data sources are cut at
 * {@link FOLDER_CONTEXTS_LIMIT}.
 */
export function parseThreadSources(raw: string | null): ThreadSources | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  return {
    skillSets: toList(record.skillSets),
    knowledgeBases: toList(record.knowledgeBases),
    dataSources: toList(record.dataSources, FOLDER_CONTEXTS_LIMIT),
  };
}

/** A conversation's sources as its record stores them. */
export function serializeThreadSources(sources: ThreadSources): string {
  return JSON.stringify({ v: RECORD_VERSION, ...sources });
}

/** What {@link bindThreadSources} hands back to the bundle. */
export interface ThreadSourcesBinding {
  /** Drops the record of a deleted conversation. */
  forget: (threadId: string) => void;
  /** Stops following the stores. */
  dispose: () => void;
}

/**
 * Keeps the sources of every conversation - its skill sets, knowledge bases
 * and data sources - and brings them back when it is opened again, after a
 * page reload as well:
 *
 * - whatever is connected while a conversation is open is its record; a
 *   new chat, not yet sent, keeps a record of its own (the draft), which
 *   the bundle starts with;
 * - when a new chat gets its id with its first round, the draft becomes
 *   that conversation's record;
 * - opening a conversation puts back its record, except the lists the host
 *   sets itself (`hostOwnedSources`); a conversation with no record (one
 *   from before this existed) leaves the sources as they are, and so does
 *   a new chat, which starts with what was connected.
 *
 * A storage that fails is logged and the chat goes on without the memory.
 */
export function bindThreadSources({
  config,
  useThreadsStore,
  useCloudsStore,
}: {
  config: ThreadSourcesConfig;
  useThreadsStore: UseBoundStore<StoreApi<ThreadsStoreState>>;
  useCloudsStore: UseBoundStore<StoreApi<CloudsStoreState>>;
}): ThreadSourcesBinding {
  const { storage, scope } = config;
  const base = scope ? `${KEY_PREFIX}.${scope}` : KEY_PREFIX;
  // The unsent new chat is "" to the threads store.
  const keyOf = (threadId: string) =>
    threadId ? `${base}:thread:${threadId}` : `${base}:draft`;

  const read = (threadId: string): ThreadSources | null => {
    try {
      return parseThreadSources(storage.get(keyOf(threadId)));
    } catch (error) {
      logger.warn("[thread-sources] read failed", error);
      return null;
    }
  };
  const write = (threadId: string, sources: ThreadSources) => {
    try {
      storage.set(keyOf(threadId), serializeThreadSources(sources));
    } catch (error) {
      logger.warn("[thread-sources] write failed", error);
    }
  };
  const remove = (threadId: string) => {
    try {
      storage.remove(keyOf(threadId));
    } catch (error) {
      logger.warn("[thread-sources] remove failed", error);
    }
  };
  const current = (): ThreadSources => {
    const state = useCloudsStore.getState();
    return {
      skillSets: state.selectedContextFolders,
      knowledgeBases: state.selectedKnowledgeFolders,
      dataSources: state.selectedFolderContexts,
    };
  };

  // A fresh bundle is a new chat: it starts with the draft's sources.
  const draft = read("");
  if (draft && !useThreadsStore.getState().threadId) {
    useCloudsStore.getState().restoreSources(draft);
  }

  const stopThreads = useThreadsStore.subscribe((state, prev) => {
    if (state.threadId === prev.threadId) return;
    if (!state.threadId) {
      // A new chat starts with what was connected: that is its draft now.
      write("", current());
      return;
    }
    if (state._draftEpoch === prev._draftEpoch) {
      // The new chat got its id with its first round (see `_draftEpoch`):
      // what it was started with is that conversation's record.
      write(state.threadId, current());
      if (!prev.threadId) remove("");
      return;
    }
    const saved = read(state.threadId);
    if (!saved) return;
    const owned = useCloudsStore.getState().hostOwnedSources;
    const lists: Partial<ThreadSources> = { ...saved };
    for (const list of owned) delete lists[list];
    useCloudsStore.getState().restoreSources(lists);
  });

  const stopClouds = useCloudsStore.subscribe((state, prev) => {
    if (
      state.selectedContextFolders === prev.selectedContextFolders &&
      state.selectedKnowledgeFolders === prev.selectedKnowledgeFolders &&
      state.selectedFolderContexts === prev.selectedFolderContexts
    )
      return;
    write(useThreadsStore.getState().threadId, current());
  });

  return {
    forget: (threadId) => {
      if (threadId) remove(threadId);
    },
    dispose: () => {
      stopThreads();
      stopClouds();
    },
  };
}

export type { ThreadSourceList, ThreadSources };
