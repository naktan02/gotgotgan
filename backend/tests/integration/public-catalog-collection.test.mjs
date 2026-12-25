import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID, createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import os from 'node:os'
import { startPreparedPlaceDatabase } from './support/prepared-place-database.mjs'

test('public snapshots stage completely, publish real fields, resume safely and do not grow on unchanged replay', {timeout:180_000}, async()=>{
  const database = await startPreparedPlaceDatabase('gotgotgan-public-catalog')
  try {
    const {PostgresPublicCatalogStore,stagePublicCatalog,processPublicCatalog} = await import('../../dist/modules/ingestion/index.js')
    const {createPublicCatalogPublication,publicCatalogUuid} = await import('../../dist/entrypoints/catalog/public-catalog-publication.js')
    const store = new PostgresPublicCatalogStore(database.pool)
    const fingerprint = value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
    const makeRecord = (externalId,name,location,status='unknown')=>{
      const row={sourceKey:'kr-city-parks',externalId,name,roadAddress:'서울 테스트로 1',location,
        category:{label:'도시공원'},operationalStatus:status,sourceStatus:{scope:'venue',state:'present'},
        sourceBasisDate:'2026-09-01',rights:{profileKey:'korean-public-basic.v1',licenseUrl:'https://www.data.go.kr/ugs/selectPortalPolicyView.do'},
        attributes:{sourceFamily:'standard'},qualityIssues:[]}
      return {...row,fingerprint:fingerprint(row)}
    }
    const records=[makeRecord('01','검증 도시공원',{latitude:37.5,longitude:127}),makeRecord('02','좌표 없는 공원',undefined),
      makeRecord('03','휴장 공원',{latitude:37.51,longitude:127.01},'temporarily-closed')]
    const run=await store.openRun({id:randomUUID(),sourceKey:'kr-city-parks',artifactSha256:'a'.repeat(64),parserVersion:'public-catalog.v1',
      acquiredAt:'2026-10-01T00:00:00Z'})
    async function* input(){for(let index=0;index<records.length;index++)yield {rowNumber:index+2,result:{outcome:'accepted',record:records[index]}}}
    await stagePublicCatalog(run,input(),store)
    assert.equal((await store.pending(run.id,100)).length,3)
    await assert.rejects(()=>processPublicCatalog(run,store,awaitPublisher()),/fully staged/)
    function awaitPublisher(){return {isCurrentIdentity:async()=>false,publish:async()=>{throw new Error('must not publish')}}}
    const staged=await store.openRun(run)
    const publisher=await createPublicCatalogPublication(database.pool)
    let failure=true
    await assert.rejects(()=>processPublicCatalog(staged,store,{...publisher,publish:async(record,context)=>{
      const result=await publisher.publish(record,context)
      if(failure){failure=false;throw new Error('simulated consumer interruption')}
      return result
    }},1),error=>error.code==='PUBLIC_CATALOG_ROW_FAILED' && error.rowNumber===2 && /simulated/.test(error.cause?.message))
    await processPublicCatalog(staged,store,publisher,1)
    const counts=await database.pool.query(`SELECT (SELECT count(*) FROM places.canonical_places)::int AS places,
      (SELECT count(*) FROM places.canonical_place_profile_revisions)::int AS profiles,
      (SELECT count(*) FROM search.place_documents)::int AS documents`)
    assert.deepEqual(counts.rows[0],{places:3,profiles:3,documents:3})
    const second=await store.openRun({...run,id:randomUUID(),artifactSha256:'b'.repeat(64),acquiredAt:'2026-10-02T00:00:00Z'})
    await stagePublicCatalog(second,input(),store)
    await processPublicCatalog(await store.openRun(second),store,publisher,1)
    assert.equal((await database.pool.query('SELECT count(*)::int n FROM places.canonical_place_profile_revisions')).rows[0].n,3)
    const result=await database.pool.query(`SELECT display_name,operational_status,ST_X(location) longitude,ST_Y(location) latitude
      FROM search.place_documents ORDER BY display_name`)
    assert.equal(result.rows.find(row=>row.display_name==='휴장 공원').operational_status,'temporarily-closed')
    assert.equal(result.rows.find(row=>row.display_name==='좌표 없는 공원').latitude,null)
    const incomplete=await store.openRun({...run,id:randomUUID(),artifactSha256:'c'.repeat(64)})
    await assert.rejects(()=>stagePublicCatalog(incomplete,input(),store,async()=>{throw new Error('changed artifact')}),/changed artifact/)
    assert.equal((await store.openRun(incomplete)).staged,false)

    const conflictRun = await store.openRun({...run,id:randomUUID(),artifactSha256:'d'.repeat(64)})
    const older = makeRecord('04','영업 상태 충돌 공원',{latitude:37.5,longitude:127},'operating')
    const newerFacts = {...older,operationalStatus:'permanently-closed',sourceBasisDate:'2026-10-01'}
    delete newerFacts.fingerprint
    const newer = {...newerFacts,fingerprint:fingerprint(newerFacts)}
    const duplicate = makeRecord('05','정확 중복 공원',{latitude:37.5,longitude:127})
    const duplicateRows = [older,newer,duplicate,duplicate].map((record,index)=>({rowNumber:index+2,result:{outcome:'accepted',record}}))
    await store.stage(conflictRun.id,duplicateRows)
    await assert.rejects(()=>store.finishStaging(conflictRun.id,999),/row count mismatch/)
    assert.equal((await store.pending(conflictRun.id,100)).length,4)
    assert.equal((await store.openRun(conflictRun)).staged,false)
    let duplicateQuery
    const measuredStore = new PostgresPublicCatalogStore({connect:async()=>{
      const client=await database.pool.connect()
      return {query:async(sql,parameters)=>{
        if(sql.includes('WITH duplicate_ids')) duplicateQuery={sql,parameters}
        return client.query(sql,parameters)
      },release:()=>client.release()}
    }})
    await measuredStore.finishStaging(conflictRun.id,4)
    // Fresh runs can be estimated as one row even in a multi-million-row staging table.
    const duplicatePlan=(await database.pool.query(`EXPLAIN (FORMAT JSON) ${duplicateQuery.sql}`,duplicateQuery.parameters)).rows[0]['QUERY PLAN'][0].Plan
    const sharesDuplicateCalculation=node=>(node['Node Type']==='CTE Scan' && node['CTE Name']==='identities')
      || (node.Plans ?? []).some(sharesDuplicateCalculation)
    assert.ok(sharesDuplicateCalculation(duplicatePlan),'Duplicate identity aggregation must be materialized once per snapshot')
    const classified = await database.pool.query(`SELECT row_number::int,outcome,reason
      FROM ingestion.public_catalog_rows WHERE run_id=$1 ORDER BY row_number`,[conflictRun.id])
    assert.deepEqual(classified.rows,[
      {row_number:2,outcome:'held',reason:'conflicting-source-id'},
      {row_number:3,outcome:'held',reason:'conflicting-source-id'},
      {row_number:4,outcome:'pending',reason:null},
      {row_number:5,outcome:'held',reason:'duplicate-source-row'},
    ])
    await processPublicCatalog(await store.openRun(conflictRun),store,publisher,4)
    assert.equal((await database.pool.query('SELECT count(*)::int n FROM places.canonical_places')).rows[0].n,4)
    assert.equal((await database.pool.query(`SELECT count(*)::int n FROM places.provider_place_identities
      WHERE provider_key='kr-city-parks' AND external_place_id='04'`)).rows[0].n,0)

    const datedInput = {...run,artifactSha256:'e'.repeat(64),sourceBasisDate:'2026-10-01',
      id:publicCatalogUuid('public-run',run.sourceKey,'e'.repeat(64),run.parserVersion,'2026-10-01')}
    const datedRun = await store.openRun(datedInput)
    assert.equal(datedRun.sourceBasisDate,'2026-10-01')
    assert.deepEqual(await store.openRun({...datedInput,acquiredAt:'2026-10-03T00:00:00Z'}),datedRun)
    const laterDate = await store.openRun({...datedInput,sourceBasisDate:'2026-10-02',
      id:publicCatalogUuid('public-run',run.sourceKey,'e'.repeat(64),run.parserVersion,'2026-10-02')})
    assert.equal(laterDate.sourceBasisDate,'2026-10-02')
    const undatedInput = {...datedInput,sourceBasisDate:undefined,
      id:publicCatalogUuid('public-run',run.sourceKey,'e'.repeat(64),run.parserVersion,'')}
    const undatedRun = await store.openRun(undatedInput)
    assert.deepEqual(await store.openRun(undatedInput),undatedRun)
    await assert.rejects(()=>store.openRun({...undatedInput,id:randomUUID()}),error=>error.code==='23505')

    const derivedFacts = {...makeRecord('derived-original','이름 주소 파생 박물관',{latitude:37.5,longitude:127}),
      sourceKey:'kr-museums',qualityIssues:['derived-source-identity']}
    delete derivedFacts.fingerprint
    const originalDerived = {...derivedFacts,fingerprint:fingerprint(derivedFacts)}
    const derivedRun = await store.openRun({...run,id:randomUUID(),sourceKey:'kr-museums',artifactSha256:'f'.repeat(64)})
    async function* derivedInput(){yield {rowNumber:2,result:{outcome:'accepted',record:originalDerived}}}
    await stagePublicCatalog(derivedRun,derivedInput(),store)
    assert.equal(await store.hasPublishedSourceBefore(derivedRun),false)
    await processPublicCatalog(await store.openRun(derivedRun),store,publisher,4)
    assert.equal(await store.hasPublishedSourceBefore(derivedRun),false)
    const changedFacts = {...derivedFacts,externalId:'derived-renamed',name:'바뀐 이름 박물관',roadAddress:'서울 바뀐주소 2'}
    const changedDerived = {...changedFacts,fingerprint:fingerprint(changedFacts)}
    const derivedNext = await store.openRun({...derivedRun,id:randomUUID(),artifactSha256:'1'.repeat(64),acquiredAt:'2026-10-03T00:00:00Z'})
    async function* changedInput(){
      yield {rowNumber:2,result:{outcome:'accepted',record:originalDerived}}
      yield {rowNumber:3,result:{outcome:'accepted',record:changedDerived}}
    }
    await stagePublicCatalog(derivedNext,changedInput(),store)
    assert.equal(await store.hasPublishedSourceBefore(derivedNext),true)
    await processPublicCatalog(await store.openRun(derivedNext),store,publisher,4)
    assert.deepEqual((await database.pool.query(`SELECT row_number::int,outcome,reason
      FROM ingestion.public_catalog_rows WHERE run_id=$1 ORDER BY row_number`,[derivedNext.id])).rows,[
      {row_number:2,outcome:'unchanged',reason:null},
      {row_number:3,outcome:'held',reason:'derived-identity-requires-resolution'},
    ])
    assert.equal((await database.pool.query('SELECT count(*)::int n FROM places.canonical_places')).rows[0].n,5)

    const undatedFacts = {...makeRecord('06','기준일만 있는 공원',{latitude:37.5,longitude:127},'permanently-closed')}
    delete undatedFacts.sourceBasisDate
    delete undatedFacts.fingerprint
    const undatedRecord = {...undatedFacts,fingerprint:fingerprint(undatedFacts)}
    const newest = await store.openRun({...run,id:randomUUID(),artifactSha256:'2'.repeat(64),
      sourceBasisDate:'2026-10-01',acquiredAt:'2026-10-02T00:00:00Z'})
    async function* newestInput(){yield {rowNumber:2,result:{outcome:'accepted',record:undatedRecord}}}
    await stagePublicCatalog(newest,newestInput(),store)
    await processPublicCatalog(await store.openRun(newest),store,publisher,4)
    assert.equal((await store.previous('kr-city-parks','06')).sourceBasisDate,'2026-10-01')
    const staleSame = await store.openRun({...run,id:randomUUID(),artifactSha256:'4'.repeat(64),
      sourceBasisDate:'2026-09-01',acquiredAt:'2026-10-03T00:00:00Z'})
    await stagePublicCatalog(staleSame,newestInput(),store)
    await processPublicCatalog(await store.openRun(staleSame),store,publisher,4)
    assert.deepEqual((await database.pool.query(`SELECT outcome,reason FROM ingestion.public_catalog_rows WHERE run_id=$1`,[staleSame.id])).rows,
      [{outcome:'held',reason:'older-source-evidence'}])
    assert.equal((await store.previous('kr-city-parks','06')).sourceBasisDate,'2026-10-01')
    const staleFacts = {...undatedFacts,operationalStatus:'operating'}
    const staleRecord = {...staleFacts,fingerprint:fingerprint(staleFacts)}
    const stale = await store.openRun({...run,id:randomUUID(),artifactSha256:'3'.repeat(64),
      sourceBasisDate:'2026-09-15',acquiredAt:'2026-10-04T00:00:00Z'})
    async function* staleInput(){yield {rowNumber:2,result:{outcome:'accepted',record:staleRecord}}}
    await stagePublicCatalog(stale,staleInput(),store)
    await processPublicCatalog(await store.openRun(stale),store,publisher,4)
    assert.deepEqual((await database.pool.query(`SELECT outcome,reason FROM ingestion.public_catalog_rows WHERE run_id=$1`,[stale.id])).rows,
      [{outcome:'held',reason:'older-source-evidence'}])
    assert.equal((await database.pool.query(`SELECT document.operational_status FROM search.place_documents AS document
      JOIN places.provider_place_identities AS identity ON identity.canonical_place_id=document.place_id
      WHERE identity.provider_key='kr-city-parks' AND identity.external_place_id='06'`)).rows[0].operational_status,'permanently-closed')

    const changedRecord = (record,changes)=>{
      const facts={...record,...changes}
      delete facts.fingerprint
      return {...facts,fingerprint:fingerprint(facts)}
    }
    const sameFacility = makeRecord('07','여러 기관의 동일 공원',{latitude:37.5,longitude:127})
    const oldAgency = changedRecord(sameFacility,{sourceBasisDate:'2026-09-10',sourceModifiedAt:'2026-09-05T00:00:00.000Z',
      attributes:{sourceFamily:'standard',providerCode:'old-agency',providerName:'옛 제공기관'}})
    const newAgency = changedRecord(sameFacility,{sourceBasisDate:'2026-09-01',sourceModifiedAt:'2026-10-01T00:00:00.000Z',
      attributes:{sourceFamily:'standard',providerCode:'new-agency',providerName:'새 제공기관'}})
    const separate = makeRecord('08','같은 ID의 다른 공간',{latitude:37.5,longitude:127})
    const distant = changedRecord(separate,{location:{latitude:37.6,longitude:127}})
    const corroboratingRun = await store.openRun({...run,id:randomUUID(),artifactSha256:'5'.repeat(64),
      parserVersion:'public-catalog.v2',acquiredAt:'2026-10-02T00:00:00Z'})
    async function* corroboratingInput(){
      for(const [index,record] of [oldAgency,newAgency,separate,distant].entries())
        yield {rowNumber:index+2,result:{outcome:'accepted',record}}
    }
    await stagePublicCatalog(corroboratingRun,corroboratingInput(),store)
    assert.deepEqual((await database.pool.query(`SELECT row_number::int,outcome,reason
      FROM ingestion.public_catalog_rows WHERE run_id=$1 ORDER BY row_number`,[corroboratingRun.id])).rows,[
      {row_number:2,outcome:'held',reason:'corroborating-source-row'},
      {row_number:3,outcome:'pending',reason:null},
      {row_number:4,outcome:'held',reason:'conflicting-source-id'},
      {row_number:5,outcome:'held',reason:'conflicting-source-id'},
    ])
    await processPublicCatalog(await store.openRun(corroboratingRun),store,publisher,4)
    assert.deepEqual((await database.pool.query(`SELECT facts->>'sourceModifiedAt' AS modified FROM ingestion.source_observations
      WHERE provider_key='kr-city-parks' AND external_place_id='07'`)).rows,[{modified:'2026-10-01T00:00:00.000Z'}])

    const otherFamilyOld = changedRecord(oldAgency,{sourceKey:'kr-sbiz',attributes:{...oldAgency.attributes,sourceFamily:'sbiz'}})
    const otherFamilyNew = changedRecord(newAgency,{sourceKey:'kr-sbiz',attributes:{...newAgency.attributes,sourceFamily:'sbiz'}})
    const otherFamilyRun = await store.openRun({...run,id:randomUUID(),sourceKey:'kr-sbiz',artifactSha256:'6'.repeat(64)})
    async function* otherFamilyInput(){
      yield {rowNumber:2,result:{outcome:'accepted',record:otherFamilyOld}}
      yield {rowNumber:3,result:{outcome:'accepted',record:otherFamilyNew}}
    }
    await stagePublicCatalog(otherFamilyRun,otherFamilyInput(),store)
    assert.deepEqual((await database.pool.query(`SELECT outcome,reason FROM ingestion.public_catalog_rows
      WHERE run_id=$1 ORDER BY row_number`,[otherFamilyRun.id])).rows,[
      {outcome:'held',reason:'conflicting-source-id'},
      {outcome:'held',reason:'conflicting-source-id'},
    ])

    const permit = changedRecord(makeRecord('permit-closed','인허가 폐업 근거',{latitude:37.5,longitude:127},'permanently-closed'), {
      sourceKey:'kr-restaurants',sourceStatus:{scope:'permit',state:'present',code:'03',label:'폐업'},
      attributes:{sourceFamily:'localdata'},
    })
    const permitRun = await store.openRun({...run,id:randomUUID(),sourceKey:'kr-restaurants',artifactSha256:'7'.repeat(64)})
    async function* permitInput(){yield {rowNumber:2,result:{outcome:'accepted',record:permit}}}
    await stagePublicCatalog(permitRun,permitInput(),store)
    await processPublicCatalog(await store.openRun(permitRun),store,publisher,1)
    const permitResult = await database.pool.query(`SELECT document.operational_status,
      observation.facts->'sourceStatus'->>'scope' AS scope,observation.facts->>'operationalStatus' AS source_status
      FROM places.provider_place_identities identity JOIN search.place_documents document ON document.place_id=identity.canonical_place_id
      JOIN ingestion.source_observations observation ON observation.provider_key=identity.provider_key
        AND observation.external_place_id=identity.external_place_id
      WHERE identity.provider_key='kr-restaurants' AND identity.external_place_id='permit-closed'`)
    assert.deepEqual(permitResult.rows,[{operational_status:null,scope:'permit',source_status:'permanently-closed'}])

    const {normalizePublicCatalogRow} = await import('../../dist/modules/ingestion/index.js')
    // Missing type on a withdrawn Tour listing must retain source-hidden, before any place-type review.
    for (const [family,row,state] of [
      ['sbiz',{bizesId:'deleted-without-name',chgGb:'D'},'deleted'],
      ['tourapi',{contentid:'hidden-without-name',showflag:'0'},'hidden'],
    ]) {
      const sourceKey=`kr-${family}-tombstone`
      const normalized=normalizePublicCatalogRow(row,{family,sourceKey,
        rights:{profileKey:'korean-public-basic.v1',licenseUrl:'https://www.data.go.kr/ugs/selectPortalPolicyView.do'}})
      assert.equal(normalized.outcome,'accepted')
      assert.equal(normalized.record.name,'')
      const tombstoneRun=await store.openRun({...run,id:randomUUID(),sourceKey,
        artifactSha256:family==='sbiz' ? '8'.repeat(64) : '9'.repeat(64)})
      async function* tombstoneInput(){yield {rowNumber:2,result:normalized}}
      await stagePublicCatalog(tombstoneRun,tombstoneInput(),store)
      await processPublicCatalog(await store.openRun(tombstoneRun),store,publisher,1)
      assert.deepEqual((await database.pool.query(`SELECT outcome,reason FROM ingestion.public_catalog_rows
        WHERE run_id=$1`,[tombstoneRun.id])).rows,[{outcome:'held',reason:`source-${state}`}])
      assert.equal((await database.pool.query(`SELECT count(*)::int n FROM ingestion.source_observations
        WHERE provider_key=$1 AND facts->>'name'=''`,[sourceKey])).rows[0].n,1)
      assert.equal((await database.pool.query(`SELECT count(*)::int n FROM ingestion.place_candidates candidate
        JOIN ingestion.source_observations observation ON observation.id=candidate.source_observation_id
        WHERE observation.provider_key=$1`,[sourceKey])).rows[0].n,0)
    }

    let previousQuery
    const capturedStore = new PostgresPublicCatalogStore({query:async(sql,parameters)=>{
      previousQuery={sql,parameters}
      return database.pool.query(sql,parameters)
    }})
    await capturedStore.previous('kr-city-parks','06')
    const plannerClient = await database.pool.connect()
    try {
      await plannerClient.query('BEGIN')
      await plannerClient.query('SET LOCAL enable_seqscan=off')
      const explained = await plannerClient.query(`EXPLAIN (FORMAT JSON) ${previousQuery.sql}`,previousQuery.parameters)
      const plan = explained.rows[0]['QUERY PLAN'][0].Plan
      const usesIdentityIndex = node=>node['Index Name']==='public_catalog_source_identity'
        || (node.Plans ?? []).some(usesIdentityIndex)
      assert.ok(usesIdentityIndex(plan),'The actual previous() lookup must remain eligible for its source identity partial index')
      await plannerClient.query('ROLLBACK')
    } finally {
      await plannerClient.query('ROLLBACK').catch(()=>undefined)
      plannerClient.release()
    }
  } finally {await database.close()}
})

