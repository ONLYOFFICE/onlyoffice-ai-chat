import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppContext } from "../../../app-context";

const mockLoggerError = vi.fn();
vi.mock("../../../shared/logger", () => ({
  default: {
    error: (...args: unknown[]) => mockLoggerError(...args),
    warn: () => {},
    log: () => {},
    info: () => {},
  },
}));

import {
  createCloudsStore,
  type CreateCloudsStoreConfig,
} from "../create-clouds-store";
import { FOLDER_CONTEXTS_LIMIT } from "../create-clouds-store";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeCtx(clouds: AppContext["platform"]["clouds"] = null): AppContext {
  return {
    platform: { clouds },
    // The store must never read context data from here — see the api mock.
    storage: {},
  } as unknown as AppContext;
}

type ContextApi = {
  getContextFolders: ReturnType<typeof vi.fn>;
  getRoomSkills: ReturnType<typeof vi.fn>;
};

function makeApi(context: Partial<ContextApi> = {}) {
  return {
    context: {
      getContextFolders: vi.fn().mockResolvedValue([]),
      getRoomSkills: vi.fn().mockResolvedValue([]),
      ...context,
    },
  };
}

const makeStore = (
  clouds: AppContext["platform"]["clouds"] = null,
  context: Partial<ContextApi> = {}
) =>
  createCloudsStore({
    ctx: makeCtx(clouds),
    api: makeApi(context) as unknown as CreateCloudsStoreConfig["api"],
  });

/** A skill as the store keeps it: tagged with the room it was read from. */
const skill = (id: string, name: string, roomId = "r1") => ({
  id,
  name,
  description: "",
  cloud: "a.example.com",
  roomId,
});

