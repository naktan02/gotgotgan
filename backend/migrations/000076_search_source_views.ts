import type { MigrationBuilder } from 'node-pg-migrate'

export function up(pgm: MigrationBuilder): void {
  pgm.sql(`
    CREATE VIEW places.search_changes_v1 AS
      SELECT sequence, canonical_place_id FROM places.canonical_place_catalog_changes;
    CREATE VIEW places.search_names_v1 AS
      SELECT identity.canonical_place_id, assertion.text_value AS name
      FROM places.canonical_place_fact_assertion_batches AS batch
      JOIN places.canonical_place_fact_assertions AS assertion ON assertion.batch_id = batch.id
      JOIN places.provider_place_identities AS identity
        ON identity.provider_key = batch.provider_key AND identity.external_place_id = batch.external_place_id
      WHERE batch.subject_kind = 'provider-identity' AND batch.rights_profile_key = 'basic-place-disclosure.v1'
        AND assertion.fact_kind = 'name' AND assertion.text_value IS NOT NULL;
    CREATE VIEW taxonomy.search_nodes_v1 AS
      SELECT node_key, version, kind, label FROM taxonomy.node_versions;
    CREATE VIEW areas.search_labels_v1 AS
      SELECT area_key, version, localized_names->>default_language_tag AS label FROM areas.area_node_versions;
    GRANT SELECT ON places.search_changes_v1, places.search_names_v1, taxonomy.search_nodes_v1,
      areas.search_labels_v1 TO place_app;
  `)
}

export function down(pgm: MigrationBuilder): void {
  pgm.sql(`
    DROP VIEW places.search_changes_v1, places.search_names_v1, taxonomy.search_nodes_v1, areas.search_labels_v1;
  `)
}
