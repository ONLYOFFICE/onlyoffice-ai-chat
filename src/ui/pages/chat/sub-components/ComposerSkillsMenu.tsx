import { useComposer, useComposerRuntime } from "@assistant-ui/react";
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  Dispatch,
  MouseEvent as ReactMouseEvent,
  ReactNode,
  RefObject,
  SetStateAction,
} from "react";
import type { ConnectedRoomSkill } from "../../../../core/storage";
import { Icon } from "../../../components/icon";
import type { IconName } from "../../../providers/ImagesProvider";
import { skillLabel } from "../../../components/markdown/skill-refs";
import { Tooltip, TooltipTrigger } from "../../../components/tooltip";
import { useComponents } from "../../../providers/ComponentsProvider";
import { useI18n } from "../../../providers/LocalesProvider";
import { useStores } from "../../../store/context";
import {
  FOLDER_CONTEXTS_LIMIT,
  type SelectedContextFolder,
} from "../../../store/create-clouds-store";
import { useWidgetConfig } from "../../../../widget-config";

// The colour of the header and the hint. Set inline, not as a
// `text-[var(--text-tertiary)]` class: DocSpace restyles every element whose
// class names `--text-tertiary` as a 10px caption (meant for the disclaimer
// under the composer), which would shrink these.
const TERTIARY_TEXT = { color: "var(--text-tertiary)" } as const;

// The word being typed at the end of the draft, when it is a slash
// command: "/" opens the list, "/rep" filters it, and the next space closes
// it. It may follow anything, after a space - "/gollum /rep" asks for a
// second skill - but not glue onto a word, so "and/or" opens nothing.
const SLASH_QUERY = /(?:^|\s)\/(\S*)$/;
const SLASH_WORD = /(^|\s)\/\S*$/;
// A skill already called in the draft: "/name" as a word of its own.
const CALLED_SKILL = /(?:^|\s)\/(\S+)(?=\s)/g;

/**
 * The query a draft asks the skills list for, or `null` when the draft does
 * not open it.
 */
export function getSlashQuery(text: string): string | null {
  const match = SLASH_QUERY.exec(text);
  return match ? match[1] : null;
}

/**
 * The names of the skills the draft already calls - every "/name" followed
 * by a space, so not the one still being typed.
 */
export function getCalledSkillNames(text: string): Set<string> {
  return new Set(Array.from(text.matchAll(CALLED_SKILL), (match) => match[1]));
}

/**
 * The draft once a skill is picked: the "/query" being typed at its end
 * becomes the skill's command, and whatever came before it - the request so
 * far, other skills - stays.
 */
export function applySkillPick(text: string, name: string): string {
  return text.replace(
    SLASH_WORD,
    (_word, lead: string) => lead + skillCommand(name)
  );
}

/**
 * The draft without a skill it calls: every "/name " goes, the rest - other
 * skills, the request, the "/query" being typed at its end - stays.
 */
export function removeSkillCall(text: string, name: string): string {
  const call = new RegExp(
    `(^|\\s)/${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s`
  );
  let draft = text;
  // One at a time: a call's trailing space is the next one's leading space.
  while (call.test(draft)) draft = draft.replace(call, "$1");
  return draft;
}

/**
 * The draft without the last call of a skill: one "/name " goes, earlier
 * calls of the same name stay - they belong to other skills named alike.
 */
export function removeLastSkillCall(text: string, name: string): string {
  const call = new RegExp(
    `(^|\\s)/${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s`,
    "g"
  );
  const last = Array.from(text.matchAll(call)).at(-1);
  if (!last) return text;
  const start = last.index + last[1].length;
  return text.slice(0, start) + text.slice(last.index + last[0].length);
}

/**
 * Which skills the draft calls, by id. The draft holds only names, and two
 * skills may share one, so the ids picked in the menu tell them apart: of
 * the skills with a called name the picked ones are it, and when none was
 * picked (the name was typed, or recalled from history) the first one is.
 */
export function getCalledSkillIds(
  skills: ConnectedRoomSkill[],
  calledNames: Set<string>,
  pickedIds: string[]
): Set<string> {
  const ids = new Set<string>();
  for (const name of calledNames) {
    const named = skills.filter((skill) => skill.name === name);
    const picked = named.filter((skill) => pickedIds.includes(skill.id));
    for (const skill of picked.length > 0 ? picked : named.slice(0, 1))
      ids.add(skill.id);
  }
  return ids;
}

/**
 * The skills the chat runs with — every skill of the connected rooms except
 * the ones switched off — that match the query by name or description.
 */
