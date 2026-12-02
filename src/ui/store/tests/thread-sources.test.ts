import { beforeEach, describe, expect, it, vi } from "vitest";
import { create, type StoreApi, type UseBoundStore } from "zustand";

const mockLoggerWarn = vi.fn();
vi.mock("../../../shared/logger", () => ({
  default: {
    error: () => {},
    warn: (...args: unknown[]) => mockLoggerWarn(...args),
    log: () => {},
    info: () => {},
  },
}));

import {
  createCloudsStore,
  FOLDER_CONTEXTS_LIMIT,
  type CloudsStoreState,
  type CreateCloudsStoreConfig,
  type ThreadSources,
} from "../create-clouds-store";
import type { ThreadsStoreState } from "../create-threads-store";
import {
  bindThreadSources,
  parseThreadSources,
  serializeThreadSources,
} from "../thread-sources";
import type { AppContext } from "../../../app-context";
import type { SettingsAdapter } from "../../../shared/settings-adapter";

const memoryStorage = (): SettingsAdapter & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return {
    data,
    get: (key) => data.get(key) ?? null,
    set: (key, value) => void data.set(key, value),
    remove: (key) => void data.delete(key),
  };
};

const makeClouds = () =>
  createCloudsStore({
    ctx: { platform: { clouds: null } } as unknown as AppContext,
    api: {
      context: {
        getContextFolders: vi.fn().mockResolvedValue([]),
        getRoomSkills: vi.fn().mockResolvedValue([]),
      },
    } as unknown as CreateCloudsStoreConfig["api"],
  });

// Only what the memory reads of the threads store: the open thread and
// the counter that tells a switch from a new chat getting its id.
const makeThreads = () =>
  create(() => ({ threadId: "", _draftEpoch: 0 })) as unknown as UseBoundStore<
    StoreApi<ThreadsStoreState>
  >;

const open = (
  threads: UseBoundStore<StoreApi<ThreadsStoreState>>,
  threadId: string
) => threads.setState((s) => ({ threadId, _draftEpoch: s._draftEpoch + 1 }));

const legal = { cloud: "docspace", room: { id: "10", name: "Legal" } };
const policies = { cloud: "docspace", room: { id: "20", name: "Policies" } };
const room11 = {
  cloud: "docspace",
  room: { id: "11", name: "11", kind: "room" as const },
};
const reports = {
  cloud: "docspace",
  room: { id: "30", name: "Reports", path: "My documents/Reports" },
};

const sourcesOf = (clouds: UseBoundStore<StoreApi<CloudsStoreState>>) => {
  const s = clouds.getState();
  return {
    skillSets: s.selectedContextFolders,
    knowledgeBases: s.selectedKnowledgeFolders,
    dataSources: s.selectedFolderContexts,
  };
};

describe("parseThreadSources", () => {
  it("reads nothing from a missing or broken record", () => {
    expect(parseThreadSources(null)).toBeNull();
    expect(parseThreadSources("")).toBeNull();
    expect(parseThreadSources("{not json")).toBeNull();
    expect(parseThreadSources("[]")).toBeNull();
    expect(parseThreadSources("42")).toBeNull();
  });

  it("loads an entry saved without a kind, which stays a folder", () => {
    const sources = parseThreadSources(
      JSON.stringify({
        dataSources: [
          { cloud: "docspace", room: { id: "30", name: "Reports" } },
          room11,
        ],
      })
    );
    expect(sources?.dataSources).toEqual([
      { cloud: "docspace", room: { id: "30", name: "Reports" } },
      room11,
    ]);
    expect(sources?.dataSources[0].room.kind).toBeUndefined();
    expect(sources?.skillSets).toEqual([]);
    expect(sources?.knowledgeBases).toEqual([]);
  });

  it("drops what is not a source, repeats, an unknown kind, and data sources past the limit", () => {
    const many = Array.from({ length: FOLDER_CONTEXTS_LIMIT + 3 }, (_, i) => ({
      cloud: "docspace",
      room: { id: String(i), name: `F${i}` },
    }));
    const sources = parseThreadSources(
      JSON.stringify({
        skillSets: [
          legal,
          legal,
          { cloud: "docspace" },
          { room: { id: "1", name: "x" } },
          { cloud: "docspace", room: { id: 5, name: "bad id" } },
          "junk",
          { cloud: "docspace", room: { id: "12", name: "Odd", kind: "drive" } },
        ],
        dataSources: many,
      })
    );
    expect(sources?.skillSets).toEqual([
      legal,
      { cloud: "docspace", room: { id: "12", name: "Odd" } },
    ]);
    expect(sources?.dataSources).toHaveLength(FOLDER_CONTEXTS_LIMIT);
  });

  it("reads back what it wrote", () => {
    const sources: ThreadSources = {
      skillSets: [legal],
      knowledgeBases: [policies],
      dataSources: [room11, reports],
    };
    expect(parseThreadSources(serializeThreadSources(sources))).toEqual(
      sources
    );
  });
});

