const { readFileSync, writeFileSync, appendFileSync } = require('fs');
const { join } = require('path');

const content = readFileSync(join(process.cwd(), '.logs/eu.jsonl'), 'utf-8');
const lines = content.trim().split('\n');

function fnv1a(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

function clean(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  return s === '' ? null : s;
}

function eNorm(code) {
  if (!code) return null;
  const compact = String(code).toLowerCase().replace(/[\s.\-]/g, '');
  if (!compact) return null;
  const m = compact.match(/^e(\d{3,4}[a-z]?)$/);
  return m ? 'e' + m[1] : compact;
}

function toNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') {
    const n = Number(v.replace(/\s/g, '').replace(',', '.'));
    return Number.isFinite(n) && v.trim() !== '' ? n : null;
  }
  return null;
}

// Build the VALUES clause with proper escaping
function buildValueClause(fields, values) {
  return '(' + values.map((v, i) => {
    const val = v[fields[i]];
    if (val === null) return 'NULL';
    if (typeof val === 'number') return String(val);
    // Escape single quotes
    const escaped = String(val).replace(/'/g, "''");
    return "'" + escaped + "'";
  }).join(',') + ')';
}

const sqlFile = '/tmp/import_eu.sql';
const batchSize = 50;
let currentBatch = [];
let totalRecords = 0;

const fields = ['row_key', 'e_code', 'e_norm', 'name', 'name_norm', 'synonyms', 'is_group', 'group_members', 
  'food_category_level', 'food_category', 'food_category_desc', 'restriction_type', 'restriction_value',
  'restriction_unit', 'restriction_comment', 'legislation_short', 'legislation_reference', 'legislation_oj_ref',
  'application_date', 'entry_into_force_date', 'fip_url'];

for (const line of lines) {
  try {
    const rec = JSON.parse(line);
    const name = clean(rec.additive_name);
    if (!name) continue;
    
    const row_key = fnv1a([rec.policy_item_code ?? '', rec.food_category_level ?? '', rec.restriction_type ?? '',
      String(rec.restriction_value ?? ''), rec.restriction_comment ?? '', rec.legislation_short ?? '',
      rec.legislation_application_date ?? ''].join('|'));
    
    const values = {
      row_key,
      e_code: clean(rec.additive_e_code),
      e_norm: eNorm(clean(rec.additive_e_code)),
      name,
      name_norm: name.toLowerCase(),
      synonyms: clean(rec.additive_synonyms),
      is_group: String(rec.additive_is_a_group ?? '').toUpperCase() === 'YES' ? 1 : 0,
      group_members: clean(rec.group_members),
      food_category_level: clean(rec.food_category_level),
      food_category: clean(rec.food_category),
      food_category_desc: clean(rec.food_category_desc),
      restriction_type: clean(rec.restriction_type),
      restriction_value: toNumber(rec.restriction_value),
      restriction_unit: clean(rec.restriction_unit),
      restriction_comment: clean(rec.restriction_comment),
      legislation_short: clean(rec.legislation_short),
      legislation_reference: clean(rec.legislation_reference),
      legislation_oj_ref: clean(rec.legislation_oj_ref),
      application_date: clean(rec.legislation_application_date),
      entry_into_force_date: clean(rec.legislation_entry_into_force_date),
      fip_url: clean(rec.fip_url)
    };
    
    const sql = `INSERT OR REPLACE INTO eu_rules (${fields.join(',')}) VALUES ${buildValueClause(fields, values)};`;
    
    currentBatch.push(sql);
    totalRecords++;
    
    if (currentBatch.length >= batchSize) {
      appendFileSync(sqlFile, currentBatch.join('\n') + '\n');
      currentBatch = [];
    }
  } catch(e) { /* skip */ }
}

if (currentBatch.length > 0) {
  appendFileSync(sqlFile, currentBatch.join('\n') + '\n');
}

console.log(`Generated ${totalRecords} INSERT statements in batches of ${batchSize}`);
console.log(`SQL file written to ${sqlFile}`);