import type {
  AssignmentsEngine,
  AssignmentsEngineMethod,
} from "../../../core/services";
import type { ActionType } from "../../../shared/action-type";
import type { Profile } from "../../../types";
import { callRoute } from "./fetcher";
import type { ServerAPIConfig, ServerAPIEngines } from "./index";

export type AssignmentsApi = {
  [K in AssignmentsEngineMethod]: (
    ...args: Parameters<AssignmentsEngine[K]>
  ) => ReturnType<AssignmentsEngine[K]>;
} & {
  /**
   * The scope's assignments with the profiles themselves
   * (`get-all-assignments?expand=profile`), so a chat learns its current
   * model in one read and loads the full profile list only when its model
   * picker opens. A host built before the parameter existed ignores it and
   * answers the plain id map, which the caller must be ready for.
   */
  getAssignedProfiles: (
    entityId?: string
  ) => Promise<AssignedProfiles | Partial<Record<ActionType, string>>>;
};

/** `get-all-assignments?expand=profile`: the assigned profiles and the catalogue's size. */
export type AssignedProfiles = {
  assignments: Partial<Record<ActionType, Profile>>;
  /** How many profiles the portal has, assigned or not. */
  profilesTotal: number;
  /** How many of them can chat. */
  chatProfilesTotal: number;
};

export function createAssignmentsApi(
  config: ServerAPIConfig,
  engines?: ServerAPIEngines
): AssignmentsApi {
  return {
    resolveForAction: (actionType, entityId) =>
      callRoute(
        config,
        "assignments",
        "resolveForAction",
        [actionType, entityId],
        engines
      ),
    tryResolveForAction: (actionType, entityId) =>
      callRoute(
        config,
        "assignments",
        "tryResolveForAction",
        [actionType, entityId],
        engines
      ),
    assign: (actionType, profileId) =>
      callRoute(
        config,
        "assignments",
        "assign",
        [actionType, profileId],
        engines
      ),
    unassign: (actionType) =>
      callRoute(config, "assignments", "unassign", [actionType], engines),
    bulkAssign: (entries) =>
      callRoute(config, "assignments", "bulkAssign", [entries], engines),
    getAssignment: (actionType) =>
      callRoute(config, "assignments", "getAssignment", [actionType], engines),
    getAllAssignments: (entityId) =>
      callRoute(
        config,
        "assignments",
        "getAllAssignments",
        [entityId],
        engines
      ),
    getAssignedProfiles: (entityId) =>
      callRoute(
        config,
        "assignments",
        "getAllAssignments",
        // The engine method knows no `expand`: in-process it answers the
        // id map, which the store treats as the legacy start.
        [entityId, "profile"] as unknown as [string | undefined],
        engines
      ),
    cascadeProfileDelete: (profileId) =>
      callRoute(
        config,
        "assignments",
        "cascadeProfileDelete",
        [profileId],
        engines
      ),
  };
}
