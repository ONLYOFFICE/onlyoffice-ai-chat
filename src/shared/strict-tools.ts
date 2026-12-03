import type { TMCPItem } from "./mcp-item";

/**
 * The keywords a provider's strict mode is known to take. A schema with
 * any other one (`$ref`, `oneOf`, `format`, `minLength`, ...) is not sent
 * as strict: a provider that refuses a keyword refuses the whole request,
 * on every round.
 */
const STRICT_KEYWORDS: ReadonlySet<string> = new Set([
  "type",
  "properties",
  "required",
  "additionalProperties",
  "items",
  "enum",
  "const",
  "anyOf",
  "description",
  "title",
]);

/** The keywords that may stand in the same node as `anyOf`. */
const ANYOF_SIBLINGS: ReadonlySet<string> = new Set([
  "anyOf",
  "description",
  "title",
]);

/**
 * Anthropic's limits on one request, summed over all its strict tools;
 * past either one the whole request is refused with a 400. OpenAI's
 * limits are wider, so one pair serves every provider.
 *
 * @see https://platform.claude.com/docs/en/build-with-claude/structured-outputs#schema-complexity-limits
 */
export const MAX_STRICT_TOOLS = 20;
export const MAX_STRICT_UNIONS = 16;

const hasType = (type: unknown, name: string): boolean =>
  type === name || (Array.isArray(type) && type.includes(name));

function isStrictNode(schema: unknown): boolean {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) {
    return false;
  }
  const s = schema as Record<string, unknown>;
  if (!Object.keys(s).every((key) => STRICT_KEYWORDS.has(key))) return false;

  if (s.anyOf !== undefined) {
    if (!Array.isArray(s.anyOf) || !s.anyOf.every(isStrictNode)) return false;
    // Anthropic refuses `anyOf` next to `type` or `properties`: only the
    // annotations may share its node
    if (!Object.keys(s).every((key) => ANYOF_SIBLINGS.has(key))) return false;
  } else if (s.type === undefined) {
    // strict mode wants every value typed
    return false;
  }

  if (hasType(s.type, "array") || s.items !== undefined) {
    // a tuple (`items` as a list) and an untyped list are both refused
    if (!isStrictNode(s.items)) return false;
  }

  if (!hasType(s.type, "object") && s.properties === undefined) return true;
  if (s.additionalProperties !== false) return false;
  const properties = (s.properties ?? {}) as Record<string, unknown>;
  const required = Array.isArray(s.required) ? s.required : [];
  return Object.entries(properties).every(
    ([name, sub]) => required.includes(name) && isStrictNode(sub)
  );
}

/**
 * Whether a JSON Schema already has the shape a provider's strict mode
 * needs: an object at the root, every object closed
 * (`additionalProperties: false`) with all its properties required, every
 * value typed, and no keyword outside {@link STRICT_KEYWORDS}, all the way
 * down. Such a schema loses nothing under strict; any other one would (an
 * optional argument would become mandatory, an open map would lose its
 * keys) or would be refused, so it is left as it is.
 *
 * @param schema - A tool's input schema.
 * @returns Whether the tool can be sent with `strict: true`.
 */
export function isStrictSchema(schema: unknown): boolean {
  if (!schema || typeof schema !== "object") return false;
  const root = schema as Record<string, unknown>;
  // the root has to be a plain object, not a union
  return root.type === "object" && root.anyOf === undefined
    ? isStrictNode(schema)
    : false;
}

/** How many nodes of a schema are unions: `anyOf` or a list of types. */
function countUnions(schema: unknown): number {
  if (!schema || typeof schema !== "object") return 0;
  if (Array.isArray(schema)) {
    return schema.reduce<number>((sum, sub) => sum + countUnions(sub), 0);
  }
  const s = schema as Record<string, unknown>;
  const own = s.anyOf !== undefined || Array.isArray(s.type) ? 1 : 0;
  const properties = Object.values(
    (s.properties ?? {}) as Record<string, unknown>
  );
  return (
    own + countUnions(s.anyOf) + countUnions(s.items) + countUnions(properties)
  );
}

const propertyCount = (tool: TMCPItem): number =>
  Object.keys(
    ((tool.inputSchema as Record<string, unknown> | undefined)?.properties ??
      {}) as Record<string, unknown>
  ).length;

/**
 * Mark the tools whose schema is already strict-shaped with
 * `strict: true`, as many as one request may carry
 * ({@link MAX_STRICT_TOOLS}, {@link MAX_STRICT_UNIONS}). The tools with
 * the fewest arguments go first: a stray key was seen in the calls of
 * the tools with no arguments of their own, and their schemas cost the
 * least. The choice depends on the tool list alone, so the same list
 * always goes out the same way and the prompt cache holds.
 * Non-mutating: the tool list is shared and cached.
 *
 * @param tools - The tools of one request.
 * @param eligible - Which tools may be chosen at all; every one by
 *   default. A provider that cannot send `strict` on some of them passes
 *   it so they do not take the places of tools that can.
 * @returns The same list, in the same order, with the chosen tools marked.
 */
export const markStrictTools = (
  tools: TMCPItem[],
  eligible: (tool: TMCPItem) => boolean = () => true
): TMCPItem[] => {
  const candidates = tools
    .map((tool, index) => ({ index, size: propertyCount(tool), tool }))
    .filter(({ tool }) => eligible(tool) && isStrictSchema(tool.inputSchema))
    // by size, then by place in the list: `sort` is stable
    .sort((a, b) => a.size - b.size);

  const chosen = new Set<number>();
  let unions = 0;
  for (const { index, tool } of candidates) {
    if (chosen.size === MAX_STRICT_TOOLS) break;
    const own = countUnions(tool.inputSchema);
    if (unions + own > MAX_STRICT_UNIONS) continue;
    unions += own;
    chosen.add(index);
  }

  return tools.map((tool, index) =>
    chosen.has(index) ? { ...tool, strict: true } : tool
  );
};
