import { randomInt } from "node:crypto";

// No 0/O, 1/l/I: this gets read out loud or copied from a screen by hand.
const LETTERS = "abcdefghjkmnpqrstuvwxyz23456789";

/** "kfm7-x2qa-9tbd": good for one sign-in, then the person picks their own. */
export function oneTimePassword(): string {
  const group = () => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join("");
  return [group(), group(), group()].join("-");
}
