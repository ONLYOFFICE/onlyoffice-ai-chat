import type { TMCPItem } from "./mcp-item";

/**
 * Whether a JSON Schema already has the shape a provider's strict mode
 * needs: every object closed (`additionalProperties: false`) with all its
 * properties required, all the way down. Such a schema loses nothing
 * under strict; any other one would (an optional argument would become
 * mandatory, an open map would lose its keys), so it is left as it is.
 */
export function isStrictSchema(schema: unknown): boolean {
  if (!schema || typeof schema !== "object") return true;
  const s = schema as Record<string, unknown>;
  for (const key of ["anyOf", "oneOf", "allOf"]) {
    const list = s[key];
    if (Array.isArray(list) && !list.every(isStrictSchema)) return false;
  }
  if (s.items !== undefined && !isStrictSchema(s.items)) return false;
  const isObject = s.type === "object" || s.properties !== undefined;
  if (!isObject) return true;
  if (s.additionalProperties !== false) return false;
  const properties = (s.properties ?? {}) as Record<string, unknown>;
  const required = Array.isArray(s.required) ? s.required : [];
  return Object.entries(properties).every(
    ([name, sub]) => required.includes(name) && isStrictSchema(sub)
  );
}

/**
 * Mark the tools whose schema is already strict-shaped with
 * `strict: true`. Non-mutating: the tool list is shared and cached.
 */
export const markStrictTools = (tools: TMCPItem[]): TMCPItem[] =>
  tools.map((tool) =>
    isStrictSchema(tool.inputSchema) ? { ...tool, strict: true } : tool
  );
