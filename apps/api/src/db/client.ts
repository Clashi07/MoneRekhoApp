import path from "node:path";
import fs from "node:fs";
import pg from "pg";
import { PGlite } from "@electric-sql/pglite";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;
export type Query = <T extends Row = Row>(sql: string, params?: unknown[]) => Promise<T[]>;

export interface Db {
  query: Query;
  /** Multi-statement SQL, no params (migrations). */
  exec(sql: string): Promise<void>;
  tx<T>(fn: (q: Query) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  readonly kind: "pg" | "pglite";
}

function createPg(url: string): Db {
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  const query: Query = async (sql, params) => (await pool.query(sql, params as unknown[])).rows;
  return {
    kind: "pg",
    query,
    async exec(sql) {
      await pool.query(sql);
    },
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const out = await fn(async (sql, params) => (await client.query(sql, params as unknown[])).rows);
        await client.query("COMMIT");
        return out;
      } catch (e) {
        await client.query("ROLLBACK").catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

function createPglite(spec: string): Db {
  // pglite://memory  or  pglite://./data/pglite
  const target = spec.replace(/^pglite:\/\//, "");
  let dataDir: string | undefined;
  if (target && target !== "memory") {
    dataDir = path.resolve(process.cwd(), target);
    fs.mkdirSync(path.dirname(dataDir), { recursive: true });
  }
  const db = new PGlite(dataDir);
  const query: Query = async (sql, params) => (await db.query(sql, params as unknown[])).rows as never;
  return {
    kind: "pglite",
    query,
    async exec(sql) {
      await db.exec(sql);
    },
    async tx(fn) {
      return db.transaction(async (t) => fn(async (sql, params) => (await t.query(sql, params as unknown[])).rows as never));
    },
    close: () => db.close(),
  };
}

export function createDb(url: string): Db {
  return url.startsWith("pglite://") ? createPglite(url) : createPg(url);
}
