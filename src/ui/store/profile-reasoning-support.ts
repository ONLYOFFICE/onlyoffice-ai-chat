import {
  clampReasoningLevel,
  DEFAULT_REASONING_LEVEL,
  type ReasoningDepth,
  type ReasoningSupport,
} from "../../shared/reasoning-level";

/** The engine's own resolution, so the composer and the requests agree. */
export { profileReasoningSupport as resolveProfileReasoningSupport } from "../../core/services/profiles/reasoning";

/**
 * The depth a model starts at: the catalogue's `default_effort` where the
 * provider reports one (`defaultDepth`), else the standard depth — either
 * way clamped to the depths the model distinguishes. `undefined` for a
 * model that does not think.
 */
export function defaultReasoningDepth(
  support: ReasoningSupport
): ReasoningDepth | undefined {
  if (!support.thinks) return undefined;
  const depth = clampReasoningLevel(
    support.defaultDepth ?? DEFAULT_REASONING_LEVEL,
    support
  );
  return depth === "off" ? undefined : depth;
}