describe("createCloudsStore", () => {
  it("returns a store with initial empty cloudProviders", () => {
    const store = makeStore();
    expect(store.getState().cloudProviders).toEqual([]);
  });

  describe("fetchClouds", () => {
    it("sets empty array when ctx.platform.clouds is null", async () => {
      const store = makeStore(null);
      await store.getState().fetchClouds();
      expect(store.getState().cloudProviders).toEqual([]);
    });

    it("sets empty array when ctx.platform.clouds is undefined", async () => {
      const store = makeStore(undefined as unknown as null);
      await store.getState().fetchClouds();
      expect(store.getState().cloudProviders).toEqual([]);
    });

    it("maps clouds with matching keys correctly", async () => {
      const clouds = {
        getClouds: vi
          .fn()
          .mockResolvedValue([
            { portal: "https://cloud.example.com" },
            { portal: "https://other.example.com" },
          ]),
        getCloudKeys: vi.fn().mockReturnValue([
          {
            url: "https://cloud.example.com",
            keys: [{ id: "k1", value: "api-key-1" }],
          },
          {
            url: "https://other.example.com",
            keys: [{ id: "k2", value: "api-key-2" }],
          },
        ]),
      };

      const store = makeStore(clouds);
      await store.getState().fetchClouds();

      expect(store.getState().cloudProviders).toEqual([
        {
          url: "https://cloud.example.com",
          label: "cloud.example.com",
          apiKey: "api-key-1",
        },
        {
          url: "https://other.example.com",
          label: "other.example.com",
          apiKey: "api-key-2",
        },
      ]);
    });

    it("skips clouds with no matching key", async () => {
      const clouds = {
        getClouds: vi
          .fn()
          .mockResolvedValue([
            { portal: "https://cloud.example.com" },
            { portal: "https://unknown.example.com" },
          ]),
        getCloudKeys: vi.fn().mockReturnValue([
          {
            url: "https://cloud.example.com",
            keys: [{ id: "k1", value: "api-key-1" }],
          },
        ]),
      };

      const store = makeStore(clouds);
      await store.getState().fetchClouds();

      expect(store.getState().cloudProviders).toEqual([
        {
          url: "https://cloud.example.com",
          label: "cloud.example.com",
          apiKey: "api-key-1",
        },
      ]);
    });

    it("skips clouds where key has no value", async () => {
      const clouds = {
        getClouds: vi
          .fn()
          .mockResolvedValue([
            { portal: "https://cloud.example.com" },
            { portal: "https://nokey.example.com" },
          ]),
        getCloudKeys: vi.fn().mockReturnValue([
          {
            url: "https://cloud.example.com",
            keys: [{ id: "k1", value: "api-key-1" }],
          },
          {
            url: "https://nokey.example.com",
            keys: [],
          },
        ]),
      };

      const store = makeStore(clouds);
      await store.getState().fetchClouds();

      expect(store.getState().cloudProviders).toEqual([
        {
          url: "https://cloud.example.com",
          label: "cloud.example.com",
          apiKey: "api-key-1",
        },
      ]);
    });

    it("extracts hostname as label from cloud portal URL", async () => {
      const clouds = {
        getClouds: vi
          .fn()
          .mockResolvedValue([
            { portal: "https://my-docs.onlyoffice.io/some/path" },
          ]),
        getCloudKeys: vi.fn().mockReturnValue([
          {
            url: "https://my-docs.onlyoffice.io/some/path",
            keys: [{ id: "k1", value: "key-abc" }],
          },
        ]),
      };

      const store = makeStore(clouds);
      await store.getState().fetchClouds();

      const providers = store.getState().cloudProviders;
      expect(providers).toHaveLength(1);
      expect(providers[0].label).toBe("my-docs.onlyoffice.io");
    });
  });

  describe("fetchContextFolders", () => {
    beforeEach(() => {
      mockLoggerError.mockClear();
    });

    it("starts empty", () => {
      const store = makeStore();
      expect(store.getState().contextFolders).toEqual([]);
    });

    it("stays empty when the engine answers [] (host without the method)", async () => {
      const store = makeStore();
      await store.getState().fetchContextFolders();
      expect(store.getState().contextFolders).toEqual([]);
    });

    it("stores what the api returned", async () => {
      const folders = [
        { cloud: "a.example.com", rooms: [{ id: "r1", name: "Room 1" }] },
      ];
      const getContextFolders = vi.fn().mockResolvedValue(folders);
      const store = makeStore(null, { getContextFolders });
      await store.getState().fetchContextFolders();
      expect(getContextFolders).toHaveBeenCalledWith();
      expect(store.getState().contextFolders).toEqual(folders);
    });

    it("stays empty when the api returns no clouds", async () => {
      const storage = { getContextFolders: vi.fn().mockResolvedValue([]) };
      const store = makeStore(null, storage);
      await store.getState().fetchContextFolders();
      expect(store.getState().contextFolders).toEqual([]);
    });

    it("replaces a previous result rather than merging", async () => {
      const getContextFolders = vi
        .fn()
        .mockResolvedValueOnce([
          { cloud: "a.example.com", rooms: [{ id: "r1", name: "Room 1" }] },
        ])
        .mockResolvedValueOnce([
          { cloud: "b.example.com", rooms: [{ id: "r2", name: "Room 2" }] },
        ]);
      const store = makeStore(null, { getContextFolders });
      await store.getState().fetchContextFolders();
      await store.getState().fetchContextFolders();
      expect(store.getState().contextFolders.map((f) => f.cloud)).toEqual([
        "b.example.com",
      ]);
    });

    it("drops clouds that have no rooms", async () => {
      const storage = {
        getContextFolders: vi.fn().mockResolvedValue([
          { cloud: "empty.example.com", rooms: [] },
          { cloud: "full.example.com", rooms: [{ id: "r1", name: "Room" }] },
        ]),
      };
      const store = makeStore(null, storage);
      await store.getState().fetchContextFolders();
      expect(store.getState().contextFolders.map((f) => f.cloud)).toEqual([
        "full.example.com",
      ]);
    });

    it("resets to empty and swallows a failing read", async () => {
      const storage = {
        getContextFolders: vi.fn().mockRejectedValue(new Error("boom")),
      };
      const store = makeStore(null, storage);
      store.setState({
        contextFolders: [{ cloud: "x", rooms: [{ id: "1", name: "n" }] }],
      });
      await expect(
        store.getState().fetchContextFolders()
      ).resolves.toBeUndefined();
      expect(store.getState().contextFolders).toEqual([]);
      expect(mockLoggerError).toHaveBeenCalledWith(
        "[clouds-store] getContextFolders failed",
        expect.any(Error)
      );
    });

    it("does not log when the read succeeds", async () => {
      const storage = { getContextFolders: vi.fn().mockResolvedValue([]) };
      const store = makeStore(null, storage);
      await store.getState().fetchContextFolders();
      expect(mockLoggerError).not.toHaveBeenCalled();
    });
  });

  describe("selectContextFolder", () => {
    it("starts with nothing selected", () => {
      const store = makeStore();
      expect(store.getState().selectedContextFolders).toEqual([]);
    });

    it("keeps the picked room together with its cloud", () => {
      const store = makeStore();
      store.getState().selectContextFolder("a.example.com", {
        id: "r1",
        name: "Room 1",
      });
      expect(store.getState().selectedContextFolders).toEqual([
        { cloud: "a.example.com", room: { id: "r1", name: "Room 1" } },
      ]);
    });

    it("takes over a new name of the connected room and keeps its skills", () => {
      const store = makeStore();
      store.getState().selectContextFolder("a.example.com", {
        id: "r1",
        name: "Room 1",
      });
      store.setState({
        roomSkills: [skill("s1", "Skill")],
        disabledSkillIds: ["s1"],
      });
      store.getState().selectContextFolder("a.example.com", {
        id: "r1",
        name: "Room 1 (renamed)",
      });
      expect(store.getState().selectedContextFolders).toEqual([
        { cloud: "a.example.com", room: { id: "r1", name: "Room 1 (renamed)" } },
      ]);
      expect(store.getState().roomSkills).toHaveLength(1);
      expect(store.getState().disabledSkillIds).toEqual(["s1"]);
    });

    it("adds a second room after the first, in pick order", () => {
      const store = makeStore();
      store.getState().selectContextFolder("a.example.com", {
        id: "r1",
        name: "Room 1",
      });
      store.getState().selectContextFolder("b.example.com", {
        id: "r1",
        name: "Other room",
      });
      expect(store.getState().selectedContextFolders).toEqual([
        { cloud: "a.example.com", room: { id: "r1", name: "Room 1" } },
        { cloud: "b.example.com", room: { id: "r1", name: "Other room" } },
      ]);
    });

    it("deselectContextFolder drops that room with its skills and switches", () => {
      const store = makeStore();
      store.getState().selectContextFolder("a.example.com", {
        id: "r1",
        name: "Room 1",
      });
      store.getState().selectContextFolder("a.example.com", {
        id: "r2",
        name: "Room 2",
      });
      store.setState({
        roomSkills: [skill("s1", "S1"), skill("s2", "S2", "r2")],
        disabledSkillIds: ["s1", "s2"],
      });
      store.getState().deselectContextFolder("a.example.com", "r1");
      expect(store.getState().selectedContextFolders).toEqual([
        { cloud: "a.example.com", room: { id: "r2", name: "Room 2" } },
      ]);
      expect(store.getState().roomSkills).toEqual([skill("s2", "S2", "r2")]);
      expect(store.getState().disabledSkillIds).toEqual(["s2"]);
      // Unknown room: nothing changes.
      const before = store.getState().selectedContextFolders;
      store.getState().deselectContextFolder("a.example.com", "nope");
      expect(store.getState().selectedContextFolders).toBe(before);
    });

    it("selectContextFolders replaces the whole set and reads the new rooms", async () => {
      const getRoomSkills = vi
        .fn()
        .mockImplementation((_cloud: string, roomId: string) =>
          Promise.resolve([{ id: `s-${roomId}`, name: roomId, description: "" }])
        );
      const store = makeStore(null, { getRoomSkills });
      store.getState().selectContextFolders("a.example.com", [
        { id: "r1", name: "Room 1" },
        { id: "r2", name: "Room 2" },
      ]);
      expect(store.getState().selectedContextFolders).toEqual([
        { cloud: "a.example.com", room: { id: "r1", name: "Room 1" } },
        { cloud: "a.example.com", room: { id: "r2", name: "Room 2" } },
      ]);
      await vi.waitFor(() =>
        expect(store.getState().roomSkills.map((item) => item.id)).toEqual([
          "s-r1",
          "s-r2",
        ])
      );
      // The same set again is not another read.
      store.getState().selectContextFolders("a.example.com", [
        { id: "r1", name: "Room 1" },
        { id: "r2", name: "Room 2" },
      ]);
      expect(getRoomSkills).toHaveBeenCalledTimes(2);
      // An empty set is a clear.
      store.getState().selectContextFolders("a.example.com", []);
      expect(store.getState().selectedContextFolders).toEqual([]);
      expect(store.getState().roomSkills).toEqual([]);
    });

    it("clearContextFolder drops the pick", () => {
      const store = makeStore();
      store.getState().selectContextFolder("a.example.com", {
        id: "r1",
        name: "Room 1",
      });
      store.getState().clearContextFolder();
      expect(store.getState().selectedContextFolders).toEqual([]);
    });

    it("reads the picked room's skills once, through the api", async () => {
      const getRoomSkills = vi
        .fn()
        .mockResolvedValue([{ id: "s1", name: "S", description: "" }]);
      const store = makeStore(null, { getRoomSkills });
      store.getState().selectContextFolder("a.example.com", {
        id: "r1",
        name: "Room 1",
      });
      expect(getRoomSkills).toHaveBeenCalledTimes(1);
      expect(getRoomSkills).toHaveBeenCalledWith("a.example.com", "r1");
      await vi.waitFor(() =>
        expect(store.getState().roomSkills).toEqual([skill("s1", "S")])
      );
      // Re-picking the same room is not another read.
      store.getState().selectContextFolder("a.example.com", {
        id: "r1",
        name: "Room 1",
      });
      expect(getRoomSkills).toHaveBeenCalledTimes(1);
    });

    it("a fetch does not touch the selection", async () => {
      const store = makeStore();
      store.getState().selectContextFolder("a.example.com", {
        id: "r1",
        name: "Room 1",
      });
      await store.getState().fetchContextFolders();
      expect(store.getState().selectedContextFolders).toHaveLength(1);
    });
  });

  describe("room skills", () => {
    const pick = (store: ReturnType<typeof createCloudsStore>) =>
      store
        .getState()
        .selectContextFolder("a.example.com", { id: "r1", name: "Room 1" });

    beforeEach(() => {
      mockLoggerError.mockClear();
    });

    it("start empty with nothing disabled", () => {
      const store = makeStore();
      expect(store.getState().roomSkills).toEqual([]);
      expect(store.getState().disabledSkillIds).toEqual([]);
    });

    it("fetch is a no-op without a connected room", async () => {
      const getRoomSkills = vi
        .fn()
        .mockResolvedValue([{ id: "s", name: "S", description: "" }]);
      const store = makeStore(null, { getRoomSkills });
      await store.getState().fetchRoomSkills();
      expect(getRoomSkills).not.toHaveBeenCalled();
      expect(store.getState().roomSkills).toEqual([]);
    });

    it("stays empty when the engine answers [] for skills", async () => {
      const store = makeStore();
      pick(store);
      await store.getState().fetchRoomSkills();
      expect(store.getState().roomSkills).toEqual([]);
    });

    it("reads the connected room's skills through the api with cloud and room id", async () => {
      const skills = [
        { id: "s1", name: "Skill 1", description: "" },
        { id: "s2", name: "Skill 2", description: "" },
      ];
      const getRoomSkills = vi.fn().mockResolvedValue(skills);
      const store = makeStore(null, { getRoomSkills });
      pick(store);
      await store.getState().fetchRoomSkills();
      expect(getRoomSkills).toHaveBeenCalledWith("a.example.com", "r1");
      expect(store.getState().roomSkills).toEqual([
        skill("s1", "Skill 1"),
        skill("s2", "Skill 2"),
      ]);
    });

    it("ignores a late answer for a room that is no longer connected", async () => {
      let resolveFirst!: (v: unknown) => void;
      const getRoomSkills = vi
        .fn()
        .mockImplementationOnce(
          () => new Promise((resolve) => (resolveFirst = resolve))
        );
      const store = makeStore(null, { getRoomSkills });
      // Picking reads by itself: the read hangs, the room is disconnected
      // meanwhile, and its late answer must not come back as skills.
      pick(store);
      store.getState().deselectContextFolder("a.example.com", "r1");
      resolveFirst([{ id: "s1", name: "First room skill", description: "" }]);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(getRoomSkills).toHaveBeenCalledTimes(1);
      expect(store.getState().roomSkills).toEqual([]);
    });

    it("drops a read that lands after a later one over more rooms", async () => {
      let resolveFirst!: (v: unknown) => void;
      const getRoomSkills = vi
        .fn()
        .mockImplementationOnce(
          () => new Promise((resolve) => (resolveFirst = resolve))
        )
        .mockImplementation((_cloud: string, roomId: string) =>
          Promise.resolve([{ id: `s-${roomId}`, name: roomId, description: "" }])
        );
      const store = makeStore(null, { getRoomSkills });
      // The read of r1 hangs; r2 is added, and its read (over r1 and r2)
      // answers at once. The user switches a skill off meanwhile.
      pick(store);
      store
        .getState()
        .selectContextFolder("a.example.com", { id: "r2", name: "Room 2" });
      await vi.waitFor(() =>
        expect(store.getState().roomSkills.map((item) => item.id)).toEqual([
          "s-r1",
          "s-r2",
        ])
      );
      store.getState().setSkillEnabled("s-r2", false);
      resolveFirst([{ id: "s-r1", name: "r1", description: "" }]);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(store.getState().roomSkills.map((item) => item.id)).toEqual([
        "s-r1",
        "s-r2",
      ]);
      expect(store.getState().disabledSkillIds).toEqual(["s-r2"]);
    });

    it("merges the skills of every connected room, tagged with their room", async () => {
      const getRoomSkills = vi
        .fn()
        .mockImplementation((_cloud: string, roomId: string) =>
          Promise.resolve([{ id: `s-${roomId}`, name: roomId, description: "" }])
        );
      const store = makeStore(null, { getRoomSkills });
      pick(store);
      store
        .getState()
        .selectContextFolder("a.example.com", { id: "r2", name: "Room 2" });
      await vi.waitFor(() =>
        expect(store.getState().roomSkills).toEqual([
          skill("s-r1", "r1"),
          skill("s-r2", "r2", "r2"),
        ])
      );
    });

    it("drops a switch whose skill the host no longer lists", async () => {
      const store = makeStore(null, {
        getRoomSkills: vi
          .fn()
          .mockResolvedValue([{ id: "s1", name: "S1", description: "" }]),
      });
      pick(store);
      store.setState({ disabledSkillIds: ["s1", "gone"] });
      await store.getState().fetchRoomSkills();
      expect(store.getState().disabledSkillIds).toEqual(["s1"]);
    });

    it("resets to empty and logs a failing read", async () => {
      const store = makeStore(null, {
        getRoomSkills: vi.fn().mockRejectedValue(new Error("boom")),
      });
      pick(store);
      store.setState({
        roomSkills: [skill("old", "Old")],
      });
      await expect(store.getState().fetchRoomSkills()).resolves.toBeUndefined();
      expect(store.getState().roomSkills).toEqual([]);
      expect(mockLoggerError).toHaveBeenCalledWith(
        "[clouds-store] getRoomSkills failed",
        expect.any(Error)
      );
    });

    it("setSkillEnabled(false) disables, (true) re-enables, without duplicates", () => {
      const store = makeStore();
      store.getState().setSkillEnabled("s1", false);
      store.getState().setSkillEnabled("s1", false);
      store.getState().setSkillEnabled("s2", false);
      expect(store.getState().disabledSkillIds).toEqual(["s1", "s2"]);
      store.getState().setSkillEnabled("s1", true);
      expect(store.getState().disabledSkillIds).toEqual(["s2"]);
      store.getState().setSkillEnabled("never-disabled", true);
      expect(store.getState().disabledSkillIds).toEqual(["s2"]);
    });

    it("connecting another room keeps the first room's skills and switches", () => {
      const store = makeStore();
      pick(store);
      store.setState({
        roomSkills: [skill("s1", "S")],
      });
      store.getState().setSkillEnabled("s1", false);
      store
        .getState()
        .selectContextFolder("a.example.com", { id: "r2", name: "Room 2" });
      expect(store.getState().roomSkills).toEqual([skill("s1", "S")]);
      expect(store.getState().disabledSkillIds).toEqual(["s1"]);
    });

    it("re-picking the connected room keeps its skills and switches", () => {
      const store = makeStore();
      pick(store);
      const before = store.getState().selectedContextFolders;
      store.setState({
        roomSkills: [skill("s1", "S")],
      });
      store.getState().setSkillEnabled("s1", false);
      pick(store);
      expect(store.getState().roomSkills).toEqual([skill("s1", "S")]);
      expect(store.getState().disabledSkillIds).toEqual(["s1"]);
      // Same array, so subscribers keyed on it do not re-run.
      expect(store.getState().selectedContextFolders).toBe(before);
    });

    it("clearContextFolder resets skills and switches too", () => {
      const store = makeStore();
      pick(store);
      store.setState({
        roomSkills: [skill("s1", "S")],
      });
      store.getState().setSkillEnabled("s1", false);
      store.getState().clearContextFolder();
      expect(store.getState().roomSkills).toEqual([]);
      expect(store.getState().disabledSkillIds).toEqual([]);
    });
  });
});