export function filterChatSkills(
  skills: ConnectedRoomSkill[],
  disabledIds: string[],
  query: string
): ConnectedRoomSkill[] {
  const disabled = new Set(disabledIds);
  const needle = query.toLowerCase();
  return skills.filter(
    (skill) =>
      !disabled.has(skill.id) &&
      (needle === "" ||
        skill.name.toLowerCase().includes(needle) ||
        skillLabel(skill.name).toLowerCase().includes(needle) ||
        skill.description.toLowerCase().includes(needle))
  );
}

/**
 * The draft a picked skill leaves in the composer: the skill called by name,
 * then a space for the request. It goes to the model as typed — the model
 * already has the skill index and `read_skill`, so naming the skill is
 * enough for it to read and follow that skill.
 */
export function skillCommand(name: string): string {
  return `/${name} `;
}

/** The skills of one connected room - a skill set - as the menu lists them. */
export type SkillSetGroup = {
  key: string;
  cloud: string;
  roomId: string;
  skills: ConnectedRoomSkill[];
};

/** Groups skills by the room they were read from, in the order they come. */
export function groupSkillsBySet(
  skills: ConnectedRoomSkill[]
): SkillSetGroup[] {
  const groups = new Map<string, SkillSetGroup>();
  for (const skill of skills) {
    const key = `${skill.cloud}:${skill.roomId}`;
    let group = groups.get(key);
    if (!group) {
      group = { key, cloud: skill.cloud, roomId: skill.roomId, skills: [] };
      groups.set(key, group);
    }
    group.skills.push(skill);
  }
  return [...groups.values()];
}

const ROW_TEXT =
  "text-[length:var(--chat-skills-menu-font-size,13px)] leading-[var(--chat-skills-menu-line-height,20px)]";
const ROW_BOX =
  "flex h-[var(--chat-skills-menu-item-height,32px)] min-w-0 cursor-pointer items-center gap-[8px] pe-[var(--chat-skills-menu-padding-x,12px)]";
// A connected source's row: it lists the source and picks nothing.
const SOURCE_ROW_BOX =
  "flex h-[var(--chat-skills-menu-item-height,32px)] min-w-0 items-center gap-[8px] pe-[var(--chat-skills-menu-padding-x,12px)]";
const REMOVE_BUTTON =
  "flex size-[20px] shrink-0 cursor-pointer items-center justify-center rounded-[3px] border-0 bg-transparent p-0 text-[var(--icon-gray-secondary)] hover:text-[var(--drop-down-menu-item-color)] [&_svg_path]:fill-current";
const MANAGE_ROW = `${ROW_BOX} ${ROW_TEXT} w-full border-0 bg-transparent ps-[var(--chat-skills-menu-padding-x,12px)] text-start text-[var(--chat-skill-ref-color,var(--text-link))] hover:bg-[var(--drop-down-menu-item-hover-color)]`;

/**
 * A connected knowledge base or data source, as the menu lists it. A row
 * may carry its own icon and remove label (a room among folders); without
 * them it takes the section's.
 */
type SourceRow = {
  key: string;
  name: string;
  icon?: IconName;
  removeLabel?: string;
  onRemove?: () => void;
};

type SourcesSectionProps = {
  kind: "knowledge" | "data-sources";
  title: string;
  /** What the assistant does with the sources of the section. */
  hint: string;
  icon: IconName;
  rows: SourceRow[];
  removeLabel: string;
  manageLabel: string;
  onManage?: () => void;
  keepFocus: (e: ReactMouseEvent) => void;
};

/**
 * A section of the slash menu below the skills: a divider, a caption with
 * the line saying what the sources are for, the connected sources - each with a bin that disconnects it - and a row that
 * opens the host's picker. The rows are not options: the arrows walk the
 * skills only.
 */
