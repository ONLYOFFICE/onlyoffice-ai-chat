import {
  FULL_REASONING_SUPPORT,
  type ReasoningSupport,
} from "../../../shared/reasoning-level";
import { getReasoningSupport } from "../../providers";
import type { Profile } from "../../types";

/**
 * What the profile's model can do with extended thinking: the record saved
 * with the profile (catalogue, corrected by the probe), else the provider's
 * id table (for `external`, the provider it is based on). No profile yet:
 * everything.
 */
export function profileReasoningSupport(
  profile: Pick<
    Profile,
    "providerType" | "basedOn" | "modelId" | "reasoningSupport"
  > | null
): ReasoningSupport {
  if (!profile) return FULL_REASONING_SUPPORT;
  if (profile.reasoningSupport) return profile.reasoningSupport;
  const type =
    profile.providerType === "external"
      ? (profile.basedOn ?? "openai")
      : profile.providerType;
  return getReasoningSupport(type, profile.modelId);
}

/**
 * The profile's reasoning support after the capability probe: unchanged,
 * unless the provider refused reasoning off — then off is not a choice.
 */
export function probedReasoningSupport(
  profile: Pick<
    Profile,
    "providerType" | "basedOn" | "modelId" | "reasoningSupport"
  >,
  reasoningOff: boolean | undefined
): ReasoningSupport | undefined {
  if (reasoningOff !== false) return profile.reasoningSupport;
  return { ...profileReasoningSupport(profile), canDisable: false };
}