describe("createCloudsStore - knowledge base", () => {
  const legal = { id: "77", name: "Legal" };

  it("starts with no knowledge bases and none connected", () => {
    const store = makeStore();
    expect(store.getState().knowledgeFolders).toEqual([]);
    expect(store.getState().selectedKnowledgeFolders).toEqual([]);
  });

  it("reads the knowledge bases through the api bridge, dropping empty clouds", async () => {
    const getKnowledgeFolders = vi.fn().mockResolvedValue([
      { cloud: "docspace", rooms: [legal] },
      { cloud: "empty", rooms: [] },
    ]);
    const store = makeStore(null, { getKnowledgeFolders } as never);
    await store.getState().fetchKnowledgeFolders();
    expect(getKnowledgeFolders).toHaveBeenCalledTimes(1);
    expect(store.getState().knowledgeFolders).toEqual([
      { cloud: "docspace", rooms: [legal] },
    ]);
  });

  it("keeps the menu alive when the read fails", async () => {
    const getKnowledgeFolders = vi.fn().mockRejectedValue(new Error("boom"));
    const store = makeStore(null, { getKnowledgeFolders } as never);
    await store.getState().fetchKnowledgeFolders();
    expect(store.getState().knowledgeFolders).toEqual([]);
    expect(mockLoggerError).toHaveBeenCalled();
  });

  it("connects and disconnects knowledge bases without touching the context rooms", () => {
    const store = makeStore();
    store.getState().selectContextFolder("docspace", { id: "12", name: "Sales" });
    store.getState().selectKnowledgeFolder("docspace", legal);
    expect(store.getState().selectedKnowledgeFolders).toEqual([
      { cloud: "docspace", room: legal },
    ]);
    expect(store.getState().selectedContextFolders[0]?.room.id).toBe("12");

    store.getState().selectKnowledgeFolder("docspace", {
      ...legal,
      name: "Legal EMEA",
    });
    expect(store.getState().selectedKnowledgeFolders[0]?.room.name).toBe(
      "Legal EMEA"
    );

    const hr = { id: "78", name: "HR" };
    store.getState().selectKnowledgeFolder("docspace", hr);
    expect(store.getState().selectedKnowledgeFolders.map((i) => i.room.id)).toEqual(
      ["77", "78"]
    );
    store.getState().deselectKnowledgeFolder("docspace", "77");
    expect(store.getState().selectedKnowledgeFolders).toEqual([
      { cloud: "docspace", room: hr },
    ]);

    store.getState().selectKnowledgeFolders("docspace", [legal, hr]);
    expect(store.getState().selectedKnowledgeFolders.map((i) => i.room.id)).toEqual(
      ["77", "78"]
    );

    store.getState().clearKnowledgeFolder();
    expect(store.getState().selectedKnowledgeFolders).toEqual([]);
    expect(store.getState().selectedContextFolders[0]?.room.id).toBe("12");
  });
});