test('public collector diagnostics reject impossible basis dates without leaking credential configuration',()=>{
  const credentialMarker='private-credential-value-never-log'
  const failed=spawnSync(process.execPath,[path.resolve('backend/dist/entrypoints/cli/collect-public-catalog.js'),
    '--source','city-parks','--input',path.join(os.tmpdir(),'public-catalog-fixture.csv'),
    '--encoding','utf-8','--basis-date','2026-02-31'],{
    encoding:'utf8',env:{...process.env,PLACE_DATABASE_URL_FILE:credentialMarker},
  })
  assert.equal(failed.status,1)
  assert.deepEqual(JSON.parse(failed.stderr.split(/\r?\n/)[0]),{
    event:'public-catalog-failed',phase:'arguments',code:'INVALID_BASIS_DATE',
  })
  assert.ok(!failed.stderr.includes(credentialMarker))
})

test('public catalog evidence dates use Korean midnight and unchanged rows follow split and merge identities', {timeout:180_000}, async()=>{
  const database = await startPreparedPlaceDatabase('gotgotgan-public-catalog-identity')
  try {
    const ingestion = await import('../../dist/modules/ingestion/index.js')
    const places = await import('../../dist/modules/places/index.js')
    const {createPublicCatalogPublication} = await import('../../dist/entrypoints/catalog/public-catalog-publication.js')
    const store = new ingestion.PostgresPublicCatalogStore(database.pool)
    const publisher = await createPublicCatalogPublication(database.pool)
    const source = {sourceKey:'kr-sbiz',family:'sbiz',rights:{profileKey:'korean-public-basic.v1',
      licenseUrl:'https://www.data.go.kr/ugs/selectPortalPolicyView.do'}}
    const normalized = (externalId,name,changes={})=>{
      const result=ingestion.normalizePublicCatalogRow({bizesId:externalId,bizesNm:name,rdnmAdr:'서울 테스트로 1',
        lat:'37.5',lon:'127',...changes},source)
      assert.equal(result.outcome,'accepted')
      return result.record
    }
    const changedRecord = (record,changes)=>{
      const facts={...record,...changes}
      delete facts.fingerprint
      return {...facts,fingerprint:createHash('sha256').update(JSON.stringify(facts)).digest('hex')}
    }
    let acquisitions=0
    async function collect(record,basis='2026-06-30') {
      const run=await store.openRun({id:randomUUID(),sourceKey:record.sourceKey,
        artifactSha256:createHash('sha256').update(String(++acquisitions)).digest('hex'),parserVersion:'public-catalog.v1',
        sourceBasisDate:basis,acquiredAt:new Date(Date.UTC(2026,9,2,0,0,acquisitions)).toISOString()})
      async function* input(){yield {rowNumber:2,result:{outcome:'accepted',record}}}
      await ingestion.stagePublicCatalog(run,input(),store)
      await ingestion.processPublicCatalog(await store.openRun(run),store,publisher,1)
      const outcome=(await database.pool.query(`SELECT outcome,reason,place_id FROM ingestion.public_catalog_rows
        WHERE run_id=$1 AND row_number=2`,[run.id])).rows[0]
      return {run,...outcome}
    }
    const knowledge=new places.PostgresCanonicalPlaceKnowledgeStore(database.pool)
    async function current(placeId){return (await knowledge.readCurrentProfile(placeId)).currentProfile}
    async function document(placeId){
      return (await database.pool.query(`SELECT display_name,canonical_profile_revision::int AS revision
        FROM search.place_documents WHERE place_id=$1`,[placeId])).rows[0]
    }

    // Date-only basis dates and source timestamps must share the Korean calendar boundary.
    const snapshot=normalized('same-korean-day','이전 날짜 경계 가게')
    const beforeChange=await collect(snapshot)
    const sameDay=normalized(snapshot.externalId,'같은 날짜의 수정 가게',{chgDt:'20260630'})
    assert.equal(sameDay.sourceModifiedAt,'2026-06-29T15:00:00.000Z')
    const changed=await collect(sameDay)
    assert.deepEqual({outcome:changed.outcome,reason:changed.reason,place_id:changed.place_id},
      {outcome:'published',reason:null,place_id:beforeChange.place_id})
    assert.deepEqual(await document(changed.place_id),{display_name:sameDay.name,revision:2})

    const morning=changedRecord(normalized('later-korean-morning','오전 수정 근거 가게'),
      {sourceModifiedAt:'2026-06-29T23:00:00.000Z'})
    const morningPublished=await collect(morning)
    const earlierSnapshot=normalized(morning.externalId,'더 오래된 스냅샷 가게')
    const held=await collect(earlierSnapshot)
    assert.deepEqual({outcome:held.outcome,reason:held.reason,place_id:held.place_id},
      {outcome:'held',reason:'older-source-evidence',place_id:morningPublished.place_id})
    assert.deepEqual(await document(held.place_id),{display_name:morning.name,revision:1})

    const record=normalized('unchanged-moved-identity','연결 이동 검증 가게')
    const original=await collect(record)
    const identity={providerKey:record.sourceKey,externalPlaceId:record.externalId}
    assert.equal(await publisher.isCurrentIdentity(record,original.place_id),true)
    const resolution=new places.PostgresCanonicalResolutionStore(database.pool)
    const observations=(await database.pool.query(`SELECT id FROM ingestion.source_observations
      WHERE provider_key=$1 AND external_place_id=$2`,[record.sourceKey,record.externalId])).rows.map(row=>row.id)
    const decisions=new ingestion.PostgresIngestionStore(database.pool)
    async function applyDecision(decision,command) {
      const decisionId=randomUUID()
      await ingestion.recordResolutionDecision({id:decisionId,decision,decidedBy:{kind:'policy',reference:'fixture.identity-remap.v1'},
        evidenceObservationIds:observations,rationale:'Public collection regression for an explicit identity remap',
        decidedAt:'2026-10-02T01:00:00.000Z',store:decisions})
      assert.deepEqual(await places.applyCanonicalResolution({decisionId,sourceDecisionId:decisionId,command,
        policyVersion:'fixture.identity-remap.v1',occurredAt:'2026-10-02T01:00:00.000Z',store:resolution}),{status:'applied'})
    }
    const splitPlaceId=randomUUID()
    await applyDecision({kind:'split-provider-identity',sourceCanonicalPlaceId:original.place_id,
      newCanonicalPlaceId:splitPlaceId,providerIdentity:identity},
    {kind:'split-provider-identity',sourcePlaceId:original.place_id,newPlaceId:splitPlaceId,providerIdentity:identity})
    assert.equal(await publisher.isCurrentIdentity(record,original.place_id),false)
    assert.equal((await knowledge.readCurrentProfile(splitPlaceId)).status,'not-found')
    const afterSplit=await collect(record)
    assert.deepEqual({outcome:afterSplit.outcome,reason:afterSplit.reason,place_id:afterSplit.place_id},
      {outcome:'published',reason:null,place_id:splitPlaceId})
    assert.equal((await current(splitPlaceId)).revision,1)
    assert.deepEqual(await document(splitPlaceId),{display_name:record.name,revision:1})
    const repeatedSplit=await collect(record)
    assert.deepEqual({outcome:repeatedSplit.outcome,place_id:repeatedSplit.place_id},{outcome:'unchanged',place_id:splitPlaceId})
    assert.equal((await current(splitPlaceId)).revision,1)

    const targetRecord=normalized('merge-target-identity',record.name)
    const target=await collect(targetRecord)
    await applyDecision({kind:'merge-places',sourceCanonicalPlaceId:splitPlaceId,targetCanonicalPlaceId:target.place_id},
      {kind:'merge-places',sourcePlaceId:splitPlaceId,targetPlaceId:target.place_id})
    assert.equal(await publisher.isCurrentIdentity(record,splitPlaceId),false)
    const afterMerge=await collect(record)
    assert.deepEqual({outcome:afterMerge.outcome,reason:afterMerge.reason,place_id:afterMerge.place_id},
      {outcome:'published',reason:null,place_id:target.place_id})
    assert.equal((await current(target.place_id)).revision,2)
    assert.deepEqual(await document(target.place_id),{display_name:record.name,revision:2})
    const revisionsBeforeReplay=(await database.pool.query('SELECT count(*)::int n FROM places.canonical_place_profile_revisions')).rows[0].n
    const repeatedMerge=await collect(record)
    assert.deepEqual({outcome:repeatedMerge.outcome,place_id:repeatedMerge.place_id},
      {outcome:'unchanged',place_id:target.place_id})
    await ingestion.processPublicCatalog(await store.openRun(repeatedMerge.run),store,publisher,1)
    assert.equal((await database.pool.query('SELECT count(*)::int n FROM places.canonical_place_profile_revisions')).rows[0].n,revisionsBeforeReplay)
  } finally {await database.close()}
})

