import { readFileSync } from 'node:fs';
import { join } from 'node:path';

function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

function clean(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  return s === '' ? null : s;
}

function eNorm(code: string | null | undefined): string | null {
  if (!code) return null;
  const compact = String(code).toLowerCase().replace(/[\s.\-]/g, '');
  if (!compact) return null;
  const m = compact.match(/^e(\d{3,4}[a-z]?)$/);
  return m ? 'e' + m[1] : compact;
}

function toNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') {
    const n = Number(v.replace(/\s/g, '').replace(',', '.'));
    return Number.isFinite(n) && v.trim() !== '' ? n : null;
  }
  return null;
}

const INSERT = "INSERT OR REPLACE INTO eu_rules (row_key, e_code, e_norm, name, name_norm, synonyms, is_group, group_members, food_category_level, food_category, food_category_desc, restriction_type, restriction_value, restriction_unit, restriction_comment, legislation_short, legislation_reference, legislation_oj_ref, application_date, entry_into_force_date, fip_url) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)";

async function main() {
  const content = readFileSync(join(process.cwd(), '.logs/eu.jsonl'), 'utf-8');
  const lines = content.trim().split('\n');
  
  const INSERT_STMT = "INSERT OR REPLACE INTO eu_rules (row_key, e_code, e_norm, name, name_norm, synonyms, is_group, group_members, food_category_level, food_category, food_category_desc, restriction_type, restriction_value, restriction_unit, restriction_comment, legislation_short, legislation_reference, legislation_oj_ref, application_date, entry_into_force_date, fip_url) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)";
  
  const statements: D1PreparedStatement[] = [];
  
  for (const line of lines) {
    try {
      const rec = JSON.parse(line) as any;
      const name = clean(rec.additive_name);
      if (!name) continue;
      
      const row_key = fnv1a([rec.policy_item_code ?? '', rec.food_category_level ?? '', rec.restriction_type ?? '',
        String(rec.restriction_value ?? ''), rec.restriction_comment ?? '', rec.legislation_short ?? '',
        rec.legislation_application_date ?? ''].join('|'));
      
      statements.push(
        (globalThis as any).DB.prepare(INSERT_STMT)
          .bind(
            row_key,
            clean(rec.additive_e_code),
            eNorm(clean(rec.additive_e_code)),
            name,
            name.toLowerCase(),
            clean(rec.additive_synonyms),
            String(rec.additive_is_a_group ?? '').toUpperCase() === 'YES' ? 1 : 0,
            clean(rec.group_members),
            clean(rec.food_category_level),
            clean(rec.food_category),
            clean(rec.food_category_desc),
            clean(rec.restriction_type),
            toNumber(rec.restriction_value),
            clean(rec.restriction_unit),
            clean(rec.restriction_comment),
            clean(rec.legislation_short),
            clean(rec.legislation_reference),
            clean(rec.legislation_oj_ref),
            clean(rec.legislation_application_date),
            clean(rec.legislation_entry_into_force_date),
            clean(rec.fip_url)
          )
      );
    } catch (e) { /* skip malformed lines */ }
  }
  
  console.log(`Processed ${statements.length} records from EU data`);
  
  // Batch in chunks of 100
  const chunk = <T>(a: T[], n: number): T[][] => {
    const out: T[][] = [];
    for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n));
    return out;
  };
  
  for (const batch of chunk(statements, 100)) {
    await (globalThis as any).DB.batch(batch);
  }
  
  console.log('EU import complete');
  
  // Verify
  const count = await (globalThis as any).DB.prepare("SELECT COUNT(*) as count FROM eu_rules").first();
  console.log(`EU rules table now has ${count?.count} records`);
}

main().catch(console.error);