const SourcesSection = ({
  kind,
  title,
  hint,
  icon,
  rows,
  removeLabel,
  manageLabel,
  onManage,
  keepFocus,
}: SourcesSectionProps) => (
  <div
    role="group"
    aria-label={title}
    data-testid={`composer-skills-menu-${kind}`}
  >
    <div
      role="separator"
      className="my-[var(--chat-skills-menu-padding-y,8px)] h-px bg-[var(--drop-down-menu-border-color)]"
    />
    <SourceListHeader
      title={title}
      hint={hint}
      testId={`composer-skills-menu-${kind}`}
    />
    {rows.map((row) => (
      <div
        key={row.key}
        data-testid={`composer-skills-menu-${kind}-item`}
        className={`${SOURCE_ROW_BOX} ${ROW_TEXT} ps-[var(--chat-skills-menu-padding-x,12px)] text-[var(--drop-down-menu-item-color)] hover:bg-[var(--drop-down-menu-item-hover-color)]`}
        onMouseDown={keepFocus}
      >
        <Icon
          name={row.icon ?? icon}
          size={16}
          color="var(--icon-gray-secondary)"
          className="shrink-0"
        />
        <span className="min-w-0 flex-1 truncate" title={row.name}>
          {row.name}
        </span>
        {row.onRemove ? (
          <button
            type="button"
            data-testid={`composer-skills-menu-${kind}-remove`}
            aria-label={`${row.removeLabel ?? removeLabel}: ${row.name}`}
            title={row.removeLabel ?? removeLabel}
            className={REMOVE_BUTTON}
            onMouseDown={keepFocus}
            onClick={row.onRemove}
          >
            <Icon name="btn-remove" size={16} />
          </button>
        ) : null}
      </div>
    ))}
    {onManage ? (
      <button
        type="button"
        data-testid={`composer-skills-menu-${kind}-manage`}
        className={MANAGE_ROW}
        onMouseDown={keepFocus}
        // The list stays open under the picker, as it does for the skills.
        onClick={() => onManage()}
      >
        <Icon
          name="btn-gear"
          size={16}
          color="var(--chat-skill-ref-color,var(--text-link))"
          className="shrink-0"
        />
        <span className="min-w-0 flex-1 truncate">{manageLabel}</span>
      </button>
    ) : null}
  </div>
);

/**
 * The draft with a skill's call added from the "+" menu's list: a "/query"
 * being typed at its end becomes the call, as in the slash menu; otherwise
 * the call goes at the end, after a space.
 */
export function appendSkillCall(text: string, name: string): string {
  if (getSlashQuery(text) !== null) return applySkillPick(text, name);
  const lead = text === "" || /\s$/.test(text) ? "" : " ";
  return text + lead + skillCommand(name);
}

/**
 * The skill set groups a list shows: every connected set in the order it was
 * connected, its skills under it - a set with no skill is a group with no
 * rows - then the skills of a set the store no longer lists. While a query
 * filters the list (`filtering`) only the sets with a match are left.
 */
export function buildSkillSetGroups(
  connected: SelectedContextFolder[],
  skills: ConnectedRoomSkill[],
  filtering: boolean
): SkillSetGroup[] {
  const read = new Map(groupSkillsBySet(skills).map((g) => [g.key, g]));
  const groups: SkillSetGroup[] = [];
  for (const { cloud, room } of connected) {
    const key = `${cloud}:${room.id}`;
    const group = read.get(key);
    read.delete(key);
    if (group) groups.push(group);
    else if (!filtering)
      groups.push({ key, cloud, roomId: room.id, skills: [] });
  }
  return [...groups, ...read.values()];
}

type SkillPicks = {
  pickedIds: string[];
  setPickedIds: Dispatch<SetStateAction<string[]>>;
};

const SkillPicksContext = createContext<SkillPicks | null>(null);

/**
 * Holds the ids of the skills picked in the slash menu and in the "+" menu's
 * list, so both tick the same one of several skills named alike. The
 * composer provides it; a list outside it keeps its own.
 */
export const SkillPicksProvider = ({ children }: { children: ReactNode }) => {
  const [pickedIds, setPickedIds] = useState<string[]>([]);
  const value = useMemo(() => ({ pickedIds, setPickedIds }), [pickedIds]);
  return (
    <SkillPicksContext.Provider value={value}>
      {children}
    </SkillPicksContext.Provider>
  );
};

const useSkillPicks = (): SkillPicks => {
  const shared = useContext(SkillPicksContext);
  const [pickedIds, setPickedIds] = useState<string[]>([]);
  return shared ?? { pickedIds, setPickedIds };
};

type SkillListOptions = {
  /** What is typed after the slash; `""` lists everything. */
  query: string;
  /** The draft. */
  text: string;
  /** The draft with a call of `name` added. */
  addCall: (text: string, name: string) => string;
  /** Takes the draft a pick or a set's removal leaves. */
  onDraft: (draft: string) => void;
};

/**
 * What both lists of skills share: the groups, the ticks, a pick that adds a
 * call or takes it out, a set's removal (absent with
 * `hideContextRoomDisconnect`) and the folding.
 */