test('OSM native geometry stays private after staging, replay and a publication attempt', {timeout:180_000}, async()=>{
  const database=await startPreparedPlaceDatabase('gotgotgan-osm-private')
  try {
    const {PostgresPublicCatalogStore,stagePublicCatalog,processPublicCatalog,normalizePublicCatalogRow}=await import('../../dist/modules/ingestion/index.js')
    const {publicCatalogSource}=await import('../../dist/entrypoints/catalog/public-catalog-sources.js')
    const {createPublicCatalogPublication}=await import('../../dist/entrypoints/catalog/public-catalog-publication.js')
    const source=publicCatalogSource('osm')
    const raw={'시설관리번호':'way:123','시설명':'검증 식물원',ADDRESS:'서울 테스트로 1',latitude:'37.5',longitude:'127',
      osmObjectType:'way',osmObjectId:'123',osmVersion:'4',osmModifiedAt:'2026-09-30T20:00:00Z',osmGeometryKind:'Polygon',
      osmPointMethod:'polygon-point-on-surface',osmAddressTags:'{"addr:full":"서울 테스트로 1"}',osmNameTags:'{"name":"검증 식물원"}',
      osmTypeTags:'{"leisure":"garden"}',osmSourceExtent:'geofabrik-south-korea-extract',osmCountryTag:'',
      osmAddressMethod:'declared-addr:full',osmGeometryRef:'objects.ndjson:1',osmSourceUrl:'https://www.openstreetmap.org/way/123'}
    const normalized=normalizePublicCatalogRow(raw,source)
    assert.equal(normalized.outcome,'accepted')
    const store=new PostgresPublicCatalogStore(database.pool)
    const run=await store.openRun({id:randomUUID(),sourceKey:'kr-osm',artifactSha256:'9'.repeat(64),
      parserVersion:'public-catalog.v1',acquiredAt:'2026-10-02T00:00:00Z',sourceBasisDate:'2026-09-30',acquisitionKind:'dataset-file'})
    async function* input(){yield {rowNumber:2,result:normalized}}
    await stagePublicCatalog(run,input(),store)
    const staged=await store.openRun(run)
    assert.equal(staged.staged,true)
    const publisher=await createPublicCatalogPublication(database.pool)
    await processPublicCatalog(staged,store,publisher,1)
    await processPublicCatalog(staged,store,publisher,1)
    const actual=(await database.pool.query(`SELECT outcome,reason,record FROM ingestion.public_catalog_rows WHERE run_id=$1`,[run.id])).rows[0]
    assert.equal(actual.outcome,'held')
    assert.equal(actual.reason,'unapproved-rights')
    assert.deepEqual(actual.record,normalized.record)
    assert.equal((await database.pool.query(`SELECT count(*)::int n FROM places.canonical_places`)).rows[0].n,0)
    assert.equal((await database.pool.query(`SELECT count(*)::int n FROM search.place_documents`)).rows[0].n,0)
    assert.equal((await database.pool.query(`SELECT count(*)::int n FROM ingestion.source_observations`)).rows[0].n,0)
  } finally {await database.close()}
})

