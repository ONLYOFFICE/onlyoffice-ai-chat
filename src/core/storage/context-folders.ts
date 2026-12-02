/**
 * A room the user can pull into the conversation as context. `id` is the
 * host's own identifier — the widget only passes it back, never parses it.
 */
export type ContextRoom = {
  id: string;
  name: string;
  /** Where the folder sits, as the host shows it ("My documents / Reports"): a folder's pill names it in full. */
  path?: string;
  /**
   * Whether a connected data source is a room or a folder, for a host that
   * tells them apart: the composer draws its icon and words its remove
   * control by it. Optional - an entry without one (saved before the field
   * existed, or from a host that does not say) is drawn as a folder.
   */
  kind?: ContextRoomKind;
};

/** What a {@link ContextRoom} connected as a data source is. */
export type ContextRoomKind = "room" | "folder";

/**
 * One cloud account's rooms, as listed in the composer's settings menu. `cloud`
 * is the account label the host wants shown as the group heading.
 */
export type ContextFolder = {
  cloud: string;
  rooms: ContextRoom[];
};

/**
 * A skill configured inside a room — an Agent Skills Markdown file the host
 * makes available to the model once the room is connected. This is the
 * file's frontmatter only: `name` and `description` go into the model's
 * skill index, the body is read on demand through
 * `StorageAdapter.getRoomSkill`. `id` is the host's own identifier and is
 * only ever passed back.
 */
export type RoomSkill = {
  id: string;
  name: string;
  description: string;
};

/** A skill together with the connected room it was read from. */
export type ConnectedRoomSkill = RoomSkill & {
  cloud: string;
  roomId: string;
};

/**
 * One room a round runs with as context, as the composer sends them in
 * `ActionArgs.contextRooms`: the cloud and room id from `getContextFolders`,
 * plus the skills the round may use — the frontmatter the clouds store read
 * once through `getRoomSkills` when the room was connected, minus the ones
 * the user switched off. The engine builds the skill index and the
 * `read_skill` tool from this list without another read; only a skill's
 * body is fetched on demand, through `getRoomSkill`.
 */
export type ContextRoomRef = {
  cloud: string;
  id: string;
  skills?: RoomSkill[];
};

/**
 * One knowledge base a round searches, as the composer sends them in
 * `ActionArgs.knowledgeRooms`: the cloud and room id from
 * `getKnowledgeFolders`. The widget only passes them back; the host scopes
 * its knowledge search to those rooms.
 */
export type KnowledgeRoomRef = {
  cloud: string;
  id: string;
};

/**
 * A folder connected as the round's context — any folder of the cloud, not
 * only a room — as `ActionArgs.folderContext` carries it: the reference only.
 * The host reads it off the request and decides what the folder contributes.
 */
export type FolderContextRef = {
  cloud: string;
  id: string;
};