describe("createCloudsStore - several context folders", () => {
  const docs = { id: "1", name: "Docs" };
  const reports = { id: "2", name: "Reports", path: "Sales/Reports" };

  it("adds folders in the order picked, and keeps the first as the single folder", () => {
    const store = makeStore();
    store.getState().addFolderContext("docspace", docs);
    store.getState().addFolderContext("docspace", reports);
    expect(store.getState().selectedFolderContexts.map((f) => f.room.id)).toEqual(["1", "2"]);
    expect(store.getState().selectedFolderContext?.room.id).toBe("1");
  });

  it("takes over a new name for a folder picked again, in place", () => {
    const store = makeStore();
    store.getState().addFolderContext("docspace", docs);
    store.getState().addFolderContext("docspace", reports);
    const before = store.getState().selectedFolderContexts;
    store.getState().addFolderContext("docspace", docs);
    expect(store.getState().selectedFolderContexts).toBe(before);

    store.getState().addFolderContext("docspace", { id: "1", name: "Docs 2026" });
    expect(store.getState().selectedFolderContexts.map((f) => f.room.name)).toEqual([
      "Docs 2026",
      "Reports",
    ]);
  });

  it("stops at the limit", () => {
    const store = makeStore();
    for (let i = 0; i < FOLDER_CONTEXTS_LIMIT + 5; i++) {
      store.getState().addFolderContext("docspace", { id: String(i), name: `F${i}` });
    }
    expect(store.getState().selectedFolderContexts).toHaveLength(FOLDER_CONTEXTS_LIMIT);

    store.getState().selectFolderContexts(
      "docspace",
      Array.from({ length: 30 }, (_, i) => ({ id: `n${i}`, name: `N${i}` }))
    );
    expect(store.getState().selectedFolderContexts).toHaveLength(FOLDER_CONTEXTS_LIMIT);
  });

  it("replaces the set, once per folder, and removes one or all", () => {
    const store = makeStore();
    store.getState().selectFolderContexts("docspace", [docs, reports, docs]);
    expect(store.getState().selectedFolderContexts.map((f) => f.room.id)).toEqual(["1", "2"]);

    store.getState().deselectFolderContext("docspace", "1");
    expect(store.getState().selectedFolderContexts.map((f) => f.room.id)).toEqual(["2"]);
    expect(store.getState().selectedFolderContext?.room.id).toBe("2");

    store.getState().clearFolderContext();
    expect(store.getState().selectedFolderContexts).toEqual([]);
    expect(store.getState().selectedFolderContext).toBeNull();
  });

  it("keeps the kind a host gives a room, and takes it over for one picked again", () => {
    const store = makeStore();
    store.getState().addFolderContext("docspace", { id: "5", name: "Marketing" });
    store.getState().addFolderContext("docspace", { id: "6", name: "Q3", kind: "folder" });
    expect(store.getState().selectedFolderContexts[0].room.kind).toBeUndefined();

    store.getState().addFolderContext("docspace", { id: "5", name: "Marketing", kind: "room" });
    expect(store.getState().selectedFolderContexts.map((f) => f.room.kind)).toEqual([
      "room",
      "folder",
    ]);

    const before = store.getState().selectedFolderContexts;
    store.getState().selectFolderContexts("docspace", [
      { id: "5", name: "Marketing", kind: "room" },
      { id: "6", name: "Q3", kind: "folder" },
    ]);
    expect(store.getState().selectedFolderContexts).toBe(before);
  });

  it("keeps a stored path and kind when the folder is picked again without them", () => {
    const store = makeStore();
    store.getState().addFolderContext("docspace", { ...reports, kind: "folder" });
    const before = store.getState().selectedFolderContexts;

    store.getState().addFolderContext("docspace", { id: "2", name: "Reports" });
    expect(store.getState().selectedFolderContexts).toBe(before);

    store.getState().selectFolderContexts("docspace", [{ id: "2", name: "Reports" }]);
    expect(store.getState().selectedFolderContexts).toBe(before);

    store.getState().selectFolderContext("docspace", { id: "2", name: "Reports" });
    expect(store.getState().selectedFolderContexts).toBe(before);

    // A new name is still taken over, the known path with it.
    store.getState().addFolderContext("docspace", { id: "2", name: "Reports 2026" });
    expect(store.getState().selectedFolderContexts[0].room).toEqual({
      id: "2",
      name: "Reports 2026",
      path: "Sales/Reports",
      kind: "folder",
    });
  });

  it("makes a folder the only one for a host that picks a single folder", () => {
    const store = makeStore();
    store.getState().selectFolderContexts("docspace", [docs, reports]);
    store.getState().selectFolderContext("docspace", reports);
    expect(store.getState().selectedFolderContexts.map((f) => f.room.id)).toEqual(["2"]);
  });
});

