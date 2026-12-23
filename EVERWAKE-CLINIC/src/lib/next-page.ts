/** Where to go after signing in: a staff page of ours, and nowhere else. */
export function safeNext(value: unknown): string {
  return typeof value === "string" && /^\/(desk|mic)(\/[A-Za-z0-9_-]+)*$/.test(value) ? value : "/desk";
}
