import type { TMCPItem } from "./mcp-item";

/**
 * Name of the built-in clarifying-question tool. The chat UI ships it with
 * every round (see {@link ASK_USER_TOOL_DEFINITION}) and, instead of running
 * anything, asks through a question panel; the user's choices become
 * the tool result.
 *
 * snake_case and namespaced enough not to collide with an MCP server's own
 * tool — valid across every provider's tool-name pattern.
 */
export const ASK_USER_TOOL = "ask_user_question";

/**
 * Most questions one call may carry. A call with more is not shown: the
 * model gets an error result and asks again (see {@link askUserCallProblem}).
 */
export const ASK_USER_MAX_QUESTIONS = 4;

/** Most options one question may offer, on the same terms. */
export const ASK_USER_MAX_OPTIONS = 4;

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
 * What the user chose, one list per {@link AskUserQuestion} in the order
 * asked: the picked option labels and/or the user's own text. Functions
 * that take it also accept `null`, which means the user closed the
 * questions without answering.
 */
export type AskUserAnswers = string[][];

/**
 * The result written onto the call.
 *
 * - `answers`: one entry per question, in the order asked.
 * - `skipped`: the user closed the questions. The note tells the model not
 *   to guess and to wait for the user's next message. The chat does not
 *   resume the round on this result.
 * - `error`: the call could not be shown (no usable question, too many
 *   questions or options). The round resumes so the model can call again.
 */
export type AskUserResult =
  | { answers: AskUserAnswer[] }
  | { skipped: true; note: string }
  | { error: string };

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
      description: `From 2 to ${ASK_USER_MAX_OPTIONS} distinct, concrete choices. If you recommend one, put it first and add "(Recommended)" to its label. Do not add an "Other" option — the user can always type their own answer.`,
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
 * changes, and a headless consumer that cannot render the panel simply does
 * not send it.
 */
export const ASK_USER_TOOL_DEFINITION: TMCPItem = {
  name: ASK_USER_TOOL,
  description: [
    "Ask the user clarifying questions with ready-made answer options, and wait for the answers before continuing.",
    "Use it when you need information or a decision from the user before you can do what they asked: to gather their preferences or requirements, to clarify an ambiguous request, or to let them choose between approaches.",
    "Typical cases: what kind of document or content to create, its topic, audience, length or style; which of several files or options to use; whether to edit an existing document in place or to work on a copy.",
    `Put all the questions you need into one call (up to ${ASK_USER_MAX_QUESTIONS}), each with 2–${ASK_USER_MAX_OPTIONS} concrete options; the user can always type their own answer instead.`,
    "Do not use it when the request is already clear enough to act on, for things you can decide or look up yourself, or to ask permission to call other tools.",
    "The answers come back as the tool result. If the user closes the questions instead, stop and wait for their next message.",
  ].join(" "),
  inputSchema: INPUT_SCHEMA,
};

/** Whether `toolName` is the built-in {@link ASK_USER_TOOL}. */
export const isAskUserTool = (toolName: string | null | undefined): boolean =>
  toolName === ASK_USER_TOOL;

/**
 * Whether an entry of a round's tool list is the built-in tool itself. A
 * tool list holds MCP and host tools under their bare names next to their
 * `serverType`, so a server's own tool of the same name is told apart by
 * that field, which the built-in definition does not carry.
 *
 * @param tool - An entry of `actionArgs.tools`.
 */
export const isBuiltinAskUserTool = (
  tool: Pick<TMCPItem, "name" | "serverType">
): boolean => tool.name === ASK_USER_TOOL && !tool.serverType;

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
  // The label is both the row's identity and the answer sent back, so a
  // repeated label would select two rows at once and return one answer.
  // The first occurrence wins.
  const options: AskUserOption[] = [];
  if (Array.isArray(rawOptions)) {
    for (const option of rawOptions.map(readOption)) {
      if (option && !options.some((o) => o.label === option.label)) {
        options.push(option);
      }
    }
  }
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
 * Options with a repeated label are dropped. Nothing is cut to the limits:
 * {@link askUserCallProblem} reports a call that exceeds them.
 *
 * @param args - Parsed tool-call arguments.
 * @returns Every question with usable text, or `undefined` when there is
 *   none. Zero options is allowed — the user can still type an answer.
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
    .filter((q): q is AskUserQuestion => q !== undefined);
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
 * Why a call's questions cannot be shown, phrased for the model, or
 * `undefined` when they can. A call with no usable question, more than
 * {@link ASK_USER_MAX_QUESTIONS} questions, or a question with more than
 * {@link ASK_USER_MAX_OPTIONS} options is rejected as a whole rather than
 * cut down, so the model never acts on answers to questions the user did
 * not see.
 *
 * @param questions - What {@link readAskUserQuestions} read off the call.
 * @see buildAskUserErrorResult
 */
