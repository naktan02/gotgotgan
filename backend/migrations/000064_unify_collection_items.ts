import type { MigrationBuilder } from 'node-pg-migrate'

export function up(pgm: MigrationBuilder): void {
  pgm.sql(`
    DROP VIEW library.collection_places;
    DROP TRIGGER bind_legacy_collection_place ON library.collection_items;
    DROP FUNCTION library.bind_legacy_collection_place();
    ALTER TABLE library.collection_items DROP CONSTRAINT collection_places_position_unique;

    -- Keep the owner's visible order, including gaps, when combining position ranges.
    WITH offsets AS (
      SELECT collection_id, max(position) + 1 AS offset_by
      FROM library.collection_items WHERE canonical_place_id IS NOT NULL
      GROUP BY collection_id
    )
    UPDATE library.collection_items i SET position = i.position + offsets.offset_by
    FROM offsets WHERE i.collection_id = offsets.collection_id
      AND i.canonical_place_id IS NULL AND i.position IS NOT NULL;

    ALTER TABLE library.collection_items
      DROP COLUMN legacy_order,
      ADD CONSTRAINT collection_items_position_unique
        UNIQUE (collection_id, position) DEFERRABLE INITIALLY IMMEDIATE;
    GRANT DELETE ON library.collection_items TO place_app;

    -- Resolve one private identity per owner without copying private data from the source.
    CREATE FUNCTION library.add_canonical_items(
      owner_id uuid, target_id uuid, place_ids uuid[], added timestamptz,
      positions integer[] DEFAULT NULL
    ) RETURNS integer LANGUAGE plpgsql AS $$
    DECLARE
      inserted_count integer;
    BEGIN
      PERFORM 1 FROM library.collections
      WHERE id = target_id AND owner_membership_id = owner_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'collection owner mismatch'; END IF;
      IF positions IS NOT NULL AND cardinality(positions) <> cardinality(place_ids) THEN
        RAISE EXCEPTION 'invalid collection positions';
      END IF;

      INSERT INTO library.personal_places (membership_id, canonical_place_id, created_at)
      SELECT DISTINCT owner_id, place_id, added FROM unnest(place_ids) AS src(place_id)
      ORDER BY place_id
      ON CONFLICT (membership_id, canonical_place_id) WHERE canonical_place_id IS NOT NULL
      DO NOTHING;

      WITH requested AS (
        SELECT place_id, min(ordinal) AS ordinal
        FROM unnest(place_ids) WITH ORDINALITY AS src(place_id, ordinal)
        GROUP BY place_id
      ), missing AS (
        SELECT p.id, r.place_id, r.ordinal FROM requested r
        JOIN library.personal_places p ON p.membership_id = owner_id
          AND p.canonical_place_id = r.place_id
        WHERE NOT EXISTS (
          SELECT 1 FROM library.collection_items i
          WHERE i.collection_id = target_id AND i.personal_place_id = p.id
        )
      )
      INSERT INTO library.collection_items (
        membership_id, collection_id, personal_place_id, canonical_place_id, position, added_at
      )
      SELECT owner_id, target_id, id, place_id,
        CASE WHEN positions IS NOT NULL THEN positions[ordinal]
          ELSE (SELECT coalesce(max(position), -1) FROM library.collection_items
                WHERE collection_id = target_id) + row_number() OVER (ORDER BY ordinal)
        END, added
      FROM missing;
      GET DIAGNOSTICS inserted_count = ROW_COUNT;
      RETURN inserted_count;
    END $$;
    REVOKE ALL ON FUNCTION library.add_canonical_items FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION library.add_canonical_items TO place_app;
  `)
}

export function down(): void {
  throw new Error('Unified list positions cannot be split without losing order. Use a forward migration.')
}
