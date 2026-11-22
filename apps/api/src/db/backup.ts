import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { loadConfig } from "../config";
import { createDb, type Db } from "./client";

/** Every table worth restoring. Notification text and source secrets are ALREADY ciphertext (AES-GCM), so the file is useless without DATA_ENCRYPTION_KEY. */
export const BACKUP_TABLES = ["users", "sessions", "sources", "devices", "notifications", "rules", "deliveries", "channel_deliveries", "_migrations"] as const;

export async function exportAll(db: Db): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {};
  for (const t of BACKUP_TABLES) out[t] = await db.query(`SELECT * FROM ${t}`);
  return out;
}

/** monerekho-20261122-1530.json.gz */
export function backupFileName(now = new Date()): string {
  const iso = now.toISOString(); // 2026-11-22T15:30:00.000Z
  return `monerekho-${iso.slice(0, 10).replaceAll("-", "")}-${iso.slice(11, 16).replace(":", "")}.json.gz`;
}

// `pnpm --filter @notify-hub/api backup [folder]`  ->  <folder>/monerekho-YYYYMMDD-HHMM.json.gz
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const folder = path.resolve(process.argv[2] ?? "backups");
  const db = createDb(loadConfig().DATABASE_URL);
  exportAll(db)
    .then((data) => {
      fs.mkdirSync(folder, { recursive: true });
      const file = path.join(folder, backupFileName());
      fs.writeFileSync(file, zlib.gzipSync(JSON.stringify({ exportedAt: new Date().toISOString(), data })), { mode: 0o600 });
      console.log(`wrote ${file}`);
      for (const [t, rows] of Object.entries(data)) console.log(`  ${t}: ${rows.length}`);
    })
    .finally(() => db.close());
}
