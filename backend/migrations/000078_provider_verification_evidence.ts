import type { MigrationBuilder } from 'node-pg-migrate'

export function up(pgm: MigrationBuilder): void {
  pgm.sql(`
    ALTER TABLE ingestion.provider_place_detail_statuses ADD COLUMN verified_at timestamptz;
    GRANT UPDATE (verified_at) ON ingestion.provider_place_detail_statuses TO place_app;
    CREATE VIEW ingestion.provider_verifications_v1 AS
      SELECT s.provider_key,s.provider_place_id,coalesce(s.verified_at,o.observed_at) AS verified_at,
             s.last_detail_observation_id
      FROM ingestion.provider_place_detail_statuses s
      LEFT JOIN ingestion.source_observations o ON o.id=s.last_detail_observation_id
      WHERE s.verified_at IS NOT NULL OR o.observed_at IS NOT NULL;
    GRANT SELECT ON ingestion.provider_verifications_v1 TO place_app;
  `)
}

export function down(pgm: MigrationBuilder): void {
  pgm.sql(`
    DROP VIEW ingestion.provider_verifications_v1;
    ALTER TABLE ingestion.provider_place_detail_statuses DROP COLUMN verified_at;
  `)
}
