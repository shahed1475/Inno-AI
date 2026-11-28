import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { SCHEMA } from "../src/schema.ts";

/**
 * Tests that the migration file contains all tables/indexes from the runtime schema.
 * This catches drift where schema.ts grows but migrations don't.
 */

test("migration DDL contains all tables from runtime schema", () => {
  const migrationPath = path.join(import.meta.dirname, "..", "migrations", "0001_init.sql");
  const migration = fs.readFileSync(migrationPath, "utf-8");

  // Each CREATE TABLE statement in SCHEMA should have a corresponding statement in the migration
  for (const stmt of SCHEMA) {
    if (stmt.trim().startsWith("CREATE TABLE")) {
      // Extract the table name
      const tableMatch = stmt.match(/CREATE TABLE IF NOT EXISTS (\w+)/i);
      if (tableMatch) {
        const tableName = tableMatch[1];
        assert.ok(
          migration.includes(` CREATE TABLE IF NOT EXISTS ${tableName}`) || migration.includes(`CREATE TABLE IF NOT EXISTS ${tableName}`),
          `Migration missing table: ${tableName}`,
        );
      }
    }
    if (stmt.trim().startsWith("CREATE INDEX")) {
      // Extract index name
      const idxMatch = stmt.match(/CREATE INDEX IF NOT EXISTS (\w+)/i);
      if (idxMatch) {
        const idxName = idxMatch[1];
        assert.ok(
          migration.includes(` CREATE INDEX IF NOT EXISTS ${idxName}`) || migration.includes(`CREATE INDEX IF NOT EXISTS ${idxName}`),
          `Migration missing index: ${idxName}`,
        );
      }
    }
  }
});