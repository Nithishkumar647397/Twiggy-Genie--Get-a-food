import { Pool, neonConfig } from "@neondatabase/serverless";
import { drizzle, type NeonDatabase } from "drizzle-orm/neon-serverless";
import ws from "ws";
import * as schema from "./schema";

neonConfig.webSocketConstructor = ws;

export type AppDb = NeonDatabase<typeof schema>;

const globalForDb = globalThis as unknown as {
  tgPool?: Pool;
  tgDb?: AppDb;
};

/** Returns a singleton Drizzle instance backed by the Neon serverless WebSocket Pool. */
export function getDb(): AppDb {
  if (globalForDb.tgDb) return globalForDb.tgDb;

  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error("DATABASE_URL is not set.");
  }

  const pool = new Pool({ connectionString: url });
  const db = drizzle(pool, { schema });
  globalForDb.tgPool = pool;
  globalForDb.tgDb = db;
  return db;
}

export async function closeDb(): Promise<void> {
  if (globalForDb.tgPool) {
    await globalForDb.tgPool.end();
    globalForDb.tgPool = undefined;
    globalForDb.tgDb = undefined;
  }
}