export function askUserCallProblem(
  questions: AskUserQuestion[] | undefined
): string | undefined {
  if (!questions || questions.length === 0) {
    return `The call carried no question. Send "questions": an array of 1 to ${ASK_USER_MAX_QUESTIONS} objects, each with "question" and "options".`;
  }
  if (questions.length > ASK_USER_MAX_QUESTIONS) {
    return `The call carried ${questions.length} questions; at most ${ASK_USER_MAX_QUESTIONS} fit in one call. Ask the most important ones now and the rest later if you still need them.`;
  }
  const crowded = questions.find(
    (q) => q.options.length > ASK_USER_MAX_OPTIONS
  );
  if (crowded) {
    return `The question "${crowded.question}" has ${crowded.options.length} options; give at most ${ASK_USER_MAX_OPTIONS}.`;
  }
  return undefined;
}

/**
 * The result for a call that could not be shown. The round resumes with
 * it, so the model can correct the call.
 *
 * @param problem - What {@link askUserCallProblem} reported.
 */
export function buildAskUserErrorResult(problem: string): AskUserResult {
  return { error: `The questions were not shown to the user. ${problem}` };
}

/**
 * Build the tool result. Blank answers are dropped. When no question got
 * an answer (or `answers` is `null`), the result says the user closed the
 * questions. Its note tells the model not to guess and to wait for the
 * user's next message. Asking again later is not forbidden, because the
 * next message may still leave things unclear.
 *
 * @param questions - The questions as shown, in order.
 * @param answers - The answers per question, aligned with `questions`;
 *   `null` when the user closed the questions.
 * @see AskUserResult
 */
export function buildAskUserResult(
  questions: AskUserQuestion[],
  answers: AskUserAnswers | null
): AskUserResult {
  const entries = questions.map((q, i) => ({
    question: q.question,
    answer: (answers?.[i] ?? []).map((a) => a.trim()).filter(Boolean),
  }));
  if (entries.some((e) => e.answer.length > 0)) return { answers: entries };
  return {
    skipped: true,
    note: "The user closed the questions without answering. Do not assume answers. Stop here and wait for the user's next message.",
  };
}

/** Whether `result` is the "closed without answering" result. */
export const isAskUserSkipped = (result: AskUserResult): boolean =>
  "skipped" in result;

/**
 * Read a stored `ask_user_question` result back, for drawing it in the
 * thread. Accepts the object as written or its JSON text, since a host's
 * storage may keep a tool result as a string.
 *
 * @returns The result, or `undefined` while the call has none or when
 *   the result has none of the {@link AskUserResult} shapes.
 */
export function readAskUserResult(result: unknown): AskUserResult | undefined {
  const value = parseIfString(result);
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  if (Array.isArray(record.answers)) {
    const answers = record.answers
      .map((entry): AskUserAnswer | undefined => {
        if (!entry || typeof entry !== "object") return undefined;
        const { question, answer } = entry as Record<string, unknown>;
        if (typeof question !== "string" || !Array.isArray(answer)) {
          return undefined;
        }
        return {
          question,
          answer: answer.filter((a): a is string => typeof a === "string"),
        };
      })
      .filter((a): a is AskUserAnswer => a !== undefined);
    return { answers };
  }
  if (record.skipped === true) {
    return {
      skipped: true,
      note: typeof record.note === "string" ? record.note : "",
    };
  }
  if (typeof record.error === "string") return { error: record.error };
  return undefined;
}
