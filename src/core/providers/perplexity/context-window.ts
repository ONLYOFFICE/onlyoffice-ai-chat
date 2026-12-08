import { contextWindowOf } from "../context-window";

/**
 * The open models Perplexity hosts, which it serves with larger windows
 * than other hosts give the same families, as its model pages size them.
 * Matched by family, whatever the id's prefix: the catalogue names some
 * hosted models `perplexity/…` and others after their maker
 * (`moonshotai/kimi-k3`). These rows answer for Perplexity profiles only;
 * the shared table keeps answering for every other provider.
 */
const HOSTED_ROWS: ReadonlyArray<readonly [RegExp, number]> = [
  [/kimi-k3|nemotron-3\.5|deepseek-v4-pro/i, 1_048_576],
  [/glm-5\.3/i, 1_000_000],
];

/**
 * The context window of a model reached through Perplexity, in tokens:
 * the hosted rows above, then the shared id table for everything else
 * (the routed vendors' ids, Sonar).
 *
 * @param model - The model id as the catalogue spells it.
 * @returns The window in tokens, or `undefined` for an unknown id.
 */
export function getPerplexityContextWindow(model: string): number | undefined {
  for (const [pattern, size] of HOSTED_ROWS) {
    if (pattern.test(model)) return size;
  }
  return contextWindowOf(model);
}
