import type { Pool, PoolClient } from 'pg'

import { inTransaction } from '../../../../platform/database/transaction.js'
import type { ProviderPlaceDetailJobStore } from '../../application/ports/provider-place-detail.js'

type Schedule = Parameters<ProviderPlaceDetailJobStore['scheduleStale']>[0]

// Only the job alias and SQL parameter positions are supplied by this adapter.
export function allowedJob(at: '$3' | '$4') {
  return `(NOT job.personal_request OR EXISTS (
    SELECT 1 FROM ingestion.personal_check_eligibility_v1 e
    WHERE e.provider_key=job.provider_key AND e.provider_place_id=job.provider_place_id
      AND e.valid_from <= ${at}::timestamptz AND e.valid_until > ${at}::timestamptz
      AND (e.linked_at IS NULL OR e.linked_at < job.created_at)
  ))`
}

async function cancelWithdrawn(client: PoolClient, input: Schedule) {
  await client.query(
    `WITH withdrawn AS (
       SELECT job.id FROM ingestion.provider_place_detail_jobs job
       WHERE job.personal_request AND job.provider_key=ANY($1::text[])
         AND job.state IN ('queued','waiting','leased') AND NOT ${allowedJob('$3')}
       ORDER BY job.id LIMIT $2 FOR UPDATE OF job SKIP LOCKED
     ), cancelled AS (
       UPDATE ingestion.provider_place_detail_jobs job
       SET state='cancelled', lease_owner=NULL, lease_expires_at=NULL, updated_at=$3::timestamptz
       FROM withdrawn w WHERE job.id=w.id
       RETURNING job.id,job.provider_key,job.provider_place_id,job.lease_generation
     ), ended AS (
       UPDATE ingestion.provider_place_detail_attempts a SET outcome_kind='failure',
         outcome_code='verification-withdrawn', retryable=false, finished_at=$3::timestamptz
       FROM cancelled c WHERE a.job_id=c.id AND a.generation=c.lease_generation AND a.finished_at IS NULL
     )
     UPDATE library.place_check_requests_v1 r SET next_check_at='-infinity'
     FROM cancelled c WHERE r.provider_key=c.provider_key AND r.provider_place_id=c.provider_place_id`,
    [input.providerKeys, input.limit, input.scheduledAt],
  )
}

// Check only due identity keys, never scan the members' lists. Fresh identities sleep until expiry.
// A stale or missing identity is scheduled once even when many owners save it simultaneously.
export function schedulePersonalChecks(pool: Pool, input: Schedule) {
  return inTransaction(pool, async client => {
    await cancelWithdrawn(client, input)
    const { rows } = await client.query<{ provider_key: string; provider_place_id: string }>(
      `WITH due AS MATERIALIZED (
         SELECT r.provider_key,r.provider_place_id
         FROM library.place_check_requests_v1 r JOIN ingestion.personal_check_grants g USING (provider_key)
         WHERE r.provider_key=ANY($1::text[]) AND r.next_check_at <= $3::timestamptz
           AND g.valid_from <= $3::timestamptz AND g.valid_until > $3::timestamptz
         ORDER BY r.next_check_at,r.provider_key,r.provider_place_id LIMIT $4 FOR UPDATE OF r SKIP LOCKED
       ), inspected AS (
         SELECT d.provider_key,d.provider_place_id,e.valid_until IS NOT NULL AS allowed,
           greatest(e.linked_at,s.verified_at,ob.observed_at,
             CASE WHEN s.status='available' AND ob.id IS NULL THEN s.updated_at END,
             CASE WHEN j.state='failed' THEN j.updated_at END) AS checked_at,
           j.state,j.failure_code
         FROM due d LEFT JOIN ingestion.personal_check_eligibility_v1 e USING (provider_key,provider_place_id)
         LEFT JOIN ingestion.provider_place_detail_statuses s USING (provider_key,provider_place_id)
         LEFT JOIN ingestion.source_observations ob ON ob.id=s.last_detail_observation_id
         LEFT JOIN LATERAL (
           SELECT state,failure_code,updated_at FROM ingestion.provider_place_detail_jobs job
           WHERE job.provider_key=d.provider_key AND job.provider_place_id=d.provider_place_id
           ORDER BY created_at DESC,id DESC LIMIT 1
         ) j ON true
       ), decision AS (
         SELECT *, CASE
           WHEN NOT allowed THEN 'infinity'::timestamptz
           WHEN state='failed' AND failure_code NOT IN ('provider-unavailable','provider-rate-limited')
             THEN 'infinity'::timestamptz
           WHEN checked_at > $2::timestamptz THEN checked_at + ($3::timestamptz - $2::timestamptz)
           ELSE $3::timestamptz END AS ready_at
         FROM inspected
       ), advanced AS (
         UPDATE library.place_check_requests_v1 r SET next_check_at=
           CASE WHEN d.ready_at <= $3::timestamptz THEN $3::timestamptz + ($3::timestamptz - $2::timestamptz)
                ELSE d.ready_at END
         FROM decision d WHERE r.provider_key=d.provider_key AND r.provider_place_id=d.provider_place_id
         RETURNING d.provider_key,d.provider_place_id,d.ready_at,d.state
       )
       SELECT provider_key,provider_place_id FROM advanced
       WHERE ready_at <= $3::timestamptz AND coalesce(state,'') NOT IN ('queued','waiting','leased')
       ORDER BY provider_key,provider_place_id`,
      [input.providerKeys, input.staleBefore, input.scheduledAt, input.limit],
    )
    if (!rows.length) return 0
    const values = [JSON.stringify(rows), input.scheduledAt]
    await client.query(
      `INSERT INTO ingestion.provider_place_detail_statuses AS s
        (provider_key,provider_place_id,status,requested_at,updated_at)
       SELECT provider_key,provider_place_id,'pending',$2,$2 FROM jsonb_to_recordset($1)
         i(provider_key text,provider_place_id text) ORDER BY 1,2
       ON CONFLICT (provider_key,provider_place_id) DO UPDATE SET status='pending',updated_at=$2
         WHERE s.status='unavailable'`, values)
    const queued = await client.query(
      `INSERT INTO ingestion.provider_place_detail_jobs
         (id,provider_key,provider_place_id,state,available_at,observation_id,candidate_id,created_at,updated_at,personal_request)
       SELECT gen_random_uuid(),provider_key,provider_place_id,'queued',$2,gen_random_uuid(),gen_random_uuid(),$2,$2,true
       FROM jsonb_to_recordset($1) i(provider_key text,provider_place_id text) ORDER BY 2,3
       ON CONFLICT (provider_key,provider_place_id) WHERE state IN ('queued','waiting','leased') DO NOTHING`,
      values)
    return queued.rowCount ?? 0
  })
}
