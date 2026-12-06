/*
 * A person in words, the one way the product writes one (J-256, ruling
 * 12), with the one line a field another person wrote is printed in. This
 * module imports nothing, so the core (`src/core/others.ts`) and the
 * inspector's client, which the build bundles with Preact alone, share the
 * one rule.
 */

/** The longest a field another person wrote is printed. */
const FIELD_MAX = 80;

/** A person as an index or a trailer names them: the handle where one is claimed, and git's name. */
export interface Person {
  readonly handle?: string | undefined;
  readonly name?: string | undefined;
}

/**
 * A field another person wrote, as a line prints it: one line, no control
 * character, and at most {@link FIELD_MAX} characters.
 * @param value the field
 * @returns the field as printed
 */
export function fieldWords(value: string): string {
  const line = oneLine(value);
  return line.length > FIELD_MAX ? `${line.slice(0, FIELD_MAX - 1)}…` : line;
}

/**
 * Whether {@link fieldWords} cuts a field at its bound (J-303, ruling 2).
 * @param value the field
 * @returns true where the printed field is cut
 */
export function fieldCut(value: string): boolean {
  return oneLine(value).length > FIELD_MAX;
}

/** A field on one line: every control character, a line's end among them, a space, and the spaces joined. */
function oneLine(value: string): string {
  const plain = [...value].map((char) => (/\p{Cc}/u.test(char) ? " " : char)).join("");
  return plain.replace(/\s+/g, " ").trim();
}

/**
 * A person in words: the handle with git's name beside it, or git's name
 * with no handle claimed (ruling 10).
 * @param person the person
 * @returns the words
 */
export function personWords(person: Person): string {
  const name = person.name === undefined ? undefined : fieldWords(person.name);
  if (person.handle !== undefined)
    return name === undefined || name === ""
      ? fieldWords(person.handle)
      : `${fieldWords(person.handle)} (${name})`;
  return name === undefined || name === "" ? "someone unnamed" : `${name} (no handle claimed)`;
}
