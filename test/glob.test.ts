import { describe, expect, it } from "vitest";
import { globMatch } from "../src/config/glob.js";

describe("globMatch", () => {
  const yes = (p: string, g: string) => expect(globMatch(p, g), `${p} ~ ${g}`).toBe(true);
  const no = (p: string, g: string) => expect(globMatch(p, g), `${p} ~ ${g}`).toBe(false);

  it("matches ** across directories, including the root", () => {
    yes("package.json", "**/package.json");
    yes("a/b/package.json", "**/package.json");
    yes("db/x.sql", "**/db/**");
    yes("a/db/b/c.sql", "**/db/**");
    no("src/a.ts", "**/*.sql");
  });
  it("lets a single * stay within one path segment", () => {
    yes("a.min.js", "*.min.js");
    no("a/b.min.js", "*.min.js");
    yes("src/lib/user.sql", "src/**/*.sql");
  });
  it("matches dot directories, which a PR author could otherwise use to dodge a skill", () => {
    yes(".github/package.json", "**/package.json");
    yes(".db/x.sql", "**/*.sql");
    yes("apps/.config/db/x.sql", "**/db/**");
  });
  it("ignores case, so a file name cannot dodge a pattern with another capital", () => {
    yes("src/users/user.repository.ts", "**/*Repository*");
    yes("src/Users/UserRepository.cs", "**/*repository*");
    yes("Data/AppDbContext.cs", "**/*DbContext*");
  });
  it("supports character classes, ? and {a,b}", () => {
    yes("x/Tenant/y.ts", "**/*[Tt]enant*/**");
    yes("x/tenant/y.ts", "**/*[Tt]enant*/**");
    yes("a.ts", "?.ts");
    no("ab.ts", "?.ts");
    yes("a.ts", "a.{ts,js}");
    yes("a.js", "a.{ts,js}");
    no("a.py", "a.{ts,js}");
  });
  it("treats regex characters in a pattern literally", () => {
    yes("a+b(1).txt", "a+b(1).txt");
    no("axb(1).txt", "a+b(1).txt");
    yes("go.mod", "go.mod");
    no("goxmod", "go.mod");
  });
});
