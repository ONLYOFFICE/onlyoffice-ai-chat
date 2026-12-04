import { create, type StoreApi, type UseBoundStore } from "zustand";
import i18n from "i18next";
import type { AppContext } from "../../app-context";
import { ActionType } from "../../shared/action-type";
import logger from "../../shared/logger";
import {
  DEFAULT_REASONING_LEVEL,
  type ReasoningLevel,
} from "../../shared/reasoning-level";
import { CapabilitiesUI, inferCapabilities } from "../../capabilities";
import { withoutUnsupportedCapabilities } from "../../shared/infer-capabilities";
import type { StoreKeys } from "../../config";
import type { TErrorData } from "../../shared/error-data";
import type { ServerAPI } from "../providers/ApiProvider";
import type { AssignedProfiles } from "../providers/ApiProvider/assignments";
import { isRouteUnavailable } from "../providers/ApiProvider/fetcher";
import type { ModelAssignmentTask } from "../providers/EventsProvider";
import type { Profile } from "../../types";
import {
  readModelsSort,
  writeModelsSort,
  type ModelsSort,
  type ModelsSortConfig,
} from "./models-sort";
import {
  defaultReasoningDepth,
  resolveProfileReasoningSupport,
} from "./profile-reasoning-support";
import { reportStoreError } from "./report-error";

/**
 * Zustand state for AI provider profiles.
 *
 * A "profile" represents a configured AI provider + model pair (e.g.
 * "OpenAI / GPT-4o"). Profiles are assigned to task-specific action types
 * (chat, summarization, translation, etc.) via {@link ServerAPI.assignments}.
 */
export interface ProfilesStoreState {
  /**
   * The current chat model is known: `init` read the scope's assignments.
   * Says nothing about `profiles`, which fills on `ensureProfiles`.
   */
  initialized: boolean;
  /**
   * The profiles known so far: the assigned ones after `init`, the whole
   * catalogue once `ensureProfiles` ran (`profilesLoaded`).
   */
  profiles: Profile[];
  profilesLoaded: boolean;
  /** The portal has at least one profile, assigned or not. */
  hasProfiles: boolean;
  /** The portal has at least one profile that can chat. */
  hasChatProfiles: boolean;
  /** The persisted extended-thinking depth has been read. */
  reasoningLevelLoaded: boolean;
  defaultProfile: Profile | null;
  chatProfile: Profile | null;
  codeProfile: Profile | null;
  summarizationProfile: Profile | null;
  translationProfile: Profile | null;
  textAnalysisProfile: Profile | null;
  imageGenerationProfile: Profile | null;
  ocrProfile: Profile | null;
  visionProfile: Profile | null;
  formAnalysisProfile: Profile | null;
  generateMetaProfile: Profile | null;
  sessionChatProfile: Profile | null;
  /** Whether extended thinking is on — `reasoningLevel !== "off"`. */
  extendedThinking: boolean;
  /** Effective extended-thinking depth; `"off"` while the toggle is off. */
  reasoningLevel: ReasoningLevel;
  /**
   * Reads what a chat needs to start: the assigned profiles of the scope
   * (`get-all-assignments?expand=profile`). The full catalogue and the
   * reasoning depth wait for `ensureProfiles` / `ensureReasoningLevel`.
   */
  init: () => Promise<void>;
  /** Loads the whole profile catalogue once; the model picker opens on it. */
  ensureProfiles: () => Promise<void>;
  /** Reads the persisted extended-thinking depth once; a round sends it. */
  ensureReasoningLevel: () => Promise<void>;
  reloadProfiles: () => Promise<void>;
  reloadCurrentChat: () => Promise<void>;
  reloadModelAssignment: () => Promise<void>;
  addProfile: (
    data: Omit<Profile, "id">
  ) => Promise<boolean | TErrorData | undefined>;
  editProfile: (profile: Profile) => Promise<boolean | TErrorData | undefined>;
  deleteProfile: (id: string) => Promise<void>;
  /** A profile among the ones known so far (see `profiles`), else `null`. */
  getProfileById: (id: string) => Profile | null;
  /**
   * {@link getProfileById}, loading the catalogue first when the id is not
   * among the profiles known so far: the start knows only the assigned
   * ones, while a thread or a host may name any. `null` when the catalogue
   * has no such profile or could not be read.
   */
  loadProfileById: (id: string) => Promise<Profile | null>;
  getProfileByName: (name: string, ignoreCase?: boolean) => Profile | null;
  setDefaultProfile: (profile: Profile) => Promise<void>;
  setChatProfile: (profile: Profile | null) => Promise<void>;
  setCodeProfile: (profile: Profile | null) => Promise<void>;
  setSummarizationProfile: (profile: Profile | null) => Promise<void>;
  setTranslationProfile: (profile: Profile | null) => Promise<void>;
  setTextAnalysisProfile: (profile: Profile | null) => Promise<void>;
  setImageGenerationProfile: (profile: Profile | null) => Promise<void>;
  setOcrProfile: (profile: Profile | null) => Promise<void>;
  setVisionProfile: (profile: Profile | null) => Promise<void>;
  setFormAnalysisProfile: (profile: Profile | null) => Promise<void>;
  setGenerateMetaProfile: (profile: Profile | null) => Promise<void>;
  /**
   * Session-scoped chat profile pick (composer model picker, thread
   * open). `persistAssignment: true` — used by the composer's explicit
   * pick — additionally mirrors the pick into the persisted Chat
   * assignment, but only when the widget runs in the global scope (no
   * `entityId`); an entity-scoped widget keeps picks session-local.
   */
  setSessionChatProfile: (
    profile: Profile | null,
    opts?: { persistAssignment?: boolean }
  ) => void;
  /**
   * Flip extended thinking. Off → on restores the depth that was active
   * last (this session, then whatever the host persisted), never a fixed
   * one.
   */
  toggleExtendedThinking: () => Promise<void>;
  /** Set the extended-thinking depth; `"off"` turns the toggle off. */
  setReasoningLevel: (level: ReasoningLevel) => Promise<void>;
  reloadExtendedThinking: () => Promise<void>;

