import type { MigrationBuilder } from 'node-pg-migrate'

export function up(pgm: MigrationBuilder): void {
  pgm.sql(`
    CREATE INDEX personal_sources_by_identity ON library.personal_place_sources
      (provider_key, provider_place_id, membership_id, personal_place_id);

    -- The only input to the shared verifier is a provider key and an opaque provider ID.
    CREATE VIEW library.verifiable_sources AS
      SELECT s.membership_id, s.personal_place_id, s.provider_key, s.provider_place_id
      FROM library.personal_place_sources s
      WHERE ((s.provider_key='naver' AND s.provider_place_id ~ '^[1-9][0-9]{0,19}$')
          OR (s.provider_key='google' AND s.provider_place_id ~ '^[A-Za-z0-9_-]+$'));
    CREATE VIEW library.active_check_sources_v1 AS
      SELECT s.provider_key,s.provider_place_id FROM library.verifiable_sources s
      WHERE EXISTS (SELECT 1 FROM library.collection_items i
          WHERE i.membership_id=s.membership_id AND i.personal_place_id=s.personal_place_id
            AND i.excluded_at IS NULL);

    CREATE TABLE library.place_check_requests (
      provider_key text NOT NULL, provider_place_id text NOT NULL,
      next_check_at timestamptz NOT NULL DEFAULT '-infinity',
      PRIMARY KEY (provider_key, provider_place_id)
    );
    CREATE INDEX place_checks_due ON library.place_check_requests (provider_key, next_check_at, provider_place_id);
    CREATE VIEW library.place_check_requests_v1 AS
      SELECT provider_key, provider_place_id, next_check_at FROM library.place_check_requests;
    GRANT SELECT ON library.place_check_requests_v1, library.active_check_sources_v1 TO place_app;
    GRANT UPDATE (next_check_at) ON library.place_check_requests_v1 TO place_app;

    CREATE FUNCTION library.signal_place_checks() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
    BEGIN
      IF TG_OP='UPDATE' THEN
        IF NOT EXISTS (SELECT 1 FROM previous WHERE excluded_at IS NOT NULL) THEN RETURN NULL; END IF;
      END IF;
      INSERT INTO library.place_check_requests AS r (provider_key,provider_place_id)
      SELECT DISTINCT s.provider_key,s.provider_place_id
      FROM added i JOIN library.verifiable_sources s ON s.membership_id=i.membership_id
        AND s.personal_place_id=i.personal_place_id
      WHERE i.excluded_at IS NULL AND i.canonical_place_id IS NULL
      ORDER BY 1,2
      ON CONFLICT (provider_key,provider_place_id) DO UPDATE SET next_check_at='-infinity'
        WHERE r.next_check_at = 'infinity';
      RETURN NULL;
    END $$;
    REVOKE ALL ON FUNCTION library.signal_place_checks() FROM PUBLIC;
    CREATE TRIGGER signal_new_places AFTER INSERT ON library.collection_items
      REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION library.signal_place_checks();
    CREATE TRIGGER signal_restored_places AFTER UPDATE ON library.collection_items
      REFERENCING OLD TABLE AS previous NEW TABLE AS added
      FOR EACH STATEMENT EXECUTE FUNCTION library.signal_place_checks();

    INSERT INTO library.place_check_requests (provider_key,provider_place_id)
      SELECT DISTINCT provider_key,provider_place_id FROM library.active_check_sources_v1;

    CREATE VIEW places.provider_checks_v1 AS
      SELECT i.provider_key,i.external_place_id AS provider_place_id,
        i.canonical_place_id,i.linked_at,c.status
      FROM places.provider_place_identities i JOIN places.canonical_places c ON c.id=i.canonical_place_id;
    GRANT SELECT ON places.provider_checks_v1 TO place_app;

    -- Only the operator can grant or withdraw collection rights. The runtime is read-only.
    CREATE TABLE ingestion.personal_check_grants (
      provider_key text PRIMARY KEY CHECK (provider_key IN ('naver','google')),
      valid_from timestamptz NOT NULL, valid_until timestamptz NOT NULL,
      CHECK (isfinite(valid_from) AND isfinite(valid_until) AND valid_from < valid_until)
    );
    GRANT SELECT ON ingestion.personal_check_grants TO place_app;
    ALTER TABLE ingestion.provider_place_detail_jobs
      ADD COLUMN personal_request boolean NOT NULL DEFAULT false,
      DROP CONSTRAINT provider_place_detail_jobs_state_check,
      ADD CONSTRAINT provider_place_detail_jobs_state_check CHECK (
        state IN ('queued','waiting','leased','completed','failed','cancelled'));
    ALTER TABLE ingestion.provider_place_detail_attempts
      DROP CONSTRAINT provider_place_detail_attempts_outcome_code_check,
      ADD CONSTRAINT provider_place_detail_attempts_outcome_code_check CHECK (
        outcome_code IN ('lease-expired','provider-rate-limited','provider-unavailable',
          'provider-interaction-required','provider-parser-drift','capture-invalid','verification-withdrawn'));
    CREATE INDEX detail_jobs_latest ON ingestion.provider_place_detail_jobs
      (provider_key,provider_place_id,created_at DESC,id DESC);

    CREATE VIEW ingestion.personal_check_eligibility_v1 AS
      SELECT r.provider_key,r.provider_place_id,g.valid_from,g.valid_until,p.linked_at
      FROM library.place_check_requests_v1 r
      JOIN ingestion.personal_check_grants g USING (provider_key)
      LEFT JOIN places.provider_checks_v1 p USING (provider_key,provider_place_id)
      WHERE (p.status IS NULL OR p.status='active')
        AND EXISTS (SELECT 1 FROM library.active_check_sources_v1 a
          WHERE a.provider_key=r.provider_key AND a.provider_place_id=r.provider_place_id);
    GRANT SELECT ON ingestion.personal_check_eligibility_v1 TO place_app;
  `)
}

export function down(pgm: MigrationBuilder): void {
  pgm.sql(`
    DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM ingestion.provider_place_detail_jobs WHERE personal_request) THEN
        RAISE EXCEPTION 'Cannot remove verification while personal detail jobs exist';
      END IF;
    END $$;
    DROP VIEW ingestion.personal_check_eligibility_v1;
    DROP INDEX ingestion.detail_jobs_latest;
    ALTER TABLE ingestion.provider_place_detail_attempts
      DROP CONSTRAINT provider_place_detail_attempts_outcome_code_check,
      ADD CONSTRAINT provider_place_detail_attempts_outcome_code_check CHECK (
        outcome_code IN ('lease-expired','provider-rate-limited','provider-unavailable',
          'provider-interaction-required','provider-parser-drift','capture-invalid'));
    ALTER TABLE ingestion.provider_place_detail_jobs
      DROP COLUMN personal_request,
      DROP CONSTRAINT provider_place_detail_jobs_state_check,
      ADD CONSTRAINT provider_place_detail_jobs_state_check CHECK (
        state IN ('queued','waiting','leased','completed','failed'));
    DROP TABLE ingestion.personal_check_grants;
    DROP VIEW places.provider_checks_v1;
    DROP TRIGGER signal_restored_places ON library.collection_items;
    DROP TRIGGER signal_new_places ON library.collection_items;
    DROP FUNCTION library.signal_place_checks();
    DROP VIEW library.place_check_requests_v1, library.active_check_sources_v1;
    DROP VIEW library.verifiable_sources;
    DROP TABLE library.place_check_requests;
    DROP INDEX library.personal_sources_by_identity;
  `)
}
