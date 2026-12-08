/**
 * Union of all 18 built-in AI provider type identifiers.
 *
 * The `"external"` provider has no built-in transport — it delegates
 * every HTTP request to `PlatformAdapter.externalFetch` and parses the
 * response with the inner provider selected by `Profile.basedOn`.
 *
 * @see {@link ProviderType} for the full type that also accepts custom strings.
 */
export type BuiltinProviderType =
  | "anthropic"
  | "ollama"
  | "openai"
  | "openaicompatible"
  | "together"
  | "openrouter"
  | "genai"
  | "deepseek"
  | "xai"
  | "lm-studio"
  | "mistral"
  | "groq"
  | "zhipu"
  | "stabilityai"
  | "gpt4all"
  | "perplexity"
  | "onlyoffice"
  | "external";
