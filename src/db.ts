import { DATASET_VERSION, MARKETS, SEED, type Market, type Status } from "./data.ts";
import { SCHEMA, SAAS_SCHEMA } from "./schema.ts";
import { buildEntries, type Entry } from "./matcher.ts";

let ready: Promise<void> | null = null;

const chunk = <T>(a: T[], n: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n));
  return out;
};

/** Creates the tables and syncs the dataset on first use, so no manual migration is needed. */
export function ensureSchema(db: D1Database): Promise<void> {
  if (!ready) {
    ready = (async () => {
      await db.batch([...SCHEMA, ...SAAS_SCHEMA].map((s) => db.prepare(s)));
      const v = await db.prepare("SELECT value FROM meta WHERE key = 'dataset_version'").first<{ value: string }>();
      if (v?.value === DATASET_VERSION) return;
      const stmts: D1PreparedStatement[] = [];
      for (const s of SEED) {
        stmts.push(
          db
            .prepare(
              "INSERT INTO ingredients (name, e_number, category, aliases) VALUES (?, ?, ?, ?) ON CONFLICT(name) DO UPDATE SET e_number = excluded.e_number, category = excluded.category, aliases = excluded.aliases",
            )
            .bind(s.name, s.e ?? null, s.category, s.aliases.join("|")),
        );
        for (const m of MARKETS) {
          stmts.push(
            db
              .prepare(
                "INSERT OR REPLACE INTO rules (ingredient_id, market, status, note) VALUES ((SELECT id FROM ingredients WHERE name = ?), ?, ?, ?)",
              )
              .bind(s.name, m, s.rules[m][0], s.rules[m][1]),
          );
        }
        stmts.push(db.prepare("DELETE FROM substitutes WHERE ingredient_id = (SELECT id FROM ingredients WHERE name = ?)").bind(s.name));
        for (const sub of s.subs) {
          stmts.push(
            db.prepare("INSERT INTO substitutes (ingredient_id, substitute) VALUES ((SELECT id FROM ingredients WHERE name = ?), ?)").bind(s.name, sub),
          );
        }
      }
      for (const part of chunk(stmts, 100)) await db.batch(part);
      await db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('dataset_version', ?)").bind(DATASET_VERSION).run();
    })().catch((err) => {
      ready = null;
      throw err;
    });
  }
  return ready;
}

/** EU rule row from the database. */
export interface EuRuleRow {
  ingredient_id: number;
  market: Market;
  status: Status;
  note: string;
  limit_value: number | null;
  limit_unit: string | null;
  legislation_short: string | null;
  legislation_oj_ref: string | null;
  application_date: string | null;
  fip_url: string | null;
  food_category: string | null;
  restriction_type: string | null;
}

export async function loadEntries(db: D1Database): Promise<Entry[]> {
  // Load base ingredients
  const [ingStmt, rulesStmt, subsStmt] = await db.batch([
    db.prepare("SELECT id, name, e_number, category, aliases FROM ingredients ORDER BY name"),
    db.prepare("SELECT ingredient_id, market, status, note FROM rules"),
    db.prepare("SELECT ingredient_id, substitute FROM substitutes"),
  ]);

  const ingredients = ingStmt.results as never as { id: number; name: string; e_number: string | null; category: string; aliases: string }[];
  const rules = rulesStmt.results as never as { ingredient_id: number; market: Market; status: Status; note: string }[];
  const subs = subsStmt.results as never as { ingredient_id: number; substitute: string }[];

  // Load EU rules by joining eu_rules.name_norm or eu_rules.e_norm or eu_rules.e_code with ingredient names
  // This query finds all EU rules for ingredients we have in our dataset
  const euRulesResult = await db
    .prepare(
      `SELECT 
        i.id AS ingredient_id,
        er.restriction_type,
        er.restriction_value AS limit_value,
        er.restriction_unit,
        er.legislation_short,
        er.legislation_oj_ref,
        er.application_date,
        er.fip_url,
        er.food_category,
        er.restriction_comment AS note
      FROM ingredients i
      LEFT JOIN eu_rules er ON er.name_norm = lower(i.name) OR er.e_norm = lower(i.e_number) OR er.e_code = i.e_number`,
    )
    .all();

  // Build EU rules map aggregated by ingredient
  const euRulesByIngredient: Record<number, { status: Status; note: string }> = {};

  for (const r of euRulesResult.results ?? []) {
    const ingredientId = r.ingredient_id as number;
    if (!ingredientId) continue;

    const restrictionType = r.restriction_type as string | null;
    const limitValue = r.limit_value as number | null;
    const limitUnit = r.restriction_unit as string | null;

    // Derive status from EU rule data
    // - restriction_type = "ML" → restricted
    // - restriction_type = "quantum satis" → approved
    // - restriction_type = null → banned (explicitly not authorised)
    let status: Status = "banned";
    let note = "";
    if (restrictionType === "ML" && limitValue && limitUnit) {
      status = "restricted";
      note = `Maximum level: ${limitValue} ${limitUnit}`;
    } else if (restrictionType === "quantum satis") {
      status = "approved";
      note = "Allowed at any level (quantum satis)";
    }

    // If we already have a rule for this ingredient, keep the more restrictive status
    if (euRulesByIngredient[ingredientId]) {
      const existing = euRulesByIngredient[ingredientId];
      // Banned overrides everything
      if (status === "banned") {
        euRulesByIngredient[ingredientId] = { status, note };
      } else if (existing.status === "banned") {
        // Keep banned
      } else if (status === "restricted" && existing.status !== "restricted") {
        euRulesByIngredient[ingredientId] = { status, note };
      }
    } else {
      euRulesByIngredient[ingredientId] = { status, note };
    }
  }

  // Update EU status in rules based on EU data
  for (const r of rules) {
    if (r.market === "EU" && euRulesByIngredient[r.ingredient_id]) {
      r.status = euRulesByIngredient[r.ingredient_id].status;
      r.note = euRulesByIngredient[r.ingredient_id].note;
    }
  }

  return buildEntries(
    ingredients as never,
    rules as never,
    subs as never,
  );
}