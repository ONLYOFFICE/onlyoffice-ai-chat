import { Children, createContext, useContext, type ReactNode } from "react";
import { splitSkillRefs } from "./skill-refs";

const NO_SKILLS: ReadonlySet<string> = new Set();

/**
 * The names of the skills a rendered text may call. Empty by default, so
 * markdown outside a provider draws "/name" as plain text.
 */
const SkillNamesContext = createContext<ReadonlySet<string>>(NO_SKILLS);

export const SkillNamesProvider = SkillNamesContext.Provider;

/** A skill called by name, in the draft or in a message. */
export const SKILL_REF_CLASS = "aui-skill-ref";

/**
 * A piece of markdown text with the skills it calls set apart: each "/name"
 * of a known skill is drawn in the link colour, everything else as it is.
 */
export const SkillText = ({ children }: { children?: ReactNode }) => {
  const names = useContext(SkillNamesContext);
  if (names.size === 0) return <>{children}</>;
  const text = Children.toArray(children)
    .map((child) => (typeof child === "string" ? child : ""))
    .join("");
  return (
    <>
      {splitSkillRefs(text, (name) => names.has(name)).map((part, index) =>
        part.isSkill ? (
          <span key={index} className={SKILL_REF_CLASS} data-testid="skill-ref">
            {part.text}
          </span>
        ) : (
          part.text
        )
      )}
    </>
  );
};