  /**
   * The order of the AI Models list in Settings. Read from
   * `CreateStoresConfig.modelsSort` when the bundle is built, else
   * `DEFAULT_MODELS_SORT` (newest first). Orders that list only: `profiles` keeps the
   * order the storage returned.
   */
  modelsSort: ModelsSort;
  /** Pick the AI Models list's order and keep it in `modelsSort`'s storage. */
  setModelsSort: (sort: ModelsSort) => void;
}

const FIELD_TO_ACTION = {
  chatProfile: ActionType.Chat,
  codeProfile: ActionType.Code,
  summarizationProfile: ActionType.Summarization,
  translationProfile: ActionType.Translation,
  textAnalysisProfile: ActionType.TextAnalyze,
  imageGenerationProfile: ActionType.ImageGeneration,
  ocrProfile: ActionType.OCR,
  visionProfile: ActionType.Vision,
  formAnalysisProfile: ActionType.FormAnalysis,
  generateMetaProfile: ActionType.GenerateMeta,
} as const satisfies Partial<Record<keyof ProfilesStoreState, ActionType>>;

const TASK_FIELDS = Object.keys(FIELD_TO_ACTION) as Array<
  keyof typeof FIELD_TO_ACTION
>;

export function createProfilesStore(deps: {
  keys: StoreKeys;
  ctx: AppContext;
  api: ServerAPI;
  getEntityId?: () => string | undefined;
  modelsSort?: ModelsSortConfig;
}): UseBoundStore<StoreApi<ProfilesStoreState>> {
  const { ctx, api, getEntityId, modelsSort } = deps;
  const entity = () => getEntityId?.();

  // Depth to restore when the toggle goes off → on. Seeded from the host on
  // init and refreshed on every explicit pick, so a user who chose "high",
  // switched off and back on gets "high" again — not the default.
  let lastDepth: Exclude<ReasoningLevel, "off"> = DEFAULT_REASONING_LEVEL;
  const rememberDepth = (level: ReasoningLevel) => {
    if (level !== "off") lastDepth = level;
  };

  // A host built before the depth existed serves only the boolean routes:
  // its `get-reasoning-level` is a 404. Fall back to deep mode and stop
  // asking for the rest of this store's life — one warning, not one per
  // round. Only an "unavailable" answer counts; a transient failure is
  // rethrown like any other, so a flaky network never downgrades the host.
  let levelRouteMissing = false;
  const readLevel = async (): Promise<ReasoningLevel> => {
    if (!levelRouteMissing) {
      try {
        return await api.preferences.getReasoningLevel(entity());
      } catch (error) {
        if (!isRouteUnavailable(error)) throw error;
        levelRouteMissing = true;
        logger.warn(
          "Reasoning level is not served by the host; falling back to deep mode:",
          error
        );
      }
    }
    const deep = await api.preferences.getDeepMode(entity());
    return deep ? lastDepth : "off";
  };
  const writeLevel = async (level: ReasoningLevel): Promise<void> => {
    if (!levelRouteMissing) {
      try {
        await api.preferences.setReasoningLevel(level, entity());
        return;
      } catch (error) {
        if (!isRouteUnavailable(error)) throw error;
        levelRouteMissing = true;
        logger.warn(
          "Reasoning level is not served by the host; persisting deep mode only:",
          error
        );
      }
    }
    await api.preferences.setDeepMode(level !== "off", entity());
  };
  const applyLevel = (level: ReasoningLevel) => {
    rememberDepth(level);
    set({ reasoningLevel: level, extendedThinking: level !== "off" });
    ctx.callbacksManager.emit("onExtendedThinkingUpdated", {
      enabled: level !== "off",
      level,
    });
  };

  /**
   * A new chat model starts at its own default depth — the catalogue's
   * `default_effort` where the provider reports one, else the standard
   * depth, clamped to what the model distinguishes — rather than inheriting
   * whatever the previous model ran at (`max` on one may not exist on the
   * next, and a model that cannot stop must not sit on Off). An Off the user
   * chose survives on a model that can be switched off. Applied at once so
   * the composer follows the pick; the write to the host trails behind and
   * is only logged when it fails, as the assignment write is.
   */
  const adoptModelDefault = (
    previous: Profile | null,
    next: Profile | null
  ) => {
    if (!next) return;
    if (previous?.id === next.id && previous.modelId === next.modelId) return;
    const support = resolveProfileReasoningSupport(next);
    const depth = defaultReasoningDepth(support);
    if (!depth) return;
    const current = store.getState().reasoningLevel;
    if (current === "off" && support.canDisable) return;
    if (current === depth) return;
    applyLevel(depth);
    void writeLevel(depth).catch((e) =>
      logger.error("Failed to persist the model's default reasoning depth:", e)
    );
  };
  const currentChat = (s: ProfilesStoreState) =>
    s.sessionChatProfile ?? s.chatProfile ?? s.defaultProfile;

  const backfillCapabilities = (profiles: Profile[]) => {
    for (const p of profiles) {
      if (p.capabilities === null || p.capabilities === undefined) {
        p.capabilities = inferCapabilities(p.providerType, p.modelId);
      }
      // A mask stored before the provider lost a capability (GPT4All's
      // Tools and Vision) still claims it.
      p.capabilities = withoutUnsupportedCapabilities(
        p.providerType,
        p.capabilities
      );
    }
    return profiles;
  };

  const buildAssignmentsState = (
    profiles: Profile[],
    assignments: Record<string, string>
  ): Partial<ProfilesStoreState> => {
    const byId = new Map(profiles.map((p) => [p.id, p]));

    const lookup = (actionType: ActionType): Profile | null => {
      const id = assignments[actionType];
      return id ? (byId.get(id) ?? null) : null;
    };

    const next: Partial<ProfilesStoreState> = {
      defaultProfile: lookup(ActionType.Default),
    };
    for (const field of TASK_FIELDS) {
      next[field] = lookup(FIELD_TO_ACTION[field]);
    }
    return next;
  };

  const loadAssignmentsState = async (
    profiles: Profile[]
  ): Promise<Partial<ProfilesStoreState>> => {
    const assignments = await api.assignments.getAllAssignments(entity());
    return buildAssignmentsState(profiles, assignments);
  };

  const makeTaskSetter =
    (stateField: keyof typeof FIELD_TO_ACTION, task: ModelAssignmentTask) =>
    async (profile: Profile | null) => {
      const actionType = FIELD_TO_ACTION[stateField];
      if (profile) {
        await api.assignments.assign(actionType, profile.id);
      } else {
        await api.assignments.unassign(actionType);
      }
      set({ [stateField]: profile } as Partial<ProfilesStoreState>);
      ctx.callbacksManager.emit("onModelAssignmentUpdated", {
        task,
        profileId: profile?.id ?? null,
      });
    };

  let set: (
    partial:
      | Partial<ProfilesStoreState>
      | ((state: ProfilesStoreState) => Partial<ProfilesStoreState>)
  ) => void;

  // Coalesces concurrent `init()` calls: several page-level
  // `useEnsureProfiles` hooks (and the imperative ref) mount in the same
  // tick and each call `init()`, which fans out to three reads. While one
  // load is in flight the others share its promise; the guard clears on
  // settle so a later mount/navigation still re-syncs.
  let initInFlight: Promise<void> | null = null;
  let profilesInFlight: Promise<void> | null = null;
  let levelInFlight: Promise<void> | null = null;

  /** A profile that can chat: no capabilities known, or the chat bit set. */
  const canChat = (p: Profile) =>
    !p.capabilities || (p.capabilities & CapabilitiesUI.Chat) !== 0;

  /**
   * Whether `get-all-assignments?expand=profile` was understood: a host
   * built before the parameter answers the plain id map.
   */
  const isExpanded = (raw: unknown): raw is AssignedProfiles =>
    typeof raw === "object" &&
    raw !== null &&
    "assignments" in raw &&
    typeof (raw as { assignments: unknown }).assignments === "object";

  /**
   * The old, three-read start: the catalogue, the depth and the id map.
   * Kept for a host that does not expand the assignments yet.
   */
  const initLegacy = async () => {
    const [rawProfiles, reasoningLevel, assignments] = await Promise.all([
      api.profiles.list(),
      readLevel(),
      api.assignments.getAllAssignments(entity()),
    ]);
    rememberDepth(reasoningLevel);
    const profiles = backfillCapabilities(rawProfiles);
    set({
      profiles,
      profilesLoaded: true,
      hasProfiles: profiles.length > 0,
      hasChatProfiles: profiles.some(canChat),
      reasoningLevel,
      extendedThinking: reasoningLevel !== "off",
      reasoningLevelLoaded: true,
      initialized: true,
      ...buildAssignmentsState(profiles, assignments),
    } as Partial<ProfilesStoreState>);
  };

  /**
   * Loads the catalogue when one of `ids` is not among the profiles known
   * so far, so a lookup by id does not miss a profile the lazy start never
   * read. A failed read is reported and leaves the list as it is.
   */
  const ensureKnown = async (ids: Array<string | undefined>) => {
    const state = store.getState();
    if (state.profilesLoaded) return;
    const known = new Set(state.profiles.map((p) => p.id));
    if (ids.every((id) => !id || known.has(id))) return;
    try {
      await state.ensureProfiles();
    } catch (error) {
      reportStoreError(ctx.callbacksManager, "profiles:list", error);
    }
  };

  const store = create<ProfilesStoreState>()((setState, get) => {
    set = setState;

    return {
      initialized: false,
      modelsSort: readModelsSort(modelsSort),
      setModelsSort: (sort) => {
        // Picking the order already shown changes nothing: no re-render, and
        // no write to a host storage that may be a server round-trip.
        if (sort === get().modelsSort) return;
        setState({ modelsSort: sort });
        writeModelsSort(modelsSort, sort);
      },
      profiles: [],
      profilesLoaded: false,
      hasProfiles: false,
      hasChatProfiles: false,
      reasoningLevelLoaded: false,
      defaultProfile: null,
      chatProfile: null,
      codeProfile: null,
      summarizationProfile: null,
      translationProfile: null,
      textAnalysisProfile: null,
      imageGenerationProfile: null,
      ocrProfile: null,
      visionProfile: null,
      formAnalysisProfile: null,
      generateMetaProfile: null,
      sessionChatProfile: null,
      extendedThinking: false,
      reasoningLevel: "off",

      init: () => {
        if (initInFlight) return initInFlight;
        initInFlight = (async () => {
          try {
            // One read: the assigned profiles, which name the current chat
            // model with everything the composer shows about it. The
            // catalogue and the depth are read when something needs them.
            const raw = await api.assignments.getAssignedProfiles(entity());
            if (!isExpanded(raw)) {
              await initLegacy();
              return;
            }
            const ids: Partial<Record<ActionType, string>> = {};
            const known = new Map<string, Profile>();
            for (const [actionType, profile] of Object.entries(
              raw.assignments
            )) {
              if (!profile) continue;
              ids[actionType as ActionType] = profile.id;
              known.set(profile.id, profile);
            }
            const assigned = backfillCapabilities([...known.values()]);
            // The known profiles join the ones already on the list (a
            // picked one, an alias), so nothing shown goes missing.
            const current = get().profiles;
            const profiles = get().profilesLoaded
              ? current
              : [
                  ...current,
                  ...assigned.filter(
                    (p) => !current.some((c) => c.id === p.id)
                  ),
                ];
            set({
              profiles,
              hasProfiles: raw.profilesTotal > 0,
              hasChatProfiles: raw.chatProfilesTotal > 0,
              initialized: true,
              ...buildAssignmentsState(profiles, ids),
            } as Partial<ProfilesStoreState>);
            // No chat model assigned while the portal has some: the picker
            // chooses the first one, which takes the catalogue.
            if (
              raw.chatProfilesTotal > 0 &&
              !ids[ActionType.Chat] &&
              !ids[ActionType.Default]
            ) {
              await get().ensureProfiles();
            }
          } catch (error) {
            // Fired from mount effects (`useProfiles`, `useEnsureProfiles`)
            // that cannot await it — see `reportError`. `initialized` stays
            // false, so the next mount retries.
            reportStoreError(ctx.callbacksManager, "profiles:init", error);
          } finally {
            initInFlight = null;
          }
        })();
        return initInFlight;
      },

      ensureProfiles: () => {
        if (get().profilesLoaded) return Promise.resolve();
        if (profilesInFlight) return profilesInFlight;
        profilesInFlight = (async () => {
          try {
            await get().reloadProfiles();
          } finally {
            profilesInFlight = null;
          }
        })();
        return profilesInFlight;
      },

      ensureReasoningLevel: () => {
        if (get().reasoningLevelLoaded) return Promise.resolve();
        if (levelInFlight) return levelInFlight;
        levelInFlight = (async () => {
          try {
            const reasoningLevel = await readLevel();
            rememberDepth(reasoningLevel);
            set({
              reasoningLevel,
              extendedThinking: reasoningLevel !== "off",
              reasoningLevelLoaded: true,
            });
          } catch (error) {
            // A round still goes out, on the default depth.
            reportStoreError(ctx.callbacksManager, "profiles:reasoning", error);
          } finally {
            levelInFlight = null;
          }
        })();
        return levelInFlight;
      },

      reloadProfiles: async () => {
        const profiles = backfillCapabilities(await api.profiles.list());
        // The assigned profiles came from the assignments read; the
        // catalogue is authoritative for them too.
        const byId = new Map(profiles.map((p) => [p.id, p]));
        const refresh = (p: Profile | null) =>
          p ? (byId.get(p.id) ?? p) : p;
        set((state) => ({
          profiles,
          profilesLoaded: true,
          hasProfiles: profiles.length > 0,
          hasChatProfiles: profiles.some(canChat),
          defaultProfile: refresh(state.defaultProfile),
          ...Object.fromEntries(
            TASK_FIELDS.map((field) => [field, refresh(state[field])])
          ),
        }));
      },

      reloadCurrentChat: async () => {
        const assignments = await api.assignments.getAllAssignments(entity());
        const chatId = assignments[ActionType.Chat];
        const defaultId = assignments[ActionType.Default];
        await ensureKnown([chatId, defaultId]);
        const byId = new Map(get().profiles.map((p) => [p.id, p]));
        set({
          chatProfile: chatId ? (byId.get(chatId) ?? null) : null,
          defaultProfile: defaultId ? (byId.get(defaultId) ?? null) : null,
        });
      },

      reloadModelAssignment: async () => {
        const assignments = await api.assignments.getAllAssignments(entity());
        await ensureKnown(Object.values(assignments));
        set(
          buildAssignmentsState(
            get().profiles,
            assignments
          ) as Partial<ProfilesStoreState>
        );
      },

      addProfile: async (data) => {
        // Never let a transport / response-shape failure escape as a
        // rejection: the caller's `await` sits between the form's
        // isSubmitting(true/false) calls, and an escaped throw leaves the
        // save button spinning forever — while the profile may already be
        // persisted server-side. Normalize every failure to TErrorData.
        let result: Awaited<ReturnType<typeof api.profiles.create>>;
        try {
          result = await api.profiles.create(data);
        } catch (e) {
          return {
            field: "name",
            message: e instanceof Error ? e.message : String(e),
          };
        }
        if (!result || result.success !== true) {
          return (
            result?.error ?? {
              field: "name",
              message: i18n.t("ProfileCreateFailed"),
            }
          );
        }
        if (!result.profile) {
          // Persisted server-side, but the host's route returned no
          // profile body — resync from storage so the list still shows it.
          await get().reloadProfiles();
          await get().reloadModelAssignment();
          return true;
        }
        const profile = backfillCapabilities([result.profile])[0];
        const wasFirst = !get().hasProfiles;
        set((state) => ({
          profiles: [profile, ...state.profiles],
          hasProfiles: true,
          hasChatProfiles: state.hasChatProfiles || canChat(profile),
          ...(wasFirst ? { defaultProfile: profile } : {}),
        }));
        ctx.callbacksManager.emit("onProfilesUpdated", {
          kind: "created",
          profile,
        });
        return true;
      },

      editProfile: async (profile) => {
        // Same containment as addProfile — a rejection here would strand
        // the edit form's spinner.
        let result: Awaited<ReturnType<typeof api.profiles.update>>;
        try {
          result = await api.profiles.update(profile);
        } catch (e) {
          return {
            field: "name",
            message: e instanceof Error ? e.message : String(e),
          };
        }
        if (!result || result.success !== true) {
          return (
            result?.error ?? {
              field: "name",
              message: i18n.t("ProfileUpdateFailed"),
            }
          );
        }
        backfillCapabilities([profile]);
        const before = currentChat(get());
        set((state) => {
          const update = (p: Profile | null) =>
            p?.id === profile.id ? profile : p;
          return {
            profiles: state.profiles.map((p) =>
              p.id === profile.id ? profile : p
            ),
            defaultProfile: update(state.defaultProfile),
            chatProfile: update(state.chatProfile),
            codeProfile: update(state.codeProfile),
            summarizationProfile: update(state.summarizationProfile),
            translationProfile: update(state.translationProfile),
            textAnalysisProfile: update(state.textAnalysisProfile),
            imageGenerationProfile: update(state.imageGenerationProfile),
            ocrProfile: update(state.ocrProfile),
            visionProfile: update(state.visionProfile),
            formAnalysisProfile: update(state.formAnalysisProfile),
            generateMetaProfile: update(state.generateMetaProfile),
            sessionChatProfile: update(state.sessionChatProfile),
          };
        });
        ctx.callbacksManager.emit("onProfilesUpdated", {
          kind: "updated",
          profile,
        });

        const fresh = get();
        const effective = currentChat(fresh);
        if (effective?.id === profile.id) {
          adoptModelDefault(before, effective);
          const scope =
            fresh.sessionChatProfile?.id === profile.id
              ? "session"
              : "persisted";
          ctx.callbacksManager.emit("onCurrentChatProfileUpdated", {
            profileId: profile.id,
            scope,
            providerType: profile.providerType,
            modelId: profile.modelId,
          });
        }
        return true;
      },

      deleteProfile: async (id) => {
        await api.profiles.delete(id);
        ctx.callbacksManager.emit("onProfilesUpdated", {
          kind: "deleted",
          profileId: id,
        });

        const profiles = get().profiles.filter((p) => p.id !== id);
        const assignmentsState = await loadAssignmentsState(profiles);
        set((state) => ({
          profiles,
          // The pages that delete hold the whole catalogue.
          hasProfiles: profiles.length > 0,
          hasChatProfiles: profiles.some(canChat),
          sessionChatProfile:
            state.sessionChatProfile?.id === id
              ? null
              : state.sessionChatProfile,
          ...assignmentsState,
        }));
      },

      getProfileById: (id) => get().profiles.find((p) => p.id === id) ?? null,

      loadProfileById: async (id) => {
        await ensureKnown([id]);
        return get().getProfileById(id);
      },

      getProfileByName: (name, ignoreCase) =>
        get().profiles.find((p) =>
          ignoreCase
            ? p.name.toLowerCase() === name.toLowerCase()
            : p.name === name
        ) ?? null,

      setDefaultProfile: async (profile) => {
        await api.assignments.assign(ActionType.Default, profile.id);
        set({ defaultProfile: profile });
        ctx.callbacksManager.emit("onModelAssignmentUpdated", {
          task: "default",
          profileId: profile?.id ?? null,
        });
      },

      setChatProfile: async (profile) => {
        if (profile) {
          await api.assignments.assign(ActionType.Chat, profile.id);
        } else {
          await api.assignments.unassign(ActionType.Chat);
        }
        const before = currentChat(get());
        set({ chatProfile: profile });
        adoptModelDefault(before, currentChat(get()));
        ctx.callbacksManager.emit("onModelAssignmentUpdated", {
          task: "chat",
          profileId: profile?.id ?? null,
        });
        ctx.callbacksManager.emit("onCurrentChatProfileUpdated", {
          profileId: profile?.id ?? null,
          scope: "persisted",
          providerType: profile?.providerType,
          modelId: profile?.modelId,
        });
      },

      setCodeProfile: makeTaskSetter("codeProfile", "code"),

      setSummarizationProfile: makeTaskSetter(
        "summarizationProfile",
        "summarization"
      ),
      setTranslationProfile: makeTaskSetter(
        "translationProfile",
        "translation"
      ),
      setTextAnalysisProfile: makeTaskSetter(
        "textAnalysisProfile",
        "textAnalysis"
      ),
      setImageGenerationProfile: makeTaskSetter(
        "imageGenerationProfile",
        "imageGeneration"
      ),
      setOcrProfile: makeTaskSetter("ocrProfile", "ocr"),
      setVisionProfile: makeTaskSetter("visionProfile", "vision"),
      setFormAnalysisProfile: makeTaskSetter(
        "formAnalysisProfile",
        "formAnalysis"
      ),
      setGenerateMetaProfile: makeTaskSetter(
        "generateMetaProfile",
        "generateMeta"
      ),

      setSessionChatProfile: (profile, opts) => {
        const before = currentChat(get());
        set({ sessionChatProfile: profile });
        adoptModelDefault(before, currentChat(get()));
        ctx.callbacksManager.emit("onCurrentChatProfileUpdated", {
          profileId: profile?.id ?? null,
          scope: "session",
          providerType: profile?.providerType,
          modelId: profile?.modelId,
        });
        // Mirror an explicit composer pick into the persisted Chat
        // assignment — global scope only: with an `entityId` the pick
        // stays session-local so an entity-scoped widget never rewrites
        // the global assignment. Fire-and-forget: the session switch
        // above is already applied and must not wait on (or be undone
        // by) the persistence write.
        if (opts?.persistAssignment && profile && !entity()) {
          void get()
            .setChatProfile(profile)
            .catch((e) =>
              logger.error("Failed to persist chat model assignment:", e)
            );
        }
      },

      toggleExtendedThinking: async () => {
        await get().setReasoningLevel(
          get().extendedThinking ? "off" : lastDepth
        );
      },

      setReasoningLevel: async (level) => {
        await writeLevel(level);
        applyLevel(level);
      },

      reloadExtendedThinking: async () => {
        const next = await readLevel();
        if (get().reasoningLevel === next) return;
        applyLevel(next);
      },
    };
  });

  return store;
}