function useSkillList({ query, text, addCall, onDraft }: SkillListOptions) {
  const { onDisconnectContextRoom, hideContextRoomDisconnect } =
    useWidgetConfig();
  const { useCloudsStore } = useStores();
  const roomSkills = useCloudsStore((s) => s.roomSkills);
  const disabledSkillIds = useCloudsStore((s) => s.disabledSkillIds);
  const selectedContextFolders = useCloudsStore(
    (s) => s.selectedContextFolders
  );
  const deselectContextFolder = useCloudsStore((s) => s.deselectContextFolder);
  const { pickedIds, setPickedIds } = useSkillPicks();
  const [collapsed, setCollapsed] = useState<string[]>([]);

  const all = useMemo(
    () => filterChatSkills(roomSkills, disabledSkillIds, ""),
    [roomSkills, disabledSkillIds]
  );
  const groups = useMemo(
    () =>
      buildSkillSetGroups(
        selectedContextFolders,
        filterChatSkills(roomSkills, disabledSkillIds, query),
        query !== ""
      ),
    [selectedContextFolders, roomSkills, disabledSkillIds, query]
  );
  // The skills the draft already calls: ticked, and a pick takes them out.
  const calledNames = useMemo(() => getCalledSkillNames(text), [text]);
  const called = useMemo(
    () => getCalledSkillIds(all, calledNames, pickedIds),
    [all, calledNames, pickedIds]
  );
  // A draft that calls nothing (sent, cleared, another thread) forgets them.
  const callsNothing = calledNames.size === 0;
  useEffect(() => {
    if (callsNothing) setPickedIds((ids) => (ids.length > 0 ? [] : ids));
  }, [callsNothing, setPickedIds]);

  // A query unfolds every set: a match must not hide in a folded one.
  const isFolded = (group: SkillSetGroup) =>
    query === "" && collapsed.includes(group.key);
  const toggleSet = (key: string) =>
    setCollapsed((keys) =>
      keys.includes(key) ? keys.filter((k) => k !== key) : [...keys, key]
    );
  // The rows a keyboard walks: the skills of the unfolded sets, in order.
  const skills = groups.flatMap((group) =>
    isFolded(group) ? [] : group.skills
  );

  const pick = (skill: ConnectedRoomSkill) => {
    // The other ticked skills of the same name: their calls must stay.
    const alike = all.filter(
      (other) =>
        other.name === skill.name &&
        other.id !== skill.id &&
        called.has(other.id)
    );
    if (called.has(skill.id)) {
      setPickedIds((ids) => ids.filter((id) => id !== skill.id));
      onDraft(
        alike.length > 0
          ? removeLastSkillCall(text, skill.name)
          : removeSkillCall(text, skill.name)
      );
      return;
    }
    // An alike one ticked only by its name being there is now picked too.
    setPickedIds((ids) => [
      ...new Set([...ids, ...alike.map((other) => other.id), skill.id]),
    ]);
    onDraft(addCall(text, skill.name));
  };

  // Disconnects a set. The calls of its ticked skills leave the draft with
  // it; a call shared with a ticked skill of another set stays for that one.
  const removeSet = (group: SkillSetGroup) => {
    let draft = text;
    for (const skill of group.skills) {
      if (!called.has(skill.id)) continue;
      const alike = all.some(
        (other) =>
          other.name === skill.name &&
          other.id !== skill.id &&
          called.has(other.id) &&
          !(other.cloud === group.cloud && other.roomId === group.roomId)
      );
      draft = alike
        ? removeLastSkillCall(draft, skill.name)
        : removeSkillCall(draft, skill.name);
    }
    const gone = new Set(group.skills.map((skill) => skill.id));
    setPickedIds((ids) => ids.filter((id) => !gone.has(id)));
    setCollapsed((keys) => keys.filter((key) => key !== group.key));
    if (draft !== text) onDraft(draft);
    deselectContextFolder(group.cloud, group.roomId);
    onDisconnectContextRoom?.(group.cloud, group.roomId);
  };

  // A set is named after its room; the cloud stands in for a room the store
  // no longer names.
  const setName = (group: SkillSetGroup) =>
    selectedContextFolders.find(
      (item) => item.cloud === group.cloud && item.room.id === group.roomId
    )?.room.name ?? group.cloud;

  return {
    groups,
    skills,
    called,
    hasAny: all.length > 0,
    isFolded,
    toggleSet,
    pick,
    removeSet: hideContextRoomDisconnect ? undefined : removeSet,
    setName,
  };
}

type SkillList = ReturnType<typeof useSkillList>;

type SourceListHeaderProps = {
  title: string;
  hint: string;
  /** The prefix of the two test ids: `<testId>-title` and `<testId>-hint`. */
  testId: string;
};

/**
 * The caption of a list of the chat's sources and the line saying what the
 * list is for - over the skill sets, the knowledge bases and the data
 * sources alike, in the slash menu and in the "+" menu's levels.
 */
