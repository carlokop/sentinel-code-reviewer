const ASSOCIATIONS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

/** Allowlist on login AND author_association must both hold. */
export function isAllowedUser(login: string | undefined, association: string | undefined, allowlist: string[]): boolean {
  if (!login || !association) return false;
  return allowlist.some((l) => l.toLowerCase() === login.toLowerCase()) && ASSOCIATIONS.has(association);
}
