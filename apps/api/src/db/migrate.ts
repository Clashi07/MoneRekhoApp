import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../config";
import { createDb, type Db } from "./client";

const DIR = fileURLToPath(new URL("./migrations/", import.meta.url));

/** Applies every *.sql in ./migrations (sorted) that is not yet recorded. Safe to run on every boot. */
export async function migrate(db: Db, log: (m: string) => void = () => {}): Promise<string[]> {
  await db.exec(
    "CREATE TABLE IF NOT EXISTS _migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
  );
  const done = new Set((await db.query<{ name: string }>("SELECT name FROM _migrations")).map((r) => r.name));
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();
  const applied: string[] = [];
  for (const f of files) {
    if (done.has(f)) continue;
    log(`migrating ${f}`);
    // Multi-statement simple query runs in one implicit transaction: all-or-nothing.
    await db.exec(fs.readFileSync(DIR + f, "utf8"));
    await db.query("INSERT INTO _migrations (name) VALUES ($1)", [f]);
    applied.push(f);
  }
  return applied;
}

// `pnpm migrate`
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const db = createDb(loadConfig().DATABASE_URL);
  migrate(db, console.log)
    .then((a) => console.log(a.length ? `applied ${a.length} migration(s)` : "up to date"))
    .finally(() => db.close());
}
