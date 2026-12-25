import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { startPreparedPlaceDatabase } from './support/prepared-place-database.mjs'

test('native Sbiz provinces preserve legacy evidence, repair interrupted projection and constrain actual SQL search', { timeout: 180_000 }, async () => {
  const database = await startPreparedPlaceDatabase('place-sbiz-regions')
  try {
    const ingestion = await import('../../dist/modules/ingestion/index.js')
    const places = await import('../../dist/modules/places/index.js')
    const areas = await import('../../dist/modules/areas/index.js')
    const search = await import('../../dist/modules/search/index.js')
    const { fingerprint } = await import('../../dist/modules/ingestion/application/fingerprint.js')
    const { publicCatalogSource } = await import('../../dist/entrypoints/catalog/public-catalog-sources.js')
    const { createPublicCatalogPublication } = await import('../../dist/entrypoints/catalog/public-catalog-publication.js')
    const { createSbizRegionApplication } = await import('../../dist/entrypoints/catalog/sbiz-region-application.js')
    const areaStore = new areas.PostgresAreaCatalog(database.pool)
    for (const node of areas.koreanPublicSbizAreaNodes) assert.equal(await areas.publishAreaNode(node, areaStore), 'published')
    for (const node of areas.koreanPublicSbizAreaNodes) assert.equal(await areas.publishAreaNode(node, areaStore), 'replayed')
    const versions = await areaStore.listCurrentVersions()
    assert.equal(versions.length, 17)
    const byKey = new Map(versions.map(node => [node.key, node]))
    for (const expected of areas.koreanPublicSbizAreaNodes) assert.deepEqual(byKey.get(expected.key), expected)
    const vocabulary = { listAreas: async () => areas.reviewedKoreanPublicSbizAreaVocabulary(await areaStore.listCurrentVersions()), listTaxonomies: async () => [] }
    assert.equal((await vocabulary.listAreas()).filter(node => node.searchAliases?.length).length, 16)
    const store = new ingestion.PostgresPublicCatalogStore(database.pool)
    const observationStore = new ingestion.PostgresIngestionStore(database.pool)
    const knowledgeStore = new places.PostgresCanonicalPlaceKnowledgeStore(database.pool)
    const knowledge = places.createCanonicalPlaceKnowledge(knowledgeStore)
    const publisher = await createPublicCatalogPublication(database.pool)
    const dependencies = createSbizRegionApplication(database.pool)
    const fixtures = []
    for (const [index, code, name, modern] of [[1, '11', '이마트 서울검증', false], [2, '26', '이마트 부산검증', false],
      [3, '26', '서울 이마트', true], [4, '11', 'CAS 검증', true]]) {
      const province = areas.koreanPublicSbizProvinceDefinitions.find(node => node.code === code)
      const raw = { 상가업소번호: `REGION-FIXTURE-${index}`, 상호명: name,
        도로명주소: `${province.officialName} 검증로 ${index}`, 위도: code === '11' ? '37.5' : '35.2', 경도: code === '11' ? '127' : '129',
        상권업종소분류코드: 'G20901', 상권업종소분류명: '슈퍼마켓',
        시도코드: code, 시도명: province.officialName, 시군구코드: `${code}110`, 시군구명: '검증구',
        행정동코드: `${code}110100`, 행정동명: '검증동', 법정동코드: `${code}11010100`, 법정동명: '검증동' }
      const normalized = ingestion.normalizePublicCatalogRow(raw, publicCatalogSource('sbiz'))
      assert.equal(normalized.outcome, 'accepted')
      let run = await store.openRun({ id: randomUUID(), sourceKey: 'kr-sbiz', artifactSha256: String(index).repeat(64),
        parserVersion: 'public-catalog.v1', sourceBasisDate: '2026-06-30', acquiredAt: '2026-10-01T19:00:16.543Z',
        ...(modern ? { acquisitionKind: 'dataset-file' } : {}) })
      async function* input() { yield { rowNumber: 2, result: normalized } }
      await ingestion.stagePublicCatalog(run, input(), store)
      run = await store.openRun(run)
      await ingestion.processPublicCatalog(run, store, publisher, 1)
      const record = normalized.record
      const originalId = ingestion.publicCatalogUuid('public-observation', run.id, record.externalId, record.fingerprint)
      const original = (await observationStore.readSourceObservations([originalId]))[0]
      assert.equal(original.acquisitionKind, modern ? 'dataset-file' : 'documented-api')
      assert.equal(original.confidence, 0.85)
      assert.equal(Object.hasOwn(original.facts, 'collection'), modern)
      const linked = await dependencies.resolveProviderIdentity({ providerKey: 'kr-sbiz', externalPlaceId: record.externalId })
      assert.equal(linked.status, 'linked')
      const current = (await knowledge.readCurrentProfile(linked.placeId)).currentProfile
      const regionEvidence = ingestion.decodePublicSbizRegionEvidence({ row: raw, record, resolveProvince: areas.resolveKoreanPublicSbizProvince,
        sourceBinding: { sourceKey: 'kr-sbiz', family: 'sbiz', rightsProfileKey: record.rights.profileKey, acquisitionKind: 'dataset-file',
          runId: run.id, artifactSha256: run.artifactSha256, artifactRelativePath: `fixtures/${index}.csv`, rowNumber: 2,
          sourceBasisDate: run.sourceBasisDate, acquiredAt: run.acquiredAt, provincePolicyVersion: areas.koreanPublicSbizProvincePolicy.version,
          administrativeEffectiveAt: areas.koreanPublicSbizProvincePolicy.administrativeEffectiveAt } })
      assert.equal(regionEvidence.outcome, 'accepted')
      const plan = { schemaVersion: 'public-catalog.sbiz-region-application.v1', planSha256: 'b'.repeat(64), sourceRun: run,
        record, regionEvidence, expectedCurrentProfile: current, observedAt: areas.koreanPublicSbizProvincePolicy.administrativeEffectiveAt,
        acquiredAt: '2026-10-02T09:00:00.000Z', recordedAt: '2026-10-02T09:00:00.000Z' }
      fixtures.push({ plan, original, originalId, placeId: linked.placeId, code })
    }
    const counts = async () => (await database.pool.query(`SELECT (SELECT count(*)::int FROM ingestion.source_observations) observations,
      (SELECT count(*)::int FROM places.canonical_place_profile_revisions) profiles,
      (SELECT count(*)::int FROM search.place_documents) documents`)).rows[0]
    assert.deepEqual(await counts(), { observations: 4, profiles: 4, documents: 4 })
    const first = fixtures[0]
    await assert.rejects(() => ingestion.applySbizRegionEvidence(first.plan, { ...dependencies,
      projectProfile: async () => { throw new Error('interrupted projection') } }), /interrupted projection/)
    assert.equal((await knowledge.readCurrentProfile(first.placeId)).currentProfile.revision, 2)
    assert.equal((await database.pool.query('SELECT canonical_profile_revision FROM search.place_documents WHERE place_id=$1', [first.placeId])).rows[0].canonical_profile_revision, '1')
    assert.equal((await ingestion.applySbizRegionEvidence(first.plan, dependencies)).outcome, 'replayed')
    for (const fixture of fixtures.slice(1, 3)) assert.equal((await ingestion.applySbizRegionEvidence(fixture.plan, dependencies)).outcome, 'published')
    for (const fixture of fixtures.slice(0, 3)) {
      const current = (await knowledge.readCurrentProfile(fixture.placeId)).currentProfile
      const { areaAssignments: oldAreas, ...before } = fixture.plan.expectedCurrentProfile.profile
      const { areaAssignments: newAreas, ...after } = current.profile
      assert.deepEqual(after, before)
      assert.equal(oldAreas.length, 0)
      assert.deepEqual(newAreas.map(({ key, version, role }) => ({ key, version, role })), [{ key: `kr-public-sbiz:adm1:${fixture.code}`, version: 1, role: 'primary' }])
      assert.deepEqual((await observationStore.readSourceObservations([fixture.originalId]))[0], fixture.original)
      assert.equal(current.revision, 2)
      assert.equal((await ingestion.applySbizRegionEvidence(fixture.plan, dependencies)).outcome, 'replayed')
    }
    assert.deepEqual(await counts(), { observations: 7, profiles: 7, documents: 4 })
    const fourth = fixtures[3]
    const changed = await knowledge.publishProfile({ schemaVersion: 'catalog-publish-profile-command.v1', commandId: randomUUID(),
      placeId: fourth.placeId, expectedRevision: 1, policyVersion: 'korean-public-catalog.v1', rationale: 'Independent later profile decision',
      evidenceAssertionIds: fourth.plan.expectedCurrentProfile.evidenceAssertionIds, profile: fourth.plan.expectedCurrentProfile.profile },
    { actor: { kind: 'policy', reference: 'korean-public-catalog.v1' } })
    assert.equal(changed.outcome, 'accepted')
    const beforeHeld = await counts()
    assert.deepEqual(await ingestion.applySbizRegionEvidence(fourth.plan, dependencies), { outcome: 'held', placeId: fourth.placeId, reason: 'pinned-profile-changed' })
    assert.deepEqual(await counts(), beforeHeld)
    const find = search.createCatalogPlaceSearch({ source: new search.PostgresLocalSearch(database.pool), vocabulary })
    const input = { query: '서울 이마트', excludedTokenIds: [], limit: 100 }
    const abbreviated = await find(input)
    const official = await find({ ...input, query: '서울특별시 이마트' })
    assert.deepEqual(abbreviated.items.map(item => item.placeId), [first.placeId])
    assert.deepEqual(official.items.map(item => item.placeId), [first.placeId])
    const areaToken = abbreviated.interpretation.tokens.find(token => token.kind === 'area')
    const all = await find({ ...input, excludedTokenIds: [areaToken.tokenId] })
    assert.equal(all.items.length, 3)
    assert((await find({ ...input, intent: 'name' })).items.some(item => item.placeId === fixtures[2].placeId))
    assert.equal((await find({ ...input, bounds: { west: 128.5, south: 35, east: 129.5, north: 35.5 } })).items.length, 0)
    const map = search.createCatalogPlaceMapSearchV3({ source: new search.PostgresCatalogMapSearchV3(database.pool), vocabulary })
    const mapResult = await map({ query: input.query, excludedTokenIds: [], viewport: { west: 124, south: 33, east: 132, north: 39 }, zoom: 12, maxFeatures: 100 })
    assert.equal(mapResult.coverage.matchingPlaceCount, 1)
    assert.equal(mapResult.features[0].placeId, first.placeId)
    const projected = (await database.pool.query(`SELECT area_key,area_version,area_label,attributions,operational_status,
      ST_X(location) longitude,ST_Y(location) latitude FROM search.place_documents WHERE place_id=$1`, [first.placeId])).rows[0]
    assert.equal(projected.area_key, 'kr-public-sbiz:adm1:11')
    assert.equal(Number(projected.area_version), 1)
    assert.equal(projected.area_label, '서울특별시')
    assert.equal(projected.operational_status, null)
    assert.equal(projected.attributions.length, 1)
    assert.deepEqual({ longitude: projected.longitude, latitude: projected.latitude }, first.plan.record.location)
    assert.equal(fingerprint((await observationStore.readSourceObservations([first.originalId]))[0]), fingerprint(first.original))
    await assert.rejects(() => observationStore.readSourceObservations(Array.from({ length: 2001 }, () => randomUUID())), /bound/)
  } finally { await database.close() }
})
