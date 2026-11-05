import type { TMCPItem } from "./mcp-item";

/**
 * Name of the built-in clarifying-question tool. The chat UI ships it with
 * every round (see {@link ASK_USER_TOOL_DEFINITION}) and, instead of running
 * anything, renders the call as a question card; the user's choices become
 * the tool result.
 *
 * snake_case and namespaced enough not to collide with an MCP server's own
 * tool — valid across every provider's tool-name pattern.
 */
export const ASK_USER_TOOL = "ask_user_question";

/** Most questions one call may carry; extra ones are dropped. */
export const ASK_USER_MAX_QUESTIONS = 4;

/** One answer the model offers in an {@link AskUserQuestion}. */
export type AskUserOption = {
  /** Short choice text shown on the button and returned as the answer. */
  label: string;
  /** Optional explanation of what picking this option leads to. */
  description?: string;
};

/** One clarifying question, as read from the tool call's arguments. */
export type AskUserQuestion = {
  question: string;
  options: AskUserOption[];
  /** Whether the user may pick several options. */
  multiSelect: boolean;
};

/** The user's answer to one {@link AskUserQuestion}. */
export type AskUserAnswer = {
  question: string;
  /** Picked option labels and/or the user's own text. */
  answer: string[];
};

/**
 * The result handed back to the model. Answered: one entry per question,
 * in the order asked. Skipped: a note telling the model not to guess.
 */
export type AskUserResult =
  { answers: AskUserAnswer[] } | { skipped: true; note: string };

// No `minItems` / `maxItems` / `additionalProperties`: Gemini and several
// OpenAI-compatible backends reject or ignore them, so the limits live in the
// descriptions, which every model reads — including the text-protocol path.
const QUESTION_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    question: {
      type: "string",
      description:
        "The question, in the same language as the conversation. Clear, specific, ending with a question mark.",
    },
    options: {
      type: "array",
      description:
        'From 2 to 4 distinct, concrete choices. Do not add an "Other" option — the user can always type their own answer.',
      items: {
        type: "object",
        properties: {
          label: {
            type: "string",
            description: "Short choice text, 1–5 words.",
          },
          description: {
            type: "string",
            description: "What happens if the user picks this option.",
          },
        },
        required: ["label"],
      },
    },
    multiSelect: {
      type: "boolean",
      description:
        "true when the choices are not mutually exclusive and the user may pick several. Defaults to false.",
    },
  },
  required: ["question", "options"],
};

const INPUT_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    questions: {
      type: "array",
      description: `From 1 to ${ASK_USER_MAX_QUESTIONS} questions, shown to the user together. Put every question you need right now into this one call.`,
      items: QUESTION_SCHEMA,
    },
  },
  required: ["questions"],
};

/**
 * Tool definition the chat UI appends to every round's tool list. Lives on
 * the client side on purpose: it reaches the engine as a caller-supplied
 * tool, so every provider sees it (natively, or through the text tool
 * protocol for models without tool calling), a server-side engine needs no
 * changes, and a headless consumer that cannot render the card simply does
 * not send it.
 */
export const ASK_USER_TOOL_DEFINITION: TMCPItem = {
  name: ASK_USER_TOOL,
  description: [
    "Ask the user clarifying questions with ready-made answer options, and wait for the answers before continuing.",
    "This is the only way to ask the user anything: whenever you need information or a decision from the user before you can do what they asked, call this tool instead of writing the questions in your reply.",
    "Typical cases: what kind of document or content to create, its topic, audience, length or style; which of several files or options to use; whether to edit an existing document in place or to work on a copy.",
    `Put all the questions you need into one call (up to ${ASK_USER_MAX_QUESTIONS}), each with 2–4 concrete options; the user can always type their own answer instead.`,
    "Do not use it when the request is already clear enough to act on, for things you can decide or look up yourself, or to ask permission to call other tools.",
    "The answers come back as the tool result.",
  ].join(" "),
  inputSchema: INPUT_SCHEMA,
};

/** Whether `toolName` is the built-in {@link ASK_USER_TOOL}. */
export const isAskUserTool = (toolName: string | null | undefined): boolean =>
  toolName === ASK_USER_TOOL;

const parseIfString = (value: unknown): unknown => {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
};

const readOption = (raw: unknown): AskUserOption | undefined => {
  // Weaker models sometimes send bare strings instead of `{ label }` objects.
  if (typeof raw === "string") {
    const label = raw.trim();
    return label ? { label } : undefined;
  }
  if (!raw || typeof raw !== "object") return undefined;
  const { label, description } = raw as Record<string, unknown>;
  if (typeof label !== "string" || !label.trim()) return undefined;
  return typeof description === "string" && description.trim()
    ? { label: label.trim(), description: description.trim() }
    : { label: label.trim() };
};

