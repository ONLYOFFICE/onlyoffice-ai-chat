import type { StoreApi, UseBoundStore } from "zustand";
import type { AppContext } from "../../app-context";
import type { StoreKeys } from "../../config";
import type { CallbacksManager } from "../providers/EventsProvider";
import type { MiddlewareRunner } from "../../core/middleware";
import type { ServerAPI } from "../providers/ApiProvider";
import {
  type AttachmentsStoreState,
  createAttachmentsStore,
} from "./create-attachments-store";
import {
  type CloudsStoreState,
  createCloudsStore,
} from "./create-clouds-store.ts";
import {
  createMessageStore,
  type MessageStoreState,
} from "./create-message-store";
import {
  createProfilesStore,
  type ProfilesStoreState,
} from "./create-profiles-store";
import {
  createPromptsStore,
  type PromptsStoreState,
} from "./create-prompts-store";
import {
  createRouterStore,
  type RouterStoreState,
} from "./create-router-store";
import {
  createServersStore,
  type ServersStoreState,
} from "./create-servers-store";
import { createThemeStore, type ThemeStoreState } from "./create-theme-store";
import {
  createThreadsStore,
  type ThreadsStoreState,
} from "./create-threads-store";
import { bindThreadSources, type ThreadSourcesConfig } from "./thread-sources";
import type { ModelsSortConfig } from "./models-sort";

export type { AttachmentsStoreState } from "./create-attachments-store";
export type {
  CloudsStoreState,
  CreateCloudsStoreConfig,
  SelectedContextFolder,
  ThreadSourceList,
  ThreadSources,
} from "./create-clouds-store";
export type { ThreadSourcesConfig } from "./thread-sources";
export type { ModelsSort, ModelsSortConfig } from "./models-sort";
export type { MessageStoreState } from "./create-message-store";
export type { ProfilesStoreState } from "./create-profiles-store";
export type { PromptsStoreState } from "./create-prompts-store";
export type {
  Page,
  RouterStoreState,
  SettingsTab,
} from "./create-router-store";
export type { ServersStoreState } from "./create-servers-store";
export type { ThemeStoreState } from "./create-theme-store";
export type { ThreadsStoreState } from "./create-threads-store";

import type { Profile } from "../../types";

/**
 * Bundle of all Zustand store hooks and shared selectors that make up the
 * runtime state of a single AI chat widget instance.
 *
 * Created once per widget via {@link createStores} and distributed through
 * React context so every component can access any slice of state.
 */
export interface Stores {
  useMessageStore: UseBoundStore<StoreApi<MessageStoreState>>;
  useProfilesStore: UseBoundStore<StoreApi<ProfilesStoreState>>;
  useThreadsStore: UseBoundStore<StoreApi<ThreadsStoreState>>;
  useServersStore: UseBoundStore<StoreApi<ServersStoreState>>;
  usePromptsStore: UseBoundStore<StoreApi<PromptsStoreState>>;
  useAttachmentsStore: UseBoundStore<StoreApi<AttachmentsStoreState>>;
  useThemeStore: UseBoundStore<StoreApi<ThemeStoreState>>;
  useRouter: UseBoundStore<StoreApi<RouterStoreState>>;
  useCloudsStore: UseBoundStore<StoreApi<CloudsStoreState>>;
  callbacksManager: CallbacksManager;
  middlewareRunner: MiddlewareRunner;
  api: ServerAPI;
  selectCurrentChatProfile: (s: ProfilesStoreState) => Profile | null;
  /** Scope token currently used by scoped API calls. */
  getEntityId: () => string | undefined;
  /**
   * Switch the scope token in place — subsequent scoped API calls
   * (assignments / preferences, tools / web search, attachment uploads)
   * use the new value without re-creating the bundle. The caller owns
   * re-scoping the UI state afterwards: reset the active thread, reload
   * the model assignment / extended thinking, reload servers, and clear
   * attachments (threads re-init themselves off `WidgetConfig.entityId`).
   */
  setEntityId: (entityId?: string) => void;
}