describe("createCloudsStore - folder context", () => {
  it("starts with no folder connected", () => {
    const store = makeStore();
    expect(store.getState().selectedFolderContext).toBeNull();
  });

  it("connects and disconnects a folder without touching the rooms", () => {
    const store = makeStore();
    store.getState().selectContextFolder("docspace", { id: "12", name: "Sales" });
    store.getState().selectFolderContext("docspace", { id: "77", name: "Q3" });
    expect(store.getState().selectedFolderContext).toEqual({
      cloud: "docspace",
      room: { id: "77", name: "Q3" },
    });
    expect(store.getState().selectedContextFolders[0]?.room.id).toBe("12");

    store.getState().selectFolderContext("docspace", { id: "77", name: "Q3 (final)" });
    expect(store.getState().selectedFolderContext?.room.name).toBe("Q3 (final)");

    store.getState().clearFolderContext();
    expect(store.getState().selectedFolderContext).toBeNull();
    expect(store.getState().selectedContextFolders[0]?.room.id).toBe("12");
  });

  it("applies a path-only change to the same folder, and ignores an identical pick", () => {
    const store = makeStore();
    store.getState().selectFolderContext("docspace", { id: "77", name: "Q3" });
    store
      .getState()
      .selectFolderContext("docspace", {
        id: "77",
        name: "Q3",
        path: "Sales/Q3",
      });
    expect(store.getState().selectedFolderContext?.room.path).toBe("Sales/Q3");

    const before = store.getState().selectedFolderContext;
    store
      .getState()
      .selectFolderContext("docspace", {
        id: "77",
        name: "Q3",
        path: "Sales/Q3",
      });
    expect(store.getState().selectedFolderContext).toBe(before);
  });
});