const readQuestion = (raw: unknown): AskUserQuestion | undefined => {
  if (typeof raw === "string") {
    const question = raw.trim();
    return question ? { question, options: [], multiSelect: false } : undefined;
  }
  if (!raw || typeof raw !== "object") return undefined;
  const record = raw as Record<string, unknown>;
  const question =
    typeof record.question === "string" ? record.question.trim() : "";
  if (!question) return undefined;

  const rawOptions = parseIfString(record.options);
  const options = Array.isArray(rawOptions)
    ? rawOptions
        .map(readOption)
        .filter((o): o is AskUserOption => o !== undefined)
    : [];
  const multiSelect =
    record.multiSelect === true || record.multiSelect === "true";
  return { question, options, multiSelect };
};

/**
 * Read the questions out of the tool call's arguments, tolerating the
 * shapes models actually produce: an `args` envelope, JSON-encoded arrays,
 * bare-string questions or options, a stringly `"true"`, and a single
 * question given at the top level instead of inside `questions`.
 *
 * @param args - Parsed tool-call arguments.
 * @returns Up to {@link ASK_USER_MAX_QUESTIONS} questions, or `undefined`
 *   when none has usable text. Zero options is allowed — the user can
 *   still type an answer.
 */
export function readAskUserQuestions(
  args: Record<string, unknown> | null | undefined
): AskUserQuestion[] | undefined {
  if (!args || typeof args !== "object") return undefined;
  const inner =
    args.args && typeof args.args === "object"
      ? (args.args as Record<string, unknown>)
      : args;

  const rawQuestions = parseIfString(inner.questions);
  const questions = (Array.isArray(rawQuestions) ? rawQuestions : [inner])
    .map(readQuestion)
    .filter((q): q is AskUserQuestion => q !== undefined)
    .slice(0, ASK_USER_MAX_QUESTIONS);
  return questions.length > 0 ? questions : undefined;
}

/**
 * {@link readAskUserQuestions} for a tool-call part: reads the parsed
 * `args` when present, else parses `argsText` (which may still be
 * streaming, and then yields `undefined`).
 */
export function readAskUserQuestionsFromCall(
  args: unknown,
  argsText: string | undefined
): AskUserQuestion[] | undefined {
  const parsed =
    args && typeof args === "object" && Object.keys(args).length > 0
      ? args
      : parseIfString(argsText ?? "");
  return parsed && typeof parsed === "object"
    ? readAskUserQuestions(parsed as Record<string, unknown>)
    : undefined;
}

/**
 * Build the tool result. Blank answers are dropped; when no question got
 * an answer (or `answers` is `null`) the result says the user closed the
 * questions — and tells the model not to ask them again, so a dismissed
 * panel cannot turn into a loop of the same questions.
 *
 * @param questions - The questions as shown, in order.
 * @param answers - The answers per question, aligned with `questions`.
 * @see AskUserResult
 */
export function buildAskUserResult(
  questions: AskUserQuestion[],
  answers: string[][] | null
): AskUserResult {
  const entries = questions.map((q, i) => ({
    question: q.question,
    answer: (answers?.[i] ?? []).map((a) => a.trim()).filter(Boolean),
  }));
  if (entries.some((e) => e.answer.length > 0)) return { answers: entries };
  return {
    skipped: true,
    note: "The user closed the questions without answering. Do not ask them again with this tool; continue without these answers where you can, or briefly say what you need and wait for the user's next message.",
  };
}

/**
 * Read a stored {@link AskUserResult} back, e.g. to show the answers on a
 * reopened thread. Accepts the JSON-string form some transports persist.
 *
 * @returns The result, or `undefined` when `result` is not one.
 */
export function readAskUserResult(result: unknown): AskUserResult | undefined {
  const value = parseIfString(result);
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  if (Array.isArray(record.answers)) {
    const answers = record.answers.flatMap((raw): AskUserAnswer[] => {
      // The first, single-question shape stored bare strings.
      if (typeof raw === "string") return [{ question: "", answer: [raw] }];
      if (!raw || typeof raw !== "object") return [];
      const { question, answer } = raw as Record<string, unknown>;
      return typeof question === "string" && Array.isArray(answer)
        ? [
            {
              question,
              answer: answer.filter((a): a is string => typeof a === "string"),
            },
          ]
        : [];
    });
    return { answers };
  }
  if (record.skipped === true) {
    return {
      skipped: true,
      note: typeof record.note === "string" ? record.note : "",
    };
  }
  return undefined;
}

/**
 * System-prompt section that makes the model ask through the tool rather
 * than in prose. The tool description alone loses to the chat default
 * ("if the intent is ambiguous, respond conversationally") and to models'
 * habit of listing questions in the reply, so the rule is stated where the
 * model weighs its behaviour, not only where it reads the tool schema.
 */
export const ASK_USER_PROMPT_SECTION = `## Clarifying questions
You have the ${ASK_USER_TOOL} tool, and it is the only way to ask the user something.
Whenever you need information or a decision from the user before you can do what they asked — for example what kind of document to create, its topic, audience or length, which file to work with, or whether to edit the original or work on a copy — call ${ASK_USER_TOOL} instead of writing the questions in your reply. This applies even when the request is ambiguous; ambiguity is exactly when to use it.
Put all the questions you need into one call, each with concrete answer options. Never list questions for the user in plain text and never end your reply with a question you could ask through the tool.
Do not ask when the request is already clear enough to act on, or when the user told you to decide yourself — then just proceed.`;
