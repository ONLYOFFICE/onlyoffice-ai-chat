/**
 * SDK-free table of context-window sizes by model id, in tokens.
 *
 * The catalogue is the first source (`Model.contextWindow`, copied onto the
 * profile at save time); this table answers for providers whose catalogue
 * carries no size — OpenAI, Anthropic, Google, Mistral, the local servers —
 * and for profiles saved before the field existed. Ids are matched by
 * pattern so the OpenRouter / ONLYOFFICE `vendor/model` spelling and the
 * vendor's own id land on the same row.
 *
 * Sizes are the documented input windows; a model that shipped with several
 * tiers gets the smallest one, so the compaction threshold errs on the
 * early side rather than on an overflow. Unknown ids answer `undefined`
 * and the caller falls back to its own default.
 */
const ROWS: ReadonlyArray<readonly [RegExp, number]> = [
  // Anthropic — every Claude since 3 has a 200k window; the 1M tier is a
  // per-request beta, not the default.
  [/claude-/i, 200_000],
  // OpenAI — GPT-5's 400k is input and output together; the input cap is
  // 272k. The ChatGPT snapshot (`gpt-5-chat-latest`) has a 128k window.
  [/gpt-5(?:\.\d+)?-chat/i, 128_000],
  [/gpt-5/i, 272_000],
  [/gpt-4\.1/i, 1_000_000],
  [/gpt-4o|chatgpt-4o|gpt-4-turbo|o[1-9](?:-|$)/i, 128_000],
  [/gpt-4(?![\d.])/i, 8_192],
  [/gpt-3\.5/i, 16_385],
  // Google
  [/gemini-(?:1\.5|2|2\.5|3)/i, 1_000_000],
  // Gemma 3 ships with 32k (1B) and 128k (larger sizes); earlier Gemmas 8k.
  [/gemma-?3/i, 32_768],
  [/gemma/i, 8_192],
  // xAI
  [/grok-4/i, 256_000],
  [/grok-3/i, 131_072],
  // DeepSeek
  [/deepseek/i, 128_000],
  // Mistral
  [
    /mistral-large|mistral-medium|mistral-small|magistral|codestral|devstral|ministral|pixtral/i,
    128_000,
  ],
  [/mixtral-8x22b/i, 65_536],
  [/mixtral|open-mistral-7b|mistral-7b/i, 32_768],
  // Zhipu
  [/glm-4\.5|glm-4\.6|glm-5/i, 128_000],
  [/glm-4/i, 128_000],
  // Perplexity's own search models. The larger windows Perplexity gives
  // the open models it hosts are its own rows (`perplexity/context-window.ts`).
  [/(?:^|\/)sonar-pro(?:-|$)/i, 200_000],
  [/(?:^|\/)sonar(?:-|$)/i, 128_000],
  // Meta, Qwen, Moonshot and the other open models usually served by
  // OpenRouter, Together, Groq, Ollama and LM Studio.
  // Llama 4 is served at about 128k by the hosted providers, whatever the
  // nominal window.
  [/llama-?4/i, 128_000],
  [/llama-?3\.[123]/i, 128_000],
  [/llama-?3(?![\d.])/i, 8_192],
  [/qwen3|qwen-3|qwen2\.5|qwen-2\.5|qwq/i, 128_000],
  [/kimi-k2|moonshot/i, 128_000],
  [/minimax/i, 196_608],
  [/phi-4/i, 16_384],
  [/phi-3/i, 4_096],
  [/command-r|command-a/i, 128_000],
];

/**
 * The context window of a model by its id, in tokens — `undefined` when the
 * id is not in the table. Works on bare vendor ids (`gpt-4o`) and on
 * gateway-spelled ones (`openai/gpt-4o`).
 *
 * @param model - The model id as the provider spells it.
 * @returns The input window in tokens, or `undefined` for an unknown id.
 */
export function contextWindowOf(model: string): number | undefined {
  for (const [pattern, size] of ROWS) {
    if (pattern.test(model)) return size;
  }
  return undefined;
}
