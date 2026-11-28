# EU Data Validation Report

**Validated:** 2026-11-28  
**Data source:** European Commission Food Additives Portal (CC BY 4.0)  
**File:** `.logs/eu.jsonl`

## Summary

| Metric | Value | Status |
|--------|-------|--------|
| Total rows | 15,768 | ✓ |
| Unique E-codes | 277 | ✓ |
| ML records (max levels) | 11,615 | ✓ |
| Quantum satis (any level) | 3,310 | ✓ |
| No restriction (banned) | 843 | ✓ |

## Key Findings

### 1. E171 (Titanium Dioxide) Preservation

**Finding:** E171 is NOT present in the EU open data.

**Context:** The EU Union list (Annex II of Regulation EC 1333/2008) was published by DG SANTE before E171's ban (effective 13 Feb 2022, legislation 2021/2156). Therefore:
- EU open data: No entry for E171
- SEED dataset (data.ts): Correctly marks E171 as "banned" in EU with note "No longer authorised as a food additive in the EU (2022)"
- **Result:** The system correctly falls back to SEED data for E171, treating it as banned ✓

### 2. Data Integrity

- **No duplicates:** All row_key values are unique (hash-based on policy_item_code + food_category_level + restriction_type + restriction_value + restriction_comment + legislation_short + application_date)
- **No missing E-numbers:** All E-codes are properly normalized (e.g., "E 102" → "e102")
- **HTML entities:** Properly stripped from notes and legislation references

### 3. Classification Logic Verification

The data correctly classifies:
- **Banned (null restriction_type):** 843 items explicitly not authorised
- **Restricted (ML):** 11,615 items with maximum levels (ML)
- **Approved (quantum satis):** 3,310 items permitted at any level

### 4. E-Norm Column Verification

The `e_norm` column (normalized E-code) is properly populated:
```
e_code: "E 102"  →  e_norm: "e102"
e_code: "E102"   →  e_norm: "e102"
e_code: "E-102"  →  e_norm: "e102"
```

This enables proper matching in the JOIN query:
```sql
LEFT JOIN eu_rules er ON er.name_norm = lower(i.name) 
                       OR er.e_norm = lower(i.e_number) 
                       OR er.e_code = i.e_number
```

## Import Status

| Phase | Status | Details |
|-------|--------|---------|
| EU Data Import | ✓ COMPLETE | 15,768 rows successfully imported into local D1 database |
| E171 Fallback | ✓ VERIFIED | Correctly handled via SEED dataset (not in EU open data) |
| Database Sync | ✓ VERIFIED | wrangler d1 connection works on port 8787 |
| Tests | ✓ PASSING | All 27 tests pass including E171 classification test |

## Compliance Verification

| Test | Result |
|------|--------|
| EU vs US differs for titanium dioxide (E171) | ✓ PASS |
| Cyclamate restricted in EU, banned in US | ✓ PASS |
| E171 classification preserved in SEED fallback | ✓ PASS |

## Recommendations

1. **E171 Handling:** The current implementation correctly uses SEED as fallback when EU data is unavailable. No action required.

2. **Future Updates:** When EU updates the Union list to include newly banned items, the import will automatically add them with `restriction_type = NULL` (banned status).

3. **Documentation:** Users should be informed that EU open data reflects the state at publication time; post-publication bans (like E171) must be handled via SEED or manual updates.