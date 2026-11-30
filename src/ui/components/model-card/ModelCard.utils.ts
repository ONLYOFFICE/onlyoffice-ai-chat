const DAY_MS = 86_400_000;

const startOfDay = (ts: number): number => {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

const monthsBetween = (from: Date, to: Date): number =>
  (to.getFullYear() - from.getFullYear()) * 12 +
  (to.getMonth() - from.getMonth());

/**
 * How long ago a model was added, as a model card shows it: "Today",
 * "Yesterday", "3 days ago", "Last week", "2 weeks ago", "Last month",
 * "Last year"... The words come from `Intl.RelativeTimeFormat` in
 * `locale`, so every interface language gets them without translation
 * keys; the first letter is raised, as the label starts a line.
 *
 * Days are counted between calendar days, not 24-hour spans: a model
 * added late last night is "Yesterday" this morning.
 *
 * @param createdAt - When the model was added (ms since epoch).
 * @param now - The current time (ms since epoch).
 * @param locale - The interface language.
 * @returns The label, or `null` when there is no date to show (missing,
 *   not past the epoch, in the future) or the runtime cannot format it.
 */
export const formatAddedAgo = (
  createdAt: number | undefined,
  now: number,
  locale: string
): string | null => {
  if (typeof createdAt !== "number" || createdAt <= 0 || createdAt > now) {
    return null;
  }

  let rtf: Intl.RelativeTimeFormat;
  try {
    rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  } catch {
    return null;
  }

  // Rounded: a day across a daylight-saving switch is 23 or 25 hours long.
  const days = Math.round((startOfDay(now) - startOfDay(createdAt)) / DAY_MS);
  let text: string;
  if (days < 7) {
    text = rtf.format(-days, "day");
  } else if (days < 30) {
    text = rtf.format(-Math.floor(days / 7), "week");
  } else {
    const months = Math.max(
      1,
      monthsBetween(new Date(createdAt), new Date(now))
    );
    text =
      months < 12
        ? rtf.format(-months, "month")
        : rtf.format(-Math.floor(months / 12), "year");
  }

  return text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);
};

/**
 * The full date and time a model was added, for the tooltip of its
 * "added" label.
 *
 * @param createdAt - When the model was added (ms since epoch).
 * @param locale - The interface language.
 * @returns The formatted date, or `null` when the runtime cannot format it.
 */
export const formatAddedDate = (
  createdAt: number,
  locale: string
): string | null => {
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(createdAt);
  } catch {
    return null;
  }
};
