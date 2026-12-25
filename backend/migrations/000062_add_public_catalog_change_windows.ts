import type { MigrationBuilder } from 'node-pg-migrate'

export function up(pgm: MigrationBuilder): void {
  pgm.sql(`
    ALTER TABLE ingestion.source_observations DROP CONSTRAINT source_observations_acquisition_kind_check;
    ALTER TABLE ingestion.source_observations ADD CONSTRAINT source_observations_acquisition_kind_check
      CHECK(acquisition_kind IN ('documented-api','dataset-file','account-export','structured-web',
        'browser-network','browser-dom','manual-capture'));
    ALTER TABLE ingestion.public_catalog_runs ADD COLUMN acquisition_kind text
      CHECK(acquisition_kind IN ('documented-api','dataset-file'));
    COMMENT ON COLUMN ingestion.public_catalog_runs.acquisition_kind IS
      'Null preserves legacy observation identity; new acquisitions record their actual transport.';
    CREATE TABLE ingestion.public_catalog_api_windows (
      run_id uuid PRIMARY KEY REFERENCES ingestion.public_catalog_runs(id),
      partition_key text NOT NULL CHECK(partition_key ~ '^[a-f0-9]{64}$'),
      from_inclusive timestamptz NOT NULL,
      to_exclusive timestamptz NOT NULL,
      completed_at timestamptz,
      CHECK(from_inclusive < to_exclusive),
      CHECK(date_trunc('second',from_inclusive)=from_inclusive AND date_trunc('second',to_exclusive)=to_exclusive)
    );
    CREATE TABLE ingestion.public_catalog_checkpoints (
      source_key text NOT NULL CHECK(source_key ~ '^[a-z][a-z0-9-]{0,62}$'),
      partition_key text NOT NULL CHECK(partition_key ~ '^[a-f0-9]{64}$'),
      starts_at timestamptz NOT NULL,
      through_exclusive timestamptz NOT NULL,
      last_run_id uuid NOT NULL REFERENCES ingestion.public_catalog_api_windows(run_id),
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(source_key,partition_key),
      CHECK(starts_at < through_exclusive),
      CHECK(date_trunc('second',starts_at)=starts_at AND date_trunc('second',through_exclusive)=through_exclusive)
    );
    GRANT SELECT,INSERT,UPDATE ON ingestion.public_catalog_api_windows,ingestion.public_catalog_checkpoints TO place_app;
    COMMENT ON TABLE ingestion.public_catalog_checkpoints IS
      'Fully acquired and processed source windows from an explicit initial boundary; not venue closure or universal coverage proof.';
  `)
}

export function down(): void {
  throw new Error('Public change receipts must be preserved; use a forward migration.')
}