export const SourceListHeader = ({
  title,
  hint,
  testId,
}: SourceListHeaderProps) => (
  <>
    <p
      data-testid={`${testId}-title`}
      className="shrink-0 px-[var(--chat-skills-menu-padding-x,12px)] pt-[4px] text-[length:var(--chat-skills-menu-title-font-size,11px)] leading-[16px] font-semibold tracking-[0.04em] uppercase"
      style={TERTIARY_TEXT}
    >
      {title}
    </p>
    <p
      data-testid={`${testId}-hint`}
      className="shrink-0 px-[var(--chat-skills-menu-padding-x,12px)] pt-[4px] pb-[6px] text-[length:var(--chat-skills-menu-hint-font-size,12px)] leading-[16px]"
      style={TERTIARY_TEXT}
    >
      {hint}
    </p>
  </>
);

/** The "Skill sets" caption and the line saying what a pick does. */
const SkillListHeader = () => {
  const { t } = useI18n();
  return (
    <SourceListHeader
      title={t("SkillSets")}
      hint={t("SkillSetsHint")}
      testId="composer-skills-menu"
    />
  );
};

type SkillListBodyProps = {
  list: SkillList;
  query: string;
  listboxId: string;
  listRef?: RefObject<HTMLDivElement | null>;
  /** The highlighted row of a list the arrows walk, and its hover. */
  active?: number;
  onHover?: (index: number) => void;
  onManage?: () => void;
  keepFocus: (e: ReactMouseEvent) => void;
};

/**
 * The groups of a skill list - each set's row folds and unfolds its skills
 * and ends in a bin, each skill is ticked while the draft calls it - or the
 * line saying there is nothing to list, then "Manage skill sets..." when
 * there is somewhere to manage them.
 */
const SkillListBody = ({
  list,
  query,
  listboxId,
  listRef,
  active,
  onHover,
  onManage,
  keepFocus,
}: SkillListBodyProps) => {
  const { t } = useI18n();
  const { TooltipContent } = useComponents();
  const { groups, called, hasAny, isFolded, toggleSet, pick, removeSet } = list;
  const optionId = (index: number) => `${listboxId}-option-${index}`;
  let optionIndex = 0;

  return (
    <>
      {groups.length === 0 ? (
        <p
          data-testid="composer-skills-menu-empty"
          className={`px-[var(--chat-skills-menu-padding-x,12px)] py-[6px] ${ROW_TEXT} text-[var(--text-secondary)]`}
        >
          {hasAny
            ? t("NoMatchingSkills").replace("{{query}}", () => query)
            : t("NoConnectedSkills")}
        </p>
      ) : (
        <div
          ref={listRef}
          id={listboxId}
          role="listbox"
          aria-label={t("SkillSets")}
        >
          {groups.map((group) => {
            const folded = isFolded(group);
            const name = list.setName(group);
            const headingId = `${listboxId}-set-${group.key}`;
            return (
              <div key={group.key} role="group" aria-labelledby={headingId}>
                <div
                  id={headingId}
                  role="presentation"
                  data-testid="composer-skills-menu-set"
                  data-folded={folded}
                  className={`${ROW_BOX} ${ROW_TEXT} ps-[var(--chat-skills-menu-padding-x,12px)] font-semibold text-[var(--drop-down-menu-item-color)] hover:bg-[var(--drop-down-menu-item-hover-color)]`}
                  onMouseDown={keepFocus}
                  onClick={() => toggleSet(group.key)}
                >
                  <Icon
                    name="arrow.bottom"
                    size={12}
                    isStroke
                    color="var(--icon-gray-secondary)"
                    className={`shrink-0 transition-transform ${
                      folded ? "-rotate-90 rtl:rotate-90" : ""
                    }`}
                  />
                  <span className="min-w-0 flex-1 truncate">{name}</span>
                  {removeSet ? (
                    <button
                      type="button"
                      data-testid="composer-skills-menu-set-remove"
                      aria-label={t("DisconnectRoom")}
                      title={t("DisconnectRoom")}
                      className={REMOVE_BUTTON}
                      onMouseDown={keepFocus}
                      onClick={(e) => {
                        // Not a click on the row: the set must not fold.
                        e.stopPropagation();
                        removeSet(group);
                      }}
                    >
                      <Icon name="btn-remove" size={16} />
                    </button>
                  ) : null}
                </div>
                {folded
                  ? null
                  : group.skills.map((skill) => {
                      const index = optionIndex++;
                      const isActive = index === active;
                      const isCalled = called.has(skill.id);
                      return (
                        <Tooltip key={skill.id}>
                          <TooltipTrigger asChild>
                            <div
                              id={optionId(index)}
                              role="option"
                              aria-selected={isActive}
                              aria-checked={isCalled}
                              data-testid="composer-skills-menu-item"
                              className={`${ROW_BOX} ${ROW_TEXT} ps-[var(--chat-skills-menu-item-padding-start,36px)] hover:bg-[var(--drop-down-menu-item-hover-color)] ${
                                isActive
                                  ? "bg-[var(--drop-down-menu-item-hover-color)]"
                                  : ""
                              }`}
                              onMouseDown={keepFocus}
                              onMouseEnter={
                                onHover ? () => onHover(index) : undefined
                              }
                              onClick={() => pick(skill)}
                            >
                              <Icon
                                name="source-skills"
                                size={16}
                                color="var(--icon-gray-secondary)"
                                className="shrink-0"
                              />
                              <span
                                data-testid="composer-skills-menu-item-name"
                                className="min-w-0 flex-1 truncate text-[var(--drop-down-menu-item-color)]"
                              >
                                {skillLabel(skill.name)}
                              </span>
                              {isCalled ? (
                                <span
                                  data-testid="composer-skills-menu-item-check"
                                  className="flex shrink-0"
                                >
                                  <Icon
                                    name="checked"
                                    size={16}
                                    isStroke
                                    color="var(--chat-skill-ref-color,var(--text-link))"
                                  />
                                </span>
                              ) : null}
                            </div>
                          </TooltipTrigger>
                          {skill.description ? (
                            <TooltipContent
                              side="right"
                              align="center"
                              sideOffset={4}
                              className={`max-w-[min(400px,var(--radix-tooltip-content-available-width))] whitespace-normal break-words ${ROW_TEXT}`}
                            >
                              {skill.description}
                            </TooltipContent>
                          ) : null}
                        </Tooltip>
                      );
                    })}
              </div>
            );
          })}
        </div>
      )}
      {onManage ? (
        <button
          type="button"
          data-testid="composer-skills-menu-manage"
          className={MANAGE_ROW}
          onMouseDown={keepFocus}
          onClick={() => onManage()}
        >
          <Icon
            name="btn-gear"
            size={16}
            color="var(--chat-skill-ref-color,var(--text-link))"
            className="shrink-0"
          />
          <span className="min-w-0 flex-1 truncate">
            {t("ManageSkillSets")}
          </span>
        </button>
      ) : null}
    </>
  );
};