export interface CreateStoresConfig {
  keys: StoreKeys;
  ctx: AppContext;
  api: ServerAPI;
  /**
   * Opaque scope token (entity / "room") forwarded to every scoped API
   * call. When `undefined`, stores operate on the unscoped (passthrough)
   * namespace. This is the initial value — switch it later via
   * {@link Stores.setEntityId} without re-creating the bundle.
   */
  entityId?: string;
  /**
   * Global cursor-pagination switch (default false) — mirrors
   * `WidgetConfig.enablePagination`. Threads and messages are read in
   * pages of 100 via `count`/`cursor`; requires a storage adapter /
   * backend that honors those parameters.
   */
  enablePagination?: boolean;
  /**
   * Remember the sources connected to each conversation - its skill sets,
   * knowledge bases and data sources - and bring them back when it is
   * opened again, after a page reload too; the unsent new chat keeps its
   * own. The thread storage has no field for them, so they are kept in
   * `storage` (the host's `SettingsAdapter` will do), per conversation and
   * per `scope` (the user). Omitted: the sources live as long as the
   * bundle, as before. Lists the host sets itself are not brought back -
   * see `CloudsStoreState.hostOwnedSources`.
   */
  threadSources?: ThreadSourcesConfig;
  /**
   * Remember the order the user picks for the AI Models list in Settings
   * (date added, name or provider), after a page reload too. It is kept in
   * `storage` (the host's `SettingsAdapter` will do), per `scope` (the
   * user). Omitted: the list opens newest first in every new bundle.
   */
  modelsSort?: ModelsSortConfig;
}

/**
 * Factory that creates a complete, self-contained set of Zustand stores for
 * one AI chat widget instance.
 *
 * Each call produces an independent {@link Stores} bundle with its own
 * stores -- allowing multiple widget instances to coexist without shared
 * mutable state.
 */
export function createStores(config: CreateStoresConfig): Stores {
  const {
    keys,
    ctx,
    api,
    entityId,
    enablePagination,
    threadSources,
    modelsSort,
  } = config;

  // Mutable scope holder: scoped stores read it per call, so the host can
  // re-scope the live bundle via `setEntityId` instead of re-creating it.
  const entityRef = { current: entityId };
  const getEntityId = () => entityRef.current;
  const getPagination = () => enablePagination ?? false;

  const useMessageStore = createMessageStore({ ctx, api, getPagination });
  const useProfilesStore = createProfilesStore({
    keys,
    ctx,
    api,
    getEntityId,
    modelsSort,
  });
  const useAttachmentsStore = createAttachmentsStore({
    attachments: api.attachments,
    getEntityId,
    callbacksManager: ctx.callbacksManager,
  });
  // Bound once the sources memory exists, below.
  let forgetThreadSources: (threadId: string) => void = () => undefined;
  const useThreadsStore = createThreadsStore({
    api,
    platform: ctx.platform,
    useProfilesStore,
    useMessageStore,
    useAttachmentsStore,
    callbacksManager: ctx.callbacksManager,
    getPagination,
    onThreadDeleted: (threadId) => forgetThreadSources(threadId),
  });
  const useServersStore = createServersStore({
    ctx,
    api,
    callbacksManager: ctx.callbacksManager,
    getEntityId,
  });
  const usePromptsStore = createPromptsStore({
    api,
    callbacksManager: ctx.callbacksManager,
  });
  const useThemeStore = createThemeStore(ctx);
  const useRouter = createRouterStore({
    beforeHistory: () => useThreadsStore.getState().ensureThreads(getEntityId()),
  });
  const useCloudsStore = createCloudsStore({ ctx, api });
  if (threadSources) {
    const binding = bindThreadSources({
      config: threadSources,
      useThreadsStore,
      useCloudsStore,
    });
    forgetThreadSources = binding.forget;
  }

  const selectCurrentChatProfile = (s: ProfilesStoreState) =>
    s.sessionChatProfile ?? s.chatProfile ?? s.defaultProfile;

  return {
    useMessageStore,
    useProfilesStore,
    useThreadsStore,
    useServersStore,
    usePromptsStore,
    useAttachmentsStore,
    useThemeStore,
    useRouter,
    useCloudsStore,
    callbacksManager: ctx.callbacksManager,
    middlewareRunner: ctx.middlewareRunner,
    api,
    selectCurrentChatProfile,
    getEntityId,
    setEntityId: (next?: string) => {
      entityRef.current = next;
    },
  };
}
