import {
  NO_REASONING_SUPPORT,
  REASONING_DEPTHS,
  reasoningSupport,
  type ReasoningDepth,
  type ReasoningSupport,
} from "../../../shared/reasoning-level";
import {
  getAnthropicReasoningSupport,
  parseClaudeModel,
} from "../anthropic/reasoning";
import { getGenAIReasoningSupport } from "../genai/reasoning";
import {
  getOpenAIReasoningSupport,
  supportsMaxReasoning,
} from "../openai/reasoning";
import { getXAIReasoningSupport } from "../xai/reasoning";

/**
 * The vendor tables for the `vendor/model` ids the Agent API routes to.
 * Each answers for the bare model id, as on the vendor's own API.
 */
const VENDOR_TABLES: Record<string, (model: string) => ReasoningSupport> = {
  anthropic: getAnthropicReasoningSupport,
  google: getGenAIReasoningSupport,
  openai: getOpenAIReasoningSupport,
  xai: getXAIReasoningSupport,
};

/**
 * Whether a vendor's table knows a bare id, rather than answering it from
 * a catch-all. A vendor's catch-all assumes an id it does not know can be
 * switched off — true on its own API, where off leaves the field out, but
 * here off is a depth, so an unknown id is taken not to reason instead.
 * Google and xAI answer an unknown id with no depth to send already.
 */
const VENDOR_KNOWS: Record<string, (bare: string) => boolean> = {
  // `claude-3-7-sonnet` is the older id shape the parser leaves out on
  // purpose, but the first Claude that thinks
  anthropic: (bare) =>
    parseClaudeModel(bare) !== undefined || /claude-3-7/.test(bare),
  openai: (bare) => /gpt-5|gpt-6|gpt-oss|codex|^o[1-9](?:-|$)/.test(bare),
};

/**
 * The open models Perplexity hosts that its model cards call reasoning
 * models (GLM 5.x, DeepSeek V4, Kimi K3, Nemotron 3.5). Any other hosted
 * id — Sonar, an instruct model, one added after this table — gets no
 * `reasoning` field: the model's default, never a parameter it may reject.
 */
const HOSTED_REASONING = /glm-5|deepseek-v4|kimi-k3|nemotron-3\.5/i;

/** Split `vendor/model` into its parts; no slash means no vendor. */
const splitId = (model: string): { vendor: string; bare: string } => {
  const id = model.toLowerCase();
  const slash = id.indexOf("/");
  return slash > 0
    ? { vendor: id.slice(0, slash), bare: id.slice(slash + 1) }
    : { vendor: "", bare: id };
};

/**
 * What one Perplexity Agent API model can do with thinking.
 *
 * The API takes `reasoning.effort` (`minimal`, `low`, `medium`, `high`,
 * `xhigh`, `max`). Which depths a model distinguishes is its vendor's
 * business, so a routed id is read through that vendor's table: an OpenAI
 * `*-pro` keeps its floor of `medium`, a grok without the knob gets no
 * depth at all. An id its vendor's table does not know
 * ({@link VENDOR_KNOWS}) is taken not to reason. The hosted reasoning
 * models in {@link HOSTED_REASONING} take the whole scale; every other
 * hosted id is taken not to reason either.
 *
 * The scale has no `none`, so on no route can thinking be switched off:
 * off is the lowest depth the model has — the level the composer shows
 * for it, as for every model that cannot stop.
 */
export function getPerplexityReasoningSupport(
  model: string
): ReasoningSupport {
  const { vendor, bare } = splitId(model);
  // own keys only: a catalogue prefix such as `constructor` must not find
  // Object.prototype's members
  const table = Object.hasOwn(VENDOR_TABLES, vendor)
    ? VENDOR_TABLES[vendor]
    : undefined;
  if (!table) {
    return HOSTED_REASONING.test(bare)
      ? reasoningSupport(REASONING_DEPTHS, { canDisable: false })
      : NO_REASONING_SUPPORT;
  }
  if (Object.hasOwn(VENDOR_KNOWS, vendor) && !VENDOR_KNOWS[vendor](bare)) {
    return NO_REASONING_SUPPORT;
  }
  const support = table(bare);
  if (!support.thinks) return support;
  return reasoningSupport(support.depths, {
    canDisable: false,
    defaultDepth: support.defaultDepth,
  });
}

/**
 * The `reasoning.effort` name for one depth. Our `max` is the vendor's top
 * level, which is not `max` everywhere: OpenAI's gpt-5.2 – 5.4 and the
 * codex-max models stop at `xhigh`, and xAI's grok-4.6+ calls its top
 * level `xhigh` — as their own providers send it.
 */
export function perplexityEffortName(
  model: string,
  depth: ReasoningDepth
): string {
  if (depth !== "max") return depth;
  const { vendor, bare } = splitId(model);
  if (vendor === "xai") return "xhigh";
  if (vendor === "openai" && !supportsMaxReasoning(bare)) return "xhigh";
  return "max";
}