// Keep the focus where it is: a mousedown on a row would otherwise move it
// (out of the input under the slash menu) before the click lands.
const keepFocus = (e: ReactMouseEvent) => e.preventDefault();

/**
 * The "+" menu's Skill sets level, with `WidgetConfig.composerSkillList`:
 * the slash menu's list - the caption, the hint, every connected set as a
 * group that folds (a set with no skill as an empty one), its skills - with
 * nothing typed. A click on a skill adds its call to the end of the draft,
 * or takes out a call the draft already has, and the menu stays open on the
 * tick, which the slash menu shows too. A set's bin disconnects it as in the
 * slash menu. "Manage skill sets..." runs `onManage` when given.
 */
export const ComposerSkillsList = ({ onManage }: { onManage?: () => void }) => {
  const composerRuntime = useComposerRuntime();
  const text = useComposer((s) => s.text);
  const listboxId = useId();
  const list = useSkillList({
    query: "",
    text,
    addCall: appendSkillCall,
    onDraft: (draft) => composerRuntime.setText(draft),
  });
  return (
    <div
      data-testid="composer-skills-list"
      className="flex w-[var(--chat-skills-menu-width,320px)] max-w-full flex-col"
    >
      <SkillListHeader />
      <SkillListBody
        list={list}
        query=""
        listboxId={listboxId}
        onManage={onManage}
        keepFocus={keepFocus}
      />
    </div>
  );
};

type ComposerSkillsMenuProps = {
  /** Called with the whole draft once a skill is picked ("/query" replaced). */
  onPick: (draft: string) => void;
  /**
   * The composer's input. The menu reads only the keys typed there, so a
   * dialog, a menu or a host field keeps its own while the draft still ends
   * in "/query".
   */
  inputRef: RefObject<HTMLTextAreaElement | null>;
};

