import { create, type StoreApi, type UseBoundStore } from "zustand";
import type { AppContext } from "../../app-context";
import type {
  ConnectedRoomSkill,
  ContextFolder,
  ContextRoom,
} from "../../core/storage";
import type { ServerAPI } from "../providers/ApiProvider";
import logger from "../../shared/logger";
import type {
  ProviderType,
  TCloudProvider,
  TOnlyOfficeConfig,
  WebSearchProviderId,
} from "../../types";

/** The most folders and rooms a chat can have connected as its context. */
export const FOLDER_CONTEXTS_LIMIT = 20;

const sameFolder = (
  item: SelectedContextFolder | undefined,
  cloud: string,
  folder: ContextRoom
) =>
  !!item &&
  item.cloud === cloud &&
  item.room.id === folder.id &&
  item.room.name === folder.name &&
  item.room.path === folder.path &&
  item.room.kind === folder.kind;

// A folder picked again where the host did not resolve its path or kind
// keeps what an earlier, fuller pick stored rather than dropping it.
const withKnownFields = (
  stored: ContextRoom | undefined,
  folder: ContextRoom
): ContextRoom =>
  stored
    ? {
        ...folder,
        ...(folder.path === undefined && stored.path !== undefined
          ? { path: stored.path }
          : {}),
        ...(folder.kind === undefined && stored.kind !== undefined
          ? { kind: stored.kind }
          : {}),
      }
    : folder;

// The same entries in the same order: a restore that changes nothing keeps
// the lists the components hold.
const sameList = (a: SelectedContextFolder[], b: SelectedContextFolder[]) =>
  a.length === b.length &&
  a.every((item, i) => sameFolder(item, b[i].cloud, b[i].room));

// The list and the single folder an older host reads move together.
const folderContextsState = (list: SelectedContextFolder[]) => ({
  selectedFolderContexts: list,
  selectedFolderContext: list[0] ?? null,
});

export interface CloudsStoreState {
  cloudProviders: TCloudProvider[];
  externalOnlyofficeConfig?: TOnlyOfficeConfig;
  hiddenProviders?: ProviderType[];
  hiddenWebSearchProviders?: WebSearchProviderId[];
  fetchClouds: () => Promise<void>;
  /**
   * Rooms the user may add as context, grouped by cloud account — what
   * `StorageAdapter.getContextFolders` last returned (via `ContextEngine`).
   * Empty until fetched, when the host has no such method, or when the read
   * failed.
   */
  contextFolders: ContextFolder[];
  fetchContextFolders: () => Promise<void>;
  /**
   * The context room the user picked in the composer settings menu, with
   * the cloud it came from — `null` until one is chosen. Session state
   * only: it is not persisted and resets with the widget.
   */
  /** The rooms connected as context (skills), in the order they were picked. */
  selectedContextFolders: SelectedContextFolder[];
  /** Connect one more room; re-picking a connected one only takes over a new name. */
  selectContextFolder: (cloud: string, room: ContextRoom) => void;
  /** Replace the whole set of connected rooms. */
  selectContextFolders: (cloud: string, rooms: ContextRoom[]) => void;
  /** Disconnect one room; its skills and switches go with it. */
  deselectContextFolder: (cloud: string, roomId: string) => void;
  /** Disconnect every room. */
  clearContextFolder: () => void;
  knowledgeFolders: ContextFolder[];
  fetchKnowledgeFolders: () => Promise<void>;
  /** The rooms connected as knowledge bases, in the order they were picked. */
  selectedKnowledgeFolders: SelectedContextFolder[];
  selectKnowledgeFolder: (cloud: string, room: ContextRoom) => void;
  selectKnowledgeFolders: (cloud: string, rooms: ContextRoom[]) => void;
  deselectKnowledgeFolder: (cloud: string, roomId: string) => void;
  clearKnowledgeFolder: () => void;
  /**
   * The folders and rooms connected as the chat's context, in the order
   * they were picked - any folder of the cloud, up to
   * {@link FOLDER_CONTEXTS_LIMIT}. Every round carries them as
   * `actionArgs.folderContexts`; the host tells the model which they are.
   */
  selectedFolderContexts: SelectedContextFolder[];
  /** The first of {@link selectedFolderContexts}, or `null`: the one folder an older host reads. */
  selectedFolderContext: SelectedContextFolder | null;
  /**
   * Connect one more folder or room; re-picking a connected one only takes
   * over a new name, path or kind. Ignored at the limit. A host that tells
   * rooms from folders passes `kind`, which the composer draws.
   */
  addFolderContext: (cloud: string, folder: ContextRoom) => void;
  /** Replace the whole set of context folders (cut at the limit). */
  selectFolderContexts: (cloud: string, folders: ContextRoom[]) => void;
  /** Disconnect one context folder. */
  deselectFolderContext: (cloud: string, folderId: string) => void;
  /** Make this folder the only context folder; re-picking it only takes over a new name or path. */
  selectFolderContext: (cloud: string, folder: ContextRoom) => void;
  /** Disconnect every context folder. */
  clearFolderContext: () => void;
  /**
   * Skills of the connected room, as `StorageAdapter.getRoomSkills` last
   * returned them (via `ContextEngine`). Read once when the room is picked
   * and sent along with every round — the engine does not read them again.
   * Empty while no room is connected, until fetched, when the host has no
   * such method, or when the read failed.
   */
  /** The skills of every connected room, each tagged with its room. */
  roomSkills: ConnectedRoomSkill[];
  fetchRoomSkills: () => Promise<void>;
  /**
   * Skills the user switched off for this session. Everything not listed
   * is on — a fresh room starts with every skill enabled.
   */
  disabledSkillIds: string[];
  setSkillEnabled: (skillId: string, enabled: boolean) => void;
  /**
   * Puts back the sources a conversation was left with: each list given
   * replaces the connected one, a list left out stays as it is. The data
   * sources are cut at {@link FOLDER_CONTEXTS_LIMIT}; the skills of
   * restored skill sets are read again. Used by the per-conversation
   * memory (`CreateStoresConfig.threadSources`); a host may call it too.
   */
  restoreSources: (sources: Partial<ThreadSources>) => void;
  /**
   * The lists the host sets itself for every conversation - DocSpace sets
   * an agent's skill sets and knowledge bases. A conversation opened again
   * does not bring back its own copy of them; the other lists come back as
   * the conversation left them. Empty by default; set through
   * `WidgetConfig.hostOwnedSources`, or by a host with
   * {@link setHostOwnedSources}.
   */
  hostOwnedSources: ThreadSourceList[];
  setHostOwnedSources: (lists: ThreadSourceList[]) => void;
}

