#!/usr/bin/env python3
"""
Fast EU data import script for SQLite local database.
Processes the EU JSONL file directly without wrangler overhead.
"""
import json
import sqlite3
import os

DB_PATH = "/home/fahad/Desktop/innoai/Inno-AI/.wrangler/state/v3/d1/miniflare-D1DatabaseObject/175712c3a84673dbc471e6caddc618a9c15164a5b5d41bdab0cb7b1c6b258785.sqlite"
EU_JSONL = "/home/fahad/Desktop/innoai/Inno-AI/.logs/eu.jsonl"

def main():
    # Check current count
    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()
    cursor.execute("SELECT COUNT(*) FROM eu_rules")
    current_count = cursor.fetchone()[0]
    print(f"Current EU rules count: {current_count}")
    
    if current_count >= 15768:
        print("Already have all 15,768 records!")
        conn.close()
        return
    
    # Read EU data
    records = []
    with open(EU_JSONL, 'r') as f:
        for line in f:
            if line.strip():
                records.append(json.loads(line))
    
    print(f"Total records in JSONL: {len(records)}")
    
    # Insert missing records
    inserted = 0
    for record in records:
        cursor.execute(
            "SELECT COUNT(*) FROM eu_rules WHERE row_key = ?",
            (record.get('row_key'),)
        )
        if cursor.fetchone()[0] == 0:
            # Handle null values for NOT NULL constraints
            name = record.get('name') or ''
            name_norm = record.get('name_norm') or ''
            is_group = record.get('is_group') or 0
            
            cursor.execute("""
                INSERT OR REPLACE INTO eu_rules 
                (row_key, e_code, e_norm, name, name_norm, synonyms, is_group, group_members,
                 food_category_level, food_category, food_category_desc, restriction_type,
                 restriction_value, restriction_unit, restriction_comment, legislation_short,
                 legislation_reference, legislation_oj_ref, application_date, 
                 entry_into_force_date, fip_url)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """, (
                record.get('row_key'),
                record.get('e_code'),
                record.get('e_norm'),
                name,
                name_norm,
                record.get('synonyms'),
                is_group,
                record.get('group_members'),
                record.get('food_category_level'),
                record.get('food_category'),
                record.get('food_category_desc'),
                record.get('restriction_type'),
                record.get('restriction_value'),
                record.get('restriction_unit'),
                record.get('restriction_comment'),
                record.get('legislation_short'),
                record.get('legislation_reference'),
                record.get('legislation_oj_ref'),
                record.get('application_date'),
                record.get('entry_into_force_date'),
                record.get('fip_url')
            ))
            inserted += 1
            
            if inserted % 500 == 0:
                conn.commit()
                print(f"Inserted {inserted} new records...")
    
    conn.commit()
    conn.close()
    print(f"Complete! Inserted {inserted} new records total.")

if __name__ == "__main__":
    main()