/**
 * The skills of the current chat, listed above the composer while the word
 * being typed at the end of the draft is "/" or "/query" - at its start or
 * after other text, so one message can call several skills. Under a "Skill
 * sets" header and a line saying what a pick does, every connected skill set
 * (the connected room) comes as a group: a set's row folds and unfolds its
 * skills (a set with no skill is a group with no rows), each skill is a row
 * with its name made readable ("document-summary" reads "Document summary")
 * and its description in a tooltip. While a query filters the list every set
 * is unfolded and only the sets with a match are left. A click,
 * or Enter / Tab on the row the arrows moved to, picks the skill: the
 * "/query" becomes "/name " and the trailing space closes the list. A skill
 * the draft already calls stays listed, ticked, and picking it again takes
 * its "/name" out of the draft - the list stays open, as the "/query" does.
 * A set's row ends in a bin that disconnects the set, taking the calls of
 * its ticked skills out of the draft (not with `hideContextRoomDisconnect`);
 * the host hears of it through `onDisconnectContextRoom`.
 * Skills are told apart by id, not by name: of several named alike only the
 * ones picked here or in the "+" menu's list are ticked (see
 * {@link getCalledSkillIds} and {@link SkillPicksProvider}). With a host room picker
 * (`onPickContextRooms`) the row after the skills, "Manage skill sets",
 * opens it and the list stays open under it. Below come the chat's other
 * sources, each in a section of its own, under its caption and the line
 * saying what the assistant does with them: the connected knowledge bases and
 * data sources, a bin on each that disconnects it (a base's not with
 * `hideKnowledgeDisconnect`), and a row that opens the host's picker -
 * "Manage knowledge bases" (`onPickKnowledgeRooms`, not with
 * `hideKnowledgePicker`) and "Manage sources" (`onPickFolderContext`, until
 * the chat holds `FOLDER_CONTEXTS_LIMIT` of them). A section with nothing
 * to list and no picker is left out; a query narrows the sources by name
 * and hides the picker rows. `hideComposerContext` does not reach here: it
 * takes the sources out of the "+" menu only. Those rows are not options: the arrows walk the skills. Every
 * text in it has a fixed size rather than one scaled with the widget's font
 * base, so the host's base size does not set the menu apart from the
 * DocSpace dropdowns (`--chat-skills-menu-font-size` overrides it). Escape
 * hides the list until the query changes or the draft stops being a slash
 * command. The input keeps the focus throughout: the keys typed in it are
 * read before the composer sees them, and keys typed anywhere else are left
 * alone. The input points at the list and its highlighted row
 * (`aria-controls`, `aria-activedescendant`), so a screen reader follows the
 * arrows without the focus leaving it.
 */
const ComposerSkillsMenu = ({ onPick, inputRef }: ComposerSkillsMenuProps) => {
  const { t } = useI18n();
  const {
    onPickContextRooms,
    onPickKnowledgeRooms,
    hideKnowledgePicker,
    hideKnowledgeDisconnect,
    onPickFolderContext,
  } = useWidgetConfig();
  const { useCloudsStore } = useStores();
  const selectedKnowledgeFolders = useCloudsStore(
    (s) => s.selectedKnowledgeFolders
  );
  const deselectKnowledgeFolder = useCloudsStore(
    (s) => s.deselectKnowledgeFolder
  );
  const selectedFolderContexts = useCloudsStore(
    (s) => s.selectedFolderContexts
  );
  const deselectFolderContext = useCloudsStore((s) => s.deselectFolderContext);
  const text = useComposer((s) => s.text);
  const query = getSlashQuery(text);
  const [dismissedQuery, setDismissedQuery] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();
  const optionId = (index: number) => `${listboxId}-option-${index}`;

  const isOpen = query !== null && query !== dismissedQuery;
  const list = useSkillList({
    query: query ?? "",
    text,
    addCall: applySkillPick,
    onDraft: onPick,
  });
  const { skills, pick } = list;
  const active = Math.min(activeIndex, Math.max(skills.length - 1, 0));

  // A new query starts from the first match; leaving the slash command
  // forgets the dismissal, so the next "/" opens the list again.
  useEffect(() => {
    setActiveIndex(0);
    if (query === null) setDismissedQuery(null);
  }, [query]);

  // The latest list and handler for the key listener, which is attached once
  // per open menu rather than on every render.
  const keysRef = useRef({ skills, active, pick });
  keysRef.current = { skills, active, pick };

  useEffect(() => {
    if (!isOpen) return;
    // Capture phase: the arrows must not walk the prompt history, Enter must
    // not send the bare "/query", and Escape must not also close a host panel
    // the chat sits in.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target !== inputRef.current) return;
      const { skills: rows, active: index, pick: choose } = keysRef.current;
      if (e.key === "Escape") {
        e.stopPropagation();
        setDismissedQuery(query);
        return;
      }
      if (rows.length === 0) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        const step = e.key === "ArrowDown" ? 1 : -1;
        setActiveIndex((index + step + rows.length) % rows.length);
        return;
      }
      if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
        e.preventDefault();
        e.stopPropagation();
        choose(rows[index]);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isOpen, query, inputRef]);

  // The input is rendered by the composer; the menu owns the attributes that
  // tie it to the list. They follow the list (open, the highlighted row) and
  // go away with the menu.
  const hasOptions = skills.length > 0;
  const activeOptionId = hasOptions ? optionId(active) : null;

  useEffect(() => {
    if (!activeOptionId) return;
    listRef.current
      ?.querySelector(`[id="${activeOptionId}"]`)
      ?.scrollIntoView?.({ block: "nearest" });
  }, [activeOptionId]);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-haspopup", "listbox");
    input.setAttribute("aria-expanded", String(isOpen));
    if (isOpen && activeOptionId) {
      input.setAttribute("aria-controls", listboxId);
      input.setAttribute("aria-activedescendant", activeOptionId);
    } else {
      input.removeAttribute("aria-controls");
      input.removeAttribute("aria-activedescendant");
    }
  }, [inputRef, isOpen, listboxId, activeOptionId]);
  useEffect(() => {
    const input = inputRef.current;
    return () => {
      for (const name of [
        "aria-autocomplete",
        "aria-haspopup",
        "aria-expanded",
        "aria-controls",
        "aria-activedescendant",
      ]) {
        input?.removeAttribute(name);
      }
    };
  }, [inputRef]);

  if (!isOpen) return null;

  // The chat's other sources. A query narrows them by name, as it does the
  // skills, and leaves the picker rows out: they match nothing typed.
  const needle = query.toLowerCase();
  const matches = (name: string) =>
    needle === "" || name.toLowerCase().includes(needle);
  const knowledgeRows: SourceRow[] = selectedKnowledgeFolders
    .filter((item) => matches(item.room.name))
    .map((item) => ({
      key: `${item.cloud}:${item.room.id}`,
      name: item.room.name,
      onRemove: hideKnowledgeDisconnect
        ? undefined
        : () => deselectKnowledgeFolder(item.cloud, item.room.id),
    }));
  const manageKnowledge =
    hideKnowledgePicker || needle !== "" ? undefined : onPickKnowledgeRooms;
  // A room is drawn and worded as a room; a folder, and an entry that does
  // not say what it is, as a folder.
  const dataSourceRows: SourceRow[] = selectedFolderContexts
    .filter((item) => matches(item.room.name))
    .map((item) => ({
      key: `${item.cloud}:${item.room.id}`,
      name: item.room.name,
      ...(item.room.kind === "room"
        ? { icon: "btn-room" as const, removeLabel: t("DisconnectRoom") }
        : {}),
      onRemove: () => deselectFolderContext(item.cloud, item.room.id),
    }));
  const manageDataSources =
    needle !== "" || selectedFolderContexts.length >= FOLDER_CONTEXTS_LIMIT
      ? undefined
      : onPickFolderContext;

  return (
    // Sized as on the boards: the whole list shows (the cap only keeps a long
    // one on the screen), and it stands off the input by a gap.
    <div
      data-testid="composer-skills-menu"
      className="absolute start-[var(--chat-composer-wrapper-padding-x,12px)] bottom-full z-10 mb-[var(--chat-skills-menu-gap,10px)] flex max-h-[var(--chat-skills-menu-max-height,min(560px,60vh))] w-[min(var(--chat-skills-menu-width,320px),calc(100%-2*var(--chat-composer-wrapper-padding-x,12px)))] flex-col overflow-hidden rounded-[var(--chat-skills-menu-border-radius,6px)] border border-[var(--drop-down-menu-border-color)] bg-[var(--drop-down-menu-background-color)] py-[var(--chat-skills-menu-padding-y,8px)] shadow-[var(--drop-down-menu-shadow)]"
    >
      <SkillListHeader />
      <div className="min-h-0 overflow-y-auto">
        <SkillListBody
          list={list}
          query={query}
          listboxId={listboxId}
          listRef={listRef}
          active={active}
          onHover={setActiveIndex}
          // The list stays open under the picker: the draft still ends in
          // the "/query", and the sets picked there show up in it at once.
          onManage={onPickContextRooms}
          keepFocus={keepFocus}
        />
        {knowledgeRows.length > 0 || manageKnowledge ? (
          <SourcesSection
            kind="knowledge"
            title={t("KnowledgeBases")}
            hint={t("KnowledgeBasesHint")}
            icon="source-knowledge"
            rows={knowledgeRows}
            removeLabel={t("DisconnectKnowledge")}
            manageLabel={t("ManageKnowledgeBases")}
            onManage={manageKnowledge}
            keepFocus={keepFocus}
          />
        ) : null}
        {dataSourceRows.length > 0 || manageDataSources ? (
          <SourcesSection
            kind="data-sources"
            title={t("DataSources")}
            hint={t("DataSourcesHint")}
            icon="source-context"
            rows={dataSourceRows}
            removeLabel={t("DisconnectFolderContext")}
            manageLabel={t("ManageDataSources")}
            onManage={manageDataSources}
            keepFocus={keepFocus}
          />
        ) : null}
      </div>
    </div>
  );
};

export { ComposerSkillsMenu };
