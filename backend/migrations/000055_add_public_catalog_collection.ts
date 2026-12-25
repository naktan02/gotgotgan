import type { MigrationBuilder } from 'node-pg-migrate'

export function up(pgm: MigrationBuilder): void {
  pgm.sql(`
    CREATE TABLE ingestion.public_catalog_runs (
      id uuid PRIMARY KEY,
      source_key text NOT NULL CHECK(source_key ~ '^[a-z][a-z0-9-]{0,62}$'),
      artifact_sha256 text NOT NULL CHECK(artifact_sha256 ~ '^[a-f0-9]{64}$'),
      parser_version text NOT NULL,
      source_basis_date date,
      acquired_at timestamptz NOT NULL,
      staged_at timestamptz,
      completed_at timestamptz,
      UNIQUE NULLS NOT DISTINCT(source_key, artifact_sha256, parser_version, source_basis_date)
    );
    CREATE TABLE ingestion.public_catalog_rows (
      run_id uuid NOT NULL REFERENCES ingestion.public_catalog_runs(id),
      row_number bigint NOT NULL CHECK(row_number > 0),
      external_id text,
      fingerprint text NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{64}$'),
      record jsonb,
      outcome text NOT NULL CHECK(outcome IN ('pending','published','unchanged','held','rejected')),
      reason text,
      place_id uuid,
      PRIMARY KEY(run_id,row_number),
      CHECK ((outcome = 'rejected') = (record IS NULL))
    );
    CREATE INDEX public_catalog_pending ON ingestion.public_catalog_rows(run_id,row_number) WHERE outcome='pending';
    CREATE INDEX public_catalog_source_identity ON ingestion.public_catalog_rows(external_id,run_id) WHERE record IS NOT NULL;
    GRANT SELECT,INSERT,UPDATE ON ingestion.public_catalog_runs,ingestion.public_catalog_rows TO place_app;
    COMMENT ON TABLE ingestion.public_catalog_runs IS 'Operational public dataset receipts. Only fully staged inputs can be published.';
    COMMENT ON TABLE ingestion.public_catalog_rows IS 'Bounded normalized public records and review outcomes, separate from member import jobs.';
  `)
}

export function down(): void {
  throw new Error('Public collection evidence must be preserved; use a forward migration')
}
