import type { Pool } from 'pg'

import { collectionVersion, readCollectionRevision } from '../../../application/collection-version.js'
import type {
  PersonalPlace, PersonalPlaceChange, PersonalPlaceReceipt, PersonalPlaces,
} from '../../../application/personal-places/commands.js'
import type { LibraryWriteRejection } from '../../../domain/collection-first.js'
import {
  recordAppliedLibraryOperation,
  recordRejectedLibraryOperation,
  runLibraryOperation,
} from '../postgres-library-operation-receipts.js'
import { savePlaces } from './save.js'
import { changeSelection } from './selection.js'

export class PostgresPersonalPlaces implements PersonalPlaces {
  constructor(private readonly pool: Pool) {}

  change(input: PersonalPlaceChange) {
    const { context, ...payload } = input
    const { collectionId, expectedVersion } = input
    const kind = 'personal-place-' + input.kind
    return runLibraryOperation<PersonalPlaceReceipt>(this.pool, context, kind, payload, async (client, fingerprint) => {
      const operation = { ...context, kind, fingerprint }
      const reject = (rejection: LibraryWriteRejection) =>
        recordRejectedLibraryOperation<PersonalPlaceReceipt>(client, { ...operation, rejection })
      const current = await client.query<{ revision: string }>(
        `SELECT revision::text FROM library.collections
         WHERE id = $1::uuid AND owner_membership_id = $2::uuid FOR UPDATE`,
        [collectionId, context.memberId],
      )
      const revision = current.rows[0]?.revision
      if (revision === undefined) return reject({ code: 'not-found' })
      if (readCollectionRevision(expectedVersion, collectionId) !== revision) {
        return reject({ code: 'version-conflict' })
      }
      const count = input.kind === 'save' ? input.items.length : input.placeIds.length
      if (!count || count > 1000) return reject({ code: 'invalid-selection' })
      const changes = input.kind === 'save'
        ? await savePlaces(client, context, collectionId, input.items)
        : await changeSelection(client, input)
      if (!changes) return reject({ code: 'invalid-selection' })
      let version = expectedVersion
      if (changes.added.length || changes.removed.length) {
        const updated = await client.query<{ revision: string }>(
          `UPDATE library.collections SET revision = revision + 1,
               updated_at = greatest(updated_at + interval '1 millisecond', $2::timestamptz)
           WHERE id = $1::uuid RETURNING revision::text`,
          [collectionId, context.occurredAt],
        )
        version = collectionVersion(collectionId, updated.rows[0]!.revision)
      }
      return recordAppliedLibraryOperation(client, { ...operation, value: { ...changes, version } })
    })
  }

  async list({ memberId, collectionId, reviewIds }: Parameters<PersonalPlaces['list']>[0]) {
    const result = await this.pool.query<PersonalPlace & { revision: string }>(
      `SELECT c.revision::text, p.id, p.display_name AS name, p.note,
              p.canonical_place_id AS "canonicalPlaceId"
       FROM library.collections c
       LEFT JOIN library.collection_items i
         ON i.collection_id = c.id AND (
           ($3::uuid[] IS NULL AND i.excluded_at IS NULL)
           OR (i.personal_place_id = ANY($3::uuid[]) AND i.excluded_at IS NOT NULL)
         )
       LEFT JOIN library.personal_places p
         ON p.membership_id = c.owner_membership_id AND p.id = i.personal_place_id
       WHERE c.id = $1::uuid AND c.owner_membership_id = $2::uuid
       ORDER BY i.legacy_order DESC, i.position, i.personal_place_id`,
      [collectionId, memberId, reviewIds ?? null],
    )
    if (!result.rows[0]) return undefined
    return {
      version: collectionVersion(collectionId, result.rows[0].revision),
      items: result.rows.flatMap(({ revision, ...item }) => item.id === null ? [] : [item]),
    }
  }

  async search({ memberId, scope, query }: Parameters<PersonalPlaces['search']>[0]) {
    const result = await this.pool.query<PersonalPlace>(
      `SELECT p.id, p.display_name AS name, p.note, p.canonical_place_id AS "canonicalPlaceId"
       FROM library.personal_places p
       WHERE p.membership_id = $1::uuid
         AND ($2 = 'history' OR EXISTS (
           SELECT 1 FROM library.collection_items i
           WHERE i.membership_id = p.membership_id AND i.personal_place_id = p.id
             AND i.excluded_at IS NULL
         ))
         AND strpos(lower(concat_ws(' ', p.display_name, p.note)), lower($3)) > 0
       ORDER BY p.created_at DESC, p.id LIMIT 100`,
      [memberId, scope, query.trim()],
    )
    return result.rows
  }
}