export interface SelectedContextFolder {
  cloud: string;
  room: ContextRoom;
}

/** The three lists of sources a conversation is connected to. */
export type ThreadSourceList = "skillSets" | "knowledgeBases" | "dataSources";

/**
 * The sources of one conversation, list by list: the skill sets
 * (`selectedContextFolders`), the knowledge bases
 * (`selectedKnowledgeFolders`) and the data sources
 * (`selectedFolderContexts`).
 */
export type ThreadSources = Record<ThreadSourceList, SelectedContextFolder[]>;

export interface CreateCloudsStoreConfig {
  ctx: AppContext;
  /**
   * Context reads go through the API bridge, not the storage adapter on
   * `ctx`: in server mode the browser holds a stub adapter and the real one
   * answers over HTTP. `platform.clouds` stays a direct read — it is always
   * client-side.
   */
  api: Pick<ServerAPI, "context">;
}

export function createCloudsStore({
  ctx,
  api,
}: CreateCloudsStoreConfig): UseBoundStore<StoreApi<CloudsStoreState>> {
  // Serial number of the latest skills read: an earlier read that lands
  // after a later one is dropped, so a read over fewer rooms never
  // overwrites the complete one.
  let skillsReadSeq = 0;

  return create<CloudsStoreState>()((set, get) => ({
    cloudProviders: [],
    externalOnlyofficeConfig: ctx.onlyofficeConfig,
    hiddenProviders: ctx.hiddenProviders,
    hiddenWebSearchProviders: ctx.hiddenWebSearchProviders,
    fetchClouds: async () => {
      if (!ctx.platform.clouds) {
        set({ cloudProviders: [] });
        return;
      }

      const clouds = await ctx.platform.clouds.getClouds();
      const cloudKeys = ctx.platform.clouds.getCloudKeys();

      const cloudProviders = clouds.reduce<TCloudProvider[]>((acc, cloud) => {
        const key = cloudKeys.find((k) => k.url === cloud.portal);
        const apiKey = key?.keys[0]?.value;

        if (apiKey) {
          acc.push({
            url: cloud.portal,
            label: new URL(cloud.portal).hostname,
            apiKey,
          });
        }

        return acc;
      }, []);

      set({ cloudProviders });
    },
    contextFolders: [],
    fetchContextFolders: async () => {
      try {
        // The engine answers [] for a host without the method.
        const folders = await api.context.getContextFolders();
        // A cloud with no rooms has nothing to pick, so it never makes it
        // into the menu — callers may treat "empty list" as "hide the row".
        set({
          contextFolders: folders.filter((f) => f.rooms.length > 0),
        });
      } catch (error) {
        // A host-side failure must not take the settings menu down with it:
        // the row just stays hidden until the next fetch succeeds.
        logger.error("[clouds-store] getContextFolders failed", error);
        set({ contextFolders: [] });
      }
    },
    selectedContextFolders: [],
    selectContextFolder: (cloud, room) => {
      const current = get().selectedContextFolders;
      const index = current.findIndex(
        (item) => item.cloud === cloud && item.room.id === room.id
      );
      if (index >= 0) {
        if (current[index].room.name !== room.name) {
          const next = current.slice();
          next[index] = { cloud, room };
          set({ selectedContextFolders: next });
        }
        return;
      }
      set({ selectedContextFolders: [...current, { cloud, room }] });
      void get().fetchRoomSkills();
    },
    selectContextFolders: (cloud, rooms) => {
      const current = get().selectedContextFolders;
      const next = rooms.map((room) => ({ cloud, room }));
      const same =
        current.length === next.length &&
        current.every(
          (item, i) =>
            item.cloud === next[i].cloud &&
            item.room.id === next[i].room.id &&
            item.room.name === next[i].room.name
        );
      if (same) return;
      if (next.length === 0) {
        get().clearContextFolder();
        return;
      }
      const kept = new Set(next.map((item) => `${item.cloud}:${item.room.id}`));
      set({
        selectedContextFolders: next,
        roomSkills: get().roomSkills.filter((skill) =>
          kept.has(`${skill.cloud}:${skill.roomId}`)
        ),
      });
      void get().fetchRoomSkills();
    },
    deselectContextFolder: (cloud, roomId) => {
      const current = get().selectedContextFolders;
      const next = current.filter(
        (item) => !(item.cloud === cloud && item.room.id === roomId)
      );
      if (next.length === current.length) return;
      if (next.length === 0) {
        get().clearContextFolder();
        return;
      }
      const roomSkills = get().roomSkills.filter(
        (skill) => !(skill.cloud === cloud && skill.roomId === roomId)
      );
      const ids = new Set(roomSkills.map((skill) => skill.id));
      set({
        selectedContextFolders: next,
        roomSkills,
        disabledSkillIds: get().disabledSkillIds.filter((id) => ids.has(id)),
      });
    },
    clearContextFolder: () => {
      set({
        selectedContextFolders: [],
        roomSkills: [],
        disabledSkillIds: [],
      });
    },
    knowledgeFolders: [],
    fetchKnowledgeFolders: async () => {
      try {
        const folders = await api.context.getKnowledgeFolders();
        set({
          knowledgeFolders: folders.filter((f) => f.rooms.length > 0),
        });
      } catch (error) {
        logger.error("[clouds-store] getKnowledgeFolders failed", error);
        set({ knowledgeFolders: [] });
      }
    },
    selectedKnowledgeFolders: [],
    selectKnowledgeFolder: (cloud, room) => {
      const current = get().selectedKnowledgeFolders;
      const index = current.findIndex(
        (item) => item.cloud === cloud && item.room.id === room.id
      );
      if (index >= 0) {
        if (current[index].room.name !== room.name) {
          const next = current.slice();
          next[index] = { cloud, room };
          set({ selectedKnowledgeFolders: next });
        }
        return;
      }
      set({ selectedKnowledgeFolders: [...current, { cloud, room }] });
    },
    selectKnowledgeFolders: (cloud, rooms) => {
      set({ selectedKnowledgeFolders: rooms.map((room) => ({ cloud, room })) });
    },
    deselectKnowledgeFolder: (cloud, roomId) => {
      set({
        selectedKnowledgeFolders: get().selectedKnowledgeFolders.filter(
          (item) => !(item.cloud === cloud && item.room.id === roomId)
        ),
      });
    },
    clearKnowledgeFolder: () => {
      set({ selectedKnowledgeFolders: [] });
    },
    selectedFolderContexts: [],
    selectedFolderContext: null,
    addFolderContext: (cloud, folder) => {
      const current = get().selectedFolderContexts;
      const index = current.findIndex(
        (item) => item.cloud === cloud && item.room.id === folder.id
      );
      if (index === -1) {
        if (current.length >= FOLDER_CONTEXTS_LIMIT) return;
        set(folderContextsState([...current, { cloud, room: folder }]));
        return;
      }
      // The same folder picked again keeps its place and its reference
      // unless its name, path or kind changed (renamed, moved, or a fuller
      // read than the first pick).
      const room = withKnownFields(current[index].room, folder);
      if (sameFolder(current[index], cloud, room)) return;
      const next = current.slice();
      next[index] = { cloud, room };
      set(folderContextsState(next));
    },
    selectFolderContexts: (cloud, folders) => {
      const seen = new Set<string>();
      const next: SelectedContextFolder[] = [];
      const current = get().selectedFolderContexts;
      for (const folder of folders) {
        if (seen.has(folder.id) || next.length >= FOLDER_CONTEXTS_LIMIT)
          continue;
        seen.add(folder.id);
        const stored = current.find(
          (item) => item.cloud === cloud && item.room.id === folder.id
        );
        const room = withKnownFields(stored?.room, folder);
        next.push(
          stored && sameFolder(stored, cloud, room) ? stored : { cloud, room }
        );
      }
      if (
        next.length === current.length &&
        next.every((item, i) => item === current[i])
      )
        return;
      set(folderContextsState(next));
    },
    deselectFolderContext: (cloud, folderId) => {
      const current = get().selectedFolderContexts;
      const next = current.filter(
        (item) => !(item.cloud === cloud && item.room.id === folderId)
      );
      if (next.length !== current.length) set(folderContextsState(next));
    },
    selectFolderContext: (cloud, folder) => {
      const current = get().selectedFolderContexts;
      const stored = current.find(
        (item) => item.cloud === cloud && item.room.id === folder.id
      );
      const room = withKnownFields(stored?.room, folder);
      if (current.length === 1 && sameFolder(current[0], cloud, room)) return;
      set(folderContextsState([{ cloud, room }]));
    },
    clearFolderContext: () => {
      if (get().selectedFolderContexts.length > 0) set(folderContextsState([]));
    },
    roomSkills: [],
    // Reads every connected room, then keeps only the answers whose room is
    // still connected: a room disconnected mid-read contributes nothing. Only
    // the latest read applies: one started earlier may cover fewer rooms.
    fetchRoomSkills: async () => {
      const seq = ++skillsReadSeq;
      const selected = get().selectedContextFolders;
      if (selected.length === 0) {
        set({ roomSkills: [] });
        return;
      }
      const answers = await Promise.all(
        selected.map(async (item) => {
          try {
            const skills = await api.context.getRoomSkills(
              item.cloud,
              item.room.id
            );
            return skills.map((skill) => ({
              ...skill,
              cloud: item.cloud,
              roomId: item.room.id,
            }));
          } catch (error) {
            logger.error("[clouds-store] getRoomSkills failed", error);
            return [] as ConnectedRoomSkill[];
          }
        })
      );
      if (seq !== skillsReadSeq) return;
      const still = new Set(
        get().selectedContextFolders.map((item) => `${item.cloud}:${item.room.id}`)
      );
      const roomSkills = answers
        .flat()
        .filter((skill) => still.has(`${skill.cloud}:${skill.roomId}`));
      const ids = new Set(roomSkills.map((skill) => skill.id));
      set({
        roomSkills,
        disabledSkillIds: get().disabledSkillIds.filter((id) => ids.has(id)),
      });
    },
    disabledSkillIds: [],
    setSkillEnabled: (skillId, enabled) => {
      const { disabledSkillIds } = get();
      const without = disabledSkillIds.filter((id) => id !== skillId);
      set({ disabledSkillIds: enabled ? without : [...without, skillId] });
    },
    restoreSources: ({ skillSets, knowledgeBases, dataSources }) => {
      const state = get();
      const next: Partial<CloudsStoreState> = {};
      if (skillSets && !sameList(state.selectedContextFolders, skillSets)) {
        // The skills of a set that stays are kept until the read below
        // replaces them, so its rows do not blink.
        const kept = new Set(
          skillSets.map((item) => `${item.cloud}:${item.room.id}`)
        );
        const roomSkills = state.roomSkills.filter((skill) =>
          kept.has(`${skill.cloud}:${skill.roomId}`)
        );
        const ids = new Set(roomSkills.map((skill) => skill.id));
        next.selectedContextFolders = skillSets;
        next.roomSkills = roomSkills;
        next.disabledSkillIds = state.disabledSkillIds.filter((id) =>
          ids.has(id)
        );
      }
      if (
        knowledgeBases &&
        !sameList(state.selectedKnowledgeFolders, knowledgeBases)
      ) {
        next.selectedKnowledgeFolders = knowledgeBases;
      }
      if (dataSources) {
        const list = dataSources.slice(0, FOLDER_CONTEXTS_LIMIT);
        if (!sameList(state.selectedFolderContexts, list))
          Object.assign(next, folderContextsState(list));
      }
      if (Object.keys(next).length === 0) return;
      set(next);
      if (next.selectedContextFolders) void get().fetchRoomSkills();
    },
    hostOwnedSources: [],
    setHostOwnedSources: (lists) => {
      const current = get().hostOwnedSources;
      if (
        current.length === lists.length &&
        current.every((list) => lists.includes(list))
      )
        return;
      set({ hostOwnedSources: [...lists] });
    },
  }));
}
