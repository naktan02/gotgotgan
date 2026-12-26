import type { Pool, PoolClient } from 'pg'

import { collectionColorForId } from '../../../application/collection-color.js'
import { collectionVersion } from '../../../application/collection-version.js'
import type { ComposeLists, PersonalPlaceReceipt } from '../../../application/personal-places/commands.js'
import { maximumCopiedPlaceCount as limit, type LibraryWriteRejection } from '../../../domain/collection-first.js'
import {
  recordAppliedLibraryOperation, recordRejectedLibraryOperation, runLibraryOperation,
} from '../postgres-library-operation-receipts.js'
import { detailsJoin } from './details.js'
import { placeConditions } from './find.js'

async function selection(client: PoolClient, input: ComposeLists, sources: string[]) {
  const values: unknown[] = [input.context.memberId, sources]
  const terms = placeConditions(input.filters ?? {}, values)
  if (input.placeIds) terms.push(`p.id = ANY($${values.push(input.placeIds)}::uuid[])`)
  // The first requested list wins each overlap. Input IDs are a set, never a new order.
  const { rows } = await client.query<{ id: string }>(
    `SELECT id FROM (
       SELECT DISTINCT ON (p.id) p.id, s.ordinal, i.position
       FROM unnest($2::uuid[]) WITH ORDINALITY s(id, ordinal)
       JOIN library.collection_items i ON i.collection_id = s.id AND i.excluded_at IS NULL
       JOIN library.personal_places p ON p.membership_id = i.membership_id AND p.id = i.personal_place_id
       ${detailsJoin}
       WHERE ${terms.join(' AND ')}
       ORDER BY p.id, s.ordinal, i.position
     ) chosen ORDER BY ordinal, position, id LIMIT ${limit + 1}`, values,
  )
  return rows.map(row => row.id)
}

async function detach(client: PoolClient, input: ComposeLists, source: string, ids: string[]) {
  const { memberId, occurredAt } = input.context
  const args = [memberId, source, ids]
  // Canonical memberships follow the existing filing command. Private memberships keep
  // their exclusion marker so the next import asks before putting the place back.
  await client.query(
    `DELETE FROM library.collection_place_import_provenance provenance USING library.collection_items i
     WHERE i.membership_id = $1 AND i.collection_id = $2 AND i.personal_place_id = ANY($3::uuid[])
       AND provenance.collection_id = i.collection_id AND provenance.canonical_place_id = i.canonical_place_id`, args)
  const canonical = await client.query(
    `DELETE FROM library.collection_items WHERE membership_id = $1 AND collection_id = $2
     AND personal_place_id = ANY($3::uuid[]) AND canonical_place_id IS NOT NULL AND excluded_at IS NULL`, args)
  const personal = await client.query(
    `UPDATE library.collection_items SET excluded_at = $4, position = NULL
     WHERE membership_id = $1 AND collection_id = $2 AND personal_place_id = ANY($3::uuid[])
       AND canonical_place_id IS NULL AND excluded_at IS NULL`, [...args, occurredAt])
  if ((canonical.rowCount ?? 0) + (personal.rowCount ?? 0) !== ids.length) throw new Error('invalid-move-count')
  await client.query(
    `UPDATE library.collections SET revision = revision + 1,
       updated_at = greatest(updated_at + interval '1 millisecond', $3::timestamptz)
     WHERE owner_membership_id = $1 AND id = $2`, [memberId, source, occurredAt])
}

export function composeLists(pool: Pool, input: ComposeLists) {
  const { context, ...payload } = input
  const { memberId, occurredAt } = context
  const kind = 'personal-place-compose'
  return runLibraryOperation<PersonalPlaceReceipt>(pool, context, kind, payload, async (client, fingerprint) => {
    const operation = { ...context, fingerprint, kind }
    const reject = (rejection: LibraryWriteRejection) =>
      recordRejectedLibraryOperation<PersonalPlaceReceipt>(client, { ...operation, rejection })
    const sources = input.sources.map(s => s.collectionId)
    if (!sources.length || new Set(sources).size !== sources.length || sources.includes(input.collectionId) ||
        (input.mode === 'move' && (sources.length !== 1 || !input.placeIds?.length))) {
      return reject({ code: 'invalid-selection' })
    }
    const { rows } = await client.query<{ id: string; revision: string }>(
      `SELECT id, revision::text FROM library.collections WHERE owner_membership_id = $1
       AND id = ANY($2::uuid[]) ORDER BY id FOR UPDATE`, [memberId, sources])
    if (rows.length !== sources.length) return reject({ code: 'not-found' })
    const revisions = new Map(rows.map(row => [row.id, collectionVersion(row.id, row.revision)]))
    if (input.sources.some(s => revisions.get(s.collectionId) !== s.expectedCollectionRevision)) {
      return reject({ code: 'version-conflict' })
    }
    const ids = await selection(client, input, sources)
    if (ids.length > limit) return reject({ code: 'collection-limit-exceeded', limit })
    if (!ids.length || (input.placeIds && ids.length !== input.placeIds.length)) {
      return reject({ code: 'invalid-selection' })
    }
    const created = await client.query(
      `INSERT INTO library.collections
        (id, owner_membership_id, name, visibility, color_token, created_at, updated_at, revision)
       VALUES ($1,$2,$3,'private',$4,$5,$5,1) ON CONFLICT DO NOTHING`,
      [input.collectionId, memberId, input.name, collectionColorForId(input.collectionId), occurredAt])
    if (!created.rowCount) return reject({ code: 'version-conflict' })
    const added = await client.query(
      `INSERT INTO library.collection_items
        (membership_id, collection_id, personal_place_id, canonical_place_id, position, added_at)
       SELECT $1, $2, p.id, p.canonical_place_id, s.ordinal - 1, $4
       FROM unnest($3::uuid[]) WITH ORDINALITY s(id,ordinal)
       JOIN library.personal_places p ON p.membership_id = $1 AND p.id = s.id`,
      [memberId, input.collectionId, ids, occurredAt])
    if (added.rowCount !== ids.length) throw new Error('invalid-composition-count')
    if (input.mode === 'move') await detach(client, input, sources[0]!, ids)
    return recordAppliedLibraryOperation(client, { ...operation, value: {
      version: collectionVersion(input.collectionId, 1), added: ids, review: [],
      removed: input.mode === 'move' ? ids : [],
    } })
  })
}
