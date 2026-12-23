import { expect, it } from "vitest";
import { safeNext } from "./next-page";

it("only ever goes to our own staff pages after signing in", () => {
  expect(safeNext("/mic/AbC_-123")).toBe("/mic/AbC_-123");
  expect(safeNext("/desk/queue")).toBe("/desk/queue");
  for (const bad of ["//evil.example", "https://evil.example", "/\\evil.example", "/mic/../../x", "/deskx", "/c/hayat", undefined, ["/desk"]]) expect(safeNext(bad)).toBe("/desk");
});