test('Wikidata native revisions and full coordinate references survive private staging and replay', {timeout:180_000}, async()=>{
  const database=await startPreparedPlaceDatabase('gotgotgan-wikidata-native')
  try {
    const {PostgresPublicCatalogStore,stagePublicCatalog,processPublicCatalog,normalizePublicCatalogRow}=await import('../../dist/modules/ingestion/index.js')
    const {publicCatalogSource}=await import('../../dist/entrypoints/catalog/public-catalog-sources.js')
    const {createPublicCatalogPublication}=await import('../../dist/entrypoints/catalog/public-catalog-publication.js')
    const source=publicCatalogSource('wikidata')
    const entity={id:'Q22968',type:'item',lastrevid:2485957572,modified:'2026-05-01T02:30:42Z',
      labels:{ko:{language:'ko',value:'63빌딩'}},aliases:{},claims:{
        P17:[{id:'Q22968$country',type:'statement',rank:'normal',mainsnak:{snaktype:'value',property:'P17',
          datavalue:{value:{'entity-type':'item',id:'Q884'}}}}],
        P625:[{id:'Q22968$coordinate',type:'statement',rank:'normal',mainsnak:{snaktype:'value',property:'P625',
          datavalue:{value:{latitude:37.51972222222222,longitude:126.94,precision:0.0002777777777777778,globe:'http://www.wikidata.org/entity/Q2'}}},
          qualifiers:{P518:[{snaktype:'value',property:'P518',datavalue:{value:{id:'Q1'}}}]},
          references:[{hash:'fixture-source',snaks:{P143:[{snaktype:'value',property:'P143',datavalue:{value:{id:'Q2'}}}]}}]}]}}
    const native=JSON.stringify(entity)
    const {createHash}=await import('node:crypto')
    const inputRow={WIKIDATA_NATIVE_SCHEMA:'wikidata-native-entity.v1',ENTITY_ID:'Q22968',NATIVE_ENTITY_JSON:native,
      NATIVE_ENTITY_SHA256:createHash('sha256').update(native).digest('hex'),SOURCE_RESPONSE_REF:'batches/000001/response.json#entities.Q22968',
      SOURCE_RESPONSE_SHA256:'1'.repeat(64),SOURCE_OBSERVED_AT:'2026-10-02T05:00:00Z',REQUESTED_IDS:'["Q22968"]',REDIRECTS_JSON:'[]'}
    const normalized=normalizePublicCatalogRow(inputRow,source)
    assert.equal(normalized.outcome,'accepted')
    const store=new PostgresPublicCatalogStore(database.pool)
    const run=await store.openRun({id:randomUUID(),sourceKey:'kr-wikidata',artifactSha256:'6'.repeat(64),
      parserVersion:'public-catalog.v1',acquiredAt:'2026-10-02T05:00:00Z',acquisitionKind:'dataset-file'})
    async function* input(){yield {rowNumber:2,result:normalized}}
    await stagePublicCatalog(run,input(),store)
    const staged=await store.openRun(run)
    const publisher=await createPublicCatalogPublication(database.pool)
    await processPublicCatalog(staged,store,publisher,1)
    await processPublicCatalog(staged,store,publisher,1)
    const actual=(await database.pool.query('SELECT outcome,reason,record FROM ingestion.public_catalog_rows WHERE run_id=$1',[run.id])).rows[0]
    assert.equal(actual.outcome,'held');assert.equal(actual.reason,'unapproved-rights')
    assert.deepEqual(actual.record,normalized.record)
    assert.deepEqual(JSON.parse(actual.record.attributes.sourceNativeEntity),entity)
    assert.equal(actual.record.attributes.sourceRevisionId,'2485957572')
    assert.equal((await database.pool.query('SELECT count(*)::int n FROM places.canonical_places')).rows[0].n,0)
    assert.equal((await database.pool.query('SELECT count(*)::int n FROM search.place_documents')).rows[0].n,0)
    assert.equal((await database.pool.query('SELECT count(*)::int n FROM ingestion.source_observations')).rows[0].n,0)
  } finally {await database.close()}
})
