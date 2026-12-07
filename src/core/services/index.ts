export type { HttpMethod, RouteSpec } from "./types";

export { AttachmentsEngine, DEFAULT_ATTACHMENTS_ROUTES } from "./attachments";
export type {
  AttachmentsEngineDeps,
  AttachmentsEngineMethod,
} from "./attachments";

export {
  AIEngine,
  DEFAULT_AI_ROUTES,
  DEFAULT_COMPACTION,
  DEFAULT_PERSIST_INTERVAL_MS,
  MIN_PERSIST_INTERVAL_MS,
  REPLY_VERSIONS_KEY,
  getReplyVersionPosition,
  getReplyVersions,
  resolveCompactionOptions,
  selectReplyVersion,
  toChatError,
  toOpenAIChatCompletionStream,
} from "./ai";
export type {
  AIEngineDeps,
  AIEngineMethod,
  ApproveToolCallInput,
  ChatErrorPayload,
  ChatEvent,
  CompactionOptions,
  DenyToolCallInput,
  PendingToolCallData,
  OpenAIChatCompletionChunk,
  OpenAIChoiceDelta,
  OpenAIChunkChoice,
  OpenAIFinishReason,
  OpenAIStreamChunk,
  OpenAIStreamError,
  OpenAIToolCallDelta,
  RegenerateStreamInput,
  ReplyVersion,
  ReplyVersionsCustom,
  ReplyVersionsView,
  SendCustomInput,
  SendInput,
  SendResult,
  SeedCall,
  SendStreamInput,
  ToOpenAIStreamOptions,
  ToolCallData,
} from "./ai";

// The built-in `ask_user_question` tool. The engine strips it on
// `disableAskUserTool`; a headless host offers it and answers the paused
// call with these, without the root entry and the React it pulls in.
export {
  ASK_USER_MAX_OPTIONS,
  ASK_USER_MAX_QUESTIONS,
  ASK_USER_TOOL,
  ASK_USER_TOOL_DEFINITION,
  askUserCallProblem,
  buildAskUserErrorResult,
  buildAskUserResult,
  isAskUserSkipped,
  isAskUserTool,
  readAskUserQuestions,
  readAskUserQuestionsFromCall,
  readAskUserResult,
} from "../../shared/ask-user";
export type {
  AskUserAnswer,
  AskUserAnswers,
  AskUserOption,
  AskUserQuestion,
  AskUserResult,
} from "../../shared/ask-user";

export { DEFAULT_PROFILES_ROUTES, ProfilesEngine } from "./profiles";
export type {
  CreateProfileInput,
  ProfileMutationResult,
  ProfilesEngineDeps,
  ProfilesEngineMethod,
} from "./profiles";

export {
  ACTION_REQUIREMENTS,
  AssignmentsEngine,
  DEFAULT_ASSIGNMENTS_ROUTES,
  defaultCanServe,
  meetsRequirements,
} from "./assignments";
export type {
  AssignmentMutationResult,
  AssignmentsEngineDeps,
  AssignmentsEngineMethod,
  BulkAssignmentResult,
  ResolvedAssignment,
} from "./assignments";

export { DEFAULT_THREADS_ROUTES, ThreadsEngine } from "./threads";
export type {
  OpenOrCreateInput,
  OpenOrCreateResult,
  ThreadsEngineDeps,
  ThreadsEngineMethod,
} from "./threads";

export {
  composeToolsAdapters,
  DEFAULT_TOOLS_ROUTES,
  SystemToolsSource,
  ToolsEngine,
} from "./tools";
export type {
  FetchLike,
  McpHttpServerConfig,
  McpTransportConfig,
  ServersResolver,
  ToolsBulkResult,
  ToolsEngineDeps,
  ToolsEngineMethod,
  ToolsMutationResult,
  TSystemToolsListing,
} from "./tools";

export { DEFAULT_PROMPTS_ROUTES, PromptsEngine } from "./prompts";
export type {
  CreatePromptInput,
  FolderMutationResult,
  ImportError,
  ImportMode,
  ImportResult,
  PromptBundle,
  PromptMutationResult,
  PromptsEngineDeps,
  PromptsEngineMethod,
} from "./prompts";

export { DEFAULT_WEB_SEARCH_ROUTES, WebSearchEngine } from "./web-search";
export type {
  WebSearchEngineDeps,
  WebSearchEngineMethod,
  WebSearchMutationResult,
} from "./web-search";

export {
  DEFAULT_PREFERENCES,
  DEFAULT_PREFERENCES_ROUTES,
  PreferencesEngine,
} from "./preferences";
export type {
  PreferenceDefaults,
  PreferencesEngineDeps,
  PreferencesEngineMethod,
} from "./preferences";

export {
  ContextEngine,
  DEFAULT_CONTEXT_ROUTES,
  READ_SKILL_TOOL,
  SKILLS_TYPE,
  callSkillsTool,
  formatSkillsIndex,
  getSkillsTools,
  resolveRoomSkills,
  withSkillsIndex,
} from "./context";
export type {
  ContextEngineDeps,
  ContextEngineMethod,
  ResolvedRoomSkills,
} from "./context";
