import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

class LocalD1PreparedStatement {
  constructor(sqliteDb, sql, boundValues = []) {
    this.sqliteDb = sqliteDb;
    this.sql = sql;
    this.boundValues = boundValues;
  }

  bind(...values) {
    return new LocalD1PreparedStatement(this.sqliteDb, this.sql, values);
  }

  async first(colName = null) {
    const stmt = this.sqliteDb.prepare(this.sql);
    const row = stmt.get(...this.boundValues) ?? null;
    if (!row) return null;
    return colName ? row[colName] ?? null : row;
  }

  async all() {
    const stmt = this.sqliteDb.prepare(this.sql);
    const results = stmt.all(...this.boundValues);
    return {
      success: true,
      results: results.map((r) => ({ ...r })),
      meta: { duration: 0.1 }
    };
  }

  async run() {
    const stmt = this.sqliteDb.prepare(this.sql);
    const info = stmt.run(...this.boundValues);
    return {
      success: true,
      results: [],
      meta: {
        changes: Number(info.changes ?? 0),
        last_row_id: Number(info.lastInsertRowid ?? 0),
        duration: 0.1
      }
    };
  }
}

export class LocalD1Database {
  constructor(filename = ":memory:") {
    this.sqlite = new DatabaseSync(filename);
    this.sqlite.exec("PRAGMA foreign_keys = ON;");
  }

  prepare(sql) {
    return new LocalD1PreparedStatement(this.sqlite, sql);
  }

  async batch(statements = []) {
    const out = [];
    this.sqlite.exec("BEGIN;");
    try {
      for (const st of statements) {
        const trimmed = st.sql.trim().toUpperCase();
        if (trimmed.startsWith("SELECT") || trimmed.startsWith("PRAGMA")) {
          out.push(await st.all());
        } else {
          out.push(await st.run());
        }
      }
      this.sqlite.exec("COMMIT;");
      return out;
    } catch (err) {
      this.sqlite.exec("ROLLBACK;");
      throw err;
    }
  }

  async exec(sql) {
    this.sqlite.exec(sql);
    return { count: 1, duration: 0.1 };
  }

  close() {
    this.sqlite.close();
  }
}

export function createMigratedLocalD1(migrationsDir = "migrations") {
  const d1 = new LocalD1Database(":memory:");
  const files = readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort((a, b) => a.localeCompare(b));

  for (const file of files) {
    const sql = readFileSync(join(migrationsDir, file), "utf8");
    // Ensure no explicit BEGIN/COMMIT exists in D1 migration files
    if (/\bBEGIN\s+TRANSACTION\b|\bCOMMIT\s*;/i.test(sql)) {
      throw new Error(`D1 migration ${file} must not contain explicit BEGIN TRANSACTION or COMMIT`);
    }
    d1.sqlite.exec(sql);
  }

  return { d1, appliedMigrations: files };
}