describe("bindThreadSources", () => {
  let storage: ReturnType<typeof memoryStorage>;
  let threads: ReturnType<typeof makeThreads>;
  let clouds: ReturnType<typeof makeClouds>;

  const bind = (scope?: string) =>
    bindThreadSources({
      config: { storage, scope },
      useThreadsStore: threads,
      useCloudsStore: clouds,
    });

  const recordOf = (threadId: string, scope?: string) => {
    const base = scope
      ? `ai-chat.thread-sources.${scope}`
      : "ai-chat.thread-sources";
    return parseThreadSources(
      storage.get(threadId ? `${base}:thread:${threadId}` : `${base}:draft`)
    );
  };

  beforeEach(() => {
    mockLoggerWarn.mockClear();
    storage = memoryStorage();
    threads = makeThreads();
    clouds = makeClouds();
  });

  it("brings a new chat's sources back with its first round, after a reload", () => {
    bind("u1");
    clouds.getState().selectContextFolder("docspace", legal.room);
    clouds.getState().selectKnowledgeFolder("docspace", policies.room);
    clouds.getState().addFolderContext("docspace", room11.room);
    // The first round gives the new chat its id, with no switch.
    threads.setState({ threadId: "t1" });
    expect(recordOf("t1", "u1")).toEqual({
      skillSets: [legal],
      knowledgeBases: [policies],
      dataSources: [room11],
    });
    expect(recordOf("", "u1")).toBeNull();

    // A reload: fresh stores, the host opens the conversation again.
    threads = makeThreads();
    clouds = makeClouds();
    bind("u1");
    expect(sourcesOf(clouds).skillSets).toEqual([]);
    open(threads, "t1");
    expect(sourcesOf(clouds)).toEqual({
      skillSets: [legal],
      knowledgeBases: [policies],
      dataSources: [room11],
    });
  });

  it("keeps what is connected to an open conversation, removals included", () => {
    bind();
    open(threads, "t1");
    clouds.getState().addFolderContext("docspace", reports.room);
    clouds.getState().addFolderContext("docspace", room11.room);
    clouds.getState().deselectFolderContext("docspace", "30");
    expect(recordOf("t1")?.dataSources).toEqual([room11]);
  });

  it("puts each conversation's own sources back as the user moves between them", () => {
    bind();
    open(threads, "a");
    clouds.getState().selectContextFolder("docspace", legal.room);
    open(threads, "b");
    // "b" has no record yet: it opens on what was connected, and keeps it.
    expect(sourcesOf(clouds).skillSets).toEqual([legal]);
    clouds.getState().clearContextFolder();
    clouds.getState().addFolderContext("docspace", reports.room);
    open(threads, "a");
    expect(sourcesOf(clouds)).toEqual({
      skillSets: [legal],
      knowledgeBases: [],
      dataSources: [],
    });
    open(threads, "b");
    expect(sourcesOf(clouds)).toEqual({
      skillSets: [],
      knowledgeBases: [],
      dataSources: [reports],
    });
  });

  it("starts a fresh bundle with the unsent new chat's sources", () => {
    bind();
    clouds.getState().addFolderContext("docspace", reports.room);
    threads = makeThreads();
    clouds = makeClouds();
    bind();
    expect(sourcesOf(clouds).dataSources).toEqual([reports]);
  });

  it("makes what a new chat starts with its draft", () => {
    bind();
    open(threads, "t1");
    clouds.getState().selectKnowledgeFolder("docspace", policies.room);
    open(threads, "");
    expect(recordOf("")?.knowledgeBases).toEqual([policies]);
  });

  it("does not bring back the lists the host sets itself", () => {
    bind();
    open(threads, "t1");
    clouds.getState().selectContextFolder("docspace", legal.room);
    clouds.getState().selectKnowledgeFolder("docspace", policies.room);
    clouds.getState().addFolderContext("docspace", reports.room);
    open(threads, "");
    // The agent's own lists, as the host connects them.
    clouds.getState().setHostOwnedSources(["skillSets", "knowledgeBases"]);
    clouds.getState().clearContextFolder();
    clouds.getState().clearKnowledgeFolder();
    clouds.getState().clearFolderContext();
    const agentSet = { cloud: "docspace", room: { id: "40", name: "Agent" } };
    clouds.getState().selectContextFolder("docspace", agentSet.room);
    open(threads, "t1");
    expect(sourcesOf(clouds)).toEqual({
      skillSets: [agentSet],
      knowledgeBases: [],
      dataSources: [reports],
    });
  });

  it("leaves the sources as they are for a conversation with no record", () => {
    bind();
    clouds.getState().selectContextFolder("docspace", legal.room);
    open(threads, "older");
    expect(sourcesOf(clouds).skillSets).toEqual([legal]);
  });

  it("keeps the records of two users apart", () => {
    bind("u1");
    open(threads, "t1");
    clouds.getState().selectContextFolder("docspace", legal.room);
    expect(recordOf("t1", "u1")?.skillSets).toEqual([legal]);
    expect(recordOf("t1", "u2")).toBeNull();
  });

  it("forgets a deleted conversation", () => {
    const binding = bind();
    open(threads, "t1");
    clouds.getState().selectContextFolder("docspace", legal.room);
    binding.forget("t1");
    expect(recordOf("t1")).toBeNull();
  });

  it("stops following the stores once disposed", () => {
    const binding = bind();
    binding.dispose();
    open(threads, "t1");
    clouds.getState().selectContextFolder("docspace", legal.room);
    expect(storage.data.size).toBe(0);
  });

  it("goes on without the memory when the storage fails", () => {
    const failing: SettingsAdapter = {
      get: () => {
        throw new Error("blocked");
      },
      set: () => {
        throw new Error("blocked");
      },
      remove: () => {
        throw new Error("blocked");
      },
    };
    const binding = bindThreadSources({
      config: { storage: failing },
      useThreadsStore: threads,
      useCloudsStore: clouds,
    });
    open(threads, "t1");
    clouds.getState().selectContextFolder("docspace", legal.room);
    binding.forget("t1");
    expect(sourcesOf(clouds).skillSets).toEqual([legal]);
    expect(mockLoggerWarn).toHaveBeenCalled();
  });
});
