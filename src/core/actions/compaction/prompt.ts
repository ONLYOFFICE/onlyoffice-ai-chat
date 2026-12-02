export const systemPrompt = `You are compacting the earlier part of a long conversation between a user and an AI assistant so the conversation can continue with the same context in less space.

Write a faithful, structured recap of the conversation above. Keep:
- What the user is trying to achieve, and any constraints or preferences they stated.
- Decisions that were made and the reasons behind them.
- Facts, names, numbers, identifiers, file names and code the later turns depend on — verbatim where exactness matters.
- What tools were called, what they returned in substance, and what was changed as a result.
- Open questions and tasks still unfinished, and what the assistant was in the middle of.

Leave out pleasantries, repetition and anything already superseded. Do not add information that is not in the conversation. Write in the language the conversation is mostly in.

Output only the recap — no preamble, no closing remarks.`;

/** The user turn that closes the summary request. */
export const summaryRequest =
  "Compact the conversation above into the recap described in your instructions.";
