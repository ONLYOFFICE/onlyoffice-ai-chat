import type { ProviderCredentials } from "../../../shared/provider-credentials";
import type { ReasoningDepth } from "../../../shared/reasoning-level";
import type { Profile } from "../../types";
import { credsOf, providerFor } from "./lookup";
import { probeToolCapability } from "./probe-tools";
import { profileReasoningSupport } from "./reasoning";

export type ProbedCapabilities = {
  canUseTool: boolean;
  useResponsesApi: boolean;
  /**
   * `false` when off was refused and the lowest depth called the tool.
   * `undefined` when off was not in question or no tool call came back.
   */
  reasoningOff?: boolean;
  /** Whether a tool sent with `strict: true` went through. `undefined` without tools. */
  strictTools?: boolean;
};

type ProbeOpts = Parameters<typeof probeToolCapability>[2];

// a refusal or no call leaves strict off
const takesStrict = async (
  profile: Parameters<typeof probeToolCapability>[0],
  creds: ProviderCredentials,
  opts: ProbeOpts,
  externalSignal?: AbortSignal
): Promise<boolean> =>
  (await probeToolCapability(
    profile,
    creds,
    { ...opts, strict: true },
    externalSignal
  )) === "called";

/**
 * Single capability probe that resolves `canUseTool`, `useResponsesApi` and
 * whether reasoning can be switched off, together, so they can never
 * disagree (e.g. a reasoning model that supports tools only through the
 * Responses API used to come back as `canUseTool: false` +
 * `useResponsesApi: true`).
 *
 * Probes the transports in order, stopping at the first that emits a
 * `tool-call`:
 *
 * - **A** — tool probe through the Responses API (`/v1/responses`), only
 *   when the provider reports one. Catches gpt-5+ reasoning models that
 *   reject `tools` + `reasoning_effort` on chat completions.
 * - **B** — tool probe through chat completions (`/v1/chat/completions`),
 *   when A was skipped or failed. The classic path for everything else.
 *
 * Each transport is probed with reasoning off, as a new chat starts. When
 * the provider rejects that and the model thinks, it is probed once more at
 * the lowest depth: a tool call then means off is not available there.
 *
 * The call that worked is then repeated with the tool marked `strict`: a
 * provider that does not know the field refuses the whole request.
 *
 * Sequential rather than parallel: for the models A exists for, B is a
 * guaranteed 400 (a model that cannot stop thinking always carries
 * `reasoning_effort`), which the provider logs as an error on every
 * profile save and bills as a request. Neither succeeding means the model
 * can't call tools.
 */
export async function probeCapabilities(
  profile: Pick<
    Profile,
    | "providerType"
    | "modelId"
    | "baseUrl"
    | "key"
    | "basedOn"
    | "reasoningSupport"
  >,
  creds: ProviderCredentials = credsOf(profile),
  externalSignal?: AbortSignal
): Promise<ProbedCapabilities> {
  // Only providers that actually expose the OpenAI Responses API should pay
  // for the Responses-transport tool probe. `checkResponsesApi` returns
  // `false` without a network call for every non-OpenAI backend (base-class
  // default), so we skip a probe that would otherwise 404 against
  // `/v1/responses` on every profile save for the 15 other providers.
  let supportsResponses: boolean;
  try {
    const Provider = await providerFor(profile.providerType);
    supportsResponses = await new Provider(creds).checkResponsesApi(
      profile.modelId,
      externalSignal
    );
  } catch {
    supportsResponses = false;
  }

  const support = profileReasoningSupport(profile);
  // with no depths listed every depth is plain "on"
  const lowest: ReasoningDepth | undefined =
    support.thinks && support.canDisable
      ? (support.depths[0] ?? "low")
      : undefined;

  const transports = supportsResponses ? [true, false] : [false];
  for (const useResponsesApi of transports) {
    const off = await probeToolCapability(
      profile,
      creds,
      { useResponsesApi },
      externalSignal
    );
    if (off === "called") {
      return {
        canUseTool: true,
        useResponsesApi,
        ...(lowest ? { reasoningOff: true } : {}),
        strictTools: await takesStrict(
          profile,
          creds,
          { useResponsesApi },
          externalSignal
        ),
      };
    }
    if (off === "rejected" && lowest) {
      const opts = { useResponsesApi, reasoningLevel: lowest };
      const on = await probeToolCapability(
        profile,
        creds,
        opts,
        externalSignal
      );
      if (on === "called") {
        return {
          canUseTool: true,
          useResponsesApi,
          reasoningOff: false,
          strictTools: await takesStrict(profile, creds, opts, externalSignal),
        };
      }
    }
  }
  return { canUseTool: false, useResponsesApi: false };
}
