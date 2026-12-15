import { readFileSync } from "node:fs";

/** Secrets come from Docker secret files (<NAME>_FILE) or, for local dev, plain env. An empty or too short secret is refused. */
export function readSecret(name: string, env: NodeJS.ProcessEnv = process.env, opts: { minLength?: number } = {}): string {
  const file = env[`${name}_FILE`];
  const value = file ? readFileSync(file, "utf8").trim() : env[name]?.trim();
  if (value === undefined) throw new Error(`env ${name} is missing`);
  if (!value) throw new Error(`${name} is empty`);
  if (opts.minLength && value.length < opts.minLength) throw new Error(`${name} is too short (minimum ${opts.minLength} characters)`);
  return value;
}
