/**
 * Hover-reveal for the action bar under a chat message.
 *
 * The message root carries `MESSAGE_HOVER_GROUP_CLASS`; the bar carries
 * `HIDDEN_UNTIL_HOVER_CLASS` and fades in while the pointer is anywhere over
 * the message — its text or the bar itself, which sits inside the same root.
 * The bar is hidden with opacity only, so it keeps its height and nothing
 * below it shifts when it appears.
 *
 * It also stays visible while a button in it has keyboard focus, and always
 * on a touch device, where there is no hover to reveal it.
 */
export const MESSAGE_HOVER_GROUP_CLASS = "group/message";

export const HIDDEN_UNTIL_HOVER_CLASS =
  "opacity-0 transition-opacity pointer-coarse:opacity-100 group-hover/message:opacity-100 has-[:focus-visible]:opacity-100";