describe("createCloudsStore - restoring a conversation's sources", () => {
  const legal = { id: "10", name: "Legal" };
  const sales = { id: "11", name: "Sales" };

  it("replaces the lists it is given, leaves the others, and reads the skills again", async () => {
    const getRoomSkills = vi.fn().mockResolvedValue([{ id: "s1", name: "summary", description: "" }]);
    const store = makeStore(null, { getRoomSkills });
    store.getState().selectKnowledgeFolder("docspace", { id: "20", name: "Policies" });
    store.getState().restoreSources({
      skillSets: [{ cloud: "docspace", room: legal }],
      dataSources: [{ cloud: "docspace", room: { id: "30", name: "11", kind: "room" } }],
    });
    expect(store.getState().selectedContextFolders.map((f) => f.room.id)).toEqual(["10"]);
    expect(store.getState().selectedKnowledgeFolders.map((f) => f.room.id)).toEqual(["20"]);
    expect(store.getState().selectedFolderContext?.room.kind).toBe("room");
    await vi.waitFor(() => expect(store.getState().roomSkills.map((s) => s.id)).toEqual(["s1"]));
    expect(getRoomSkills).toHaveBeenCalledWith("docspace", "10");
  });

  it("keeps the lists as they are when nothing changes, and cuts the data sources at the limit", () => {
    const store = makeStore();
    store.getState().selectContextFolders("docspace", [legal, sales]);
    const before = store.getState().selectedContextFolders;
    store.getState().restoreSources({
      skillSets: [
        { cloud: "docspace", room: legal },
        { cloud: "docspace", room: sales },
      ],
    });
    expect(store.getState().selectedContextFolders).toBe(before);

    store.getState().restoreSources({
      dataSources: Array.from({ length: FOLDER_CONTEXTS_LIMIT + 2 }, (_, i) => ({
        cloud: "docspace",
        room: { id: String(i), name: `F${i}` },
      })),
    });
    expect(store.getState().selectedFolderContexts).toHaveLength(FOLDER_CONTEXTS_LIMIT);
  });

  it("takes the lists the host owns, and ignores a repeat of the same ones", () => {
    const store = makeStore();
    expect(store.getState().hostOwnedSources).toEqual([]);
    store.getState().setHostOwnedSources(["skillSets", "knowledgeBases"]);
    const before = store.getState().hostOwnedSources;
    store.getState().setHostOwnedSources(["knowledgeBases", "skillSets"]);
    expect(store.getState().hostOwnedSources).toBe(before);
    store.getState().setHostOwnedSources([]);
    expect(store.getState().hostOwnedSources).toEqual([]);
  });
});
