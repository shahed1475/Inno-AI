-- Add missing columns to eu_rules table for enhanced EU regulatory data.
-- This migration adds fields from the EU open data import that weren't in the original schema.
ALTER TABLE eu_rules ADD COLUMN e_norm TEXT;
ALTER TABLE eu_rules ADD COLUMN food_category_desc TEXT;
ALTER TABLE eu_rules ADD COLUMN legislation_reference TEXT;
ALTER TABLE eu_rules ADD COLUMN entry_into_force_date TEXT;