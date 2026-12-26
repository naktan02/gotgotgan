import Link from 'next/link'
import { providerCapabilityListV2Schema } from '@place/contracts/transfers'
import { useEffect, useState } from 'react'
import { Icon } from '@/shared/atlas/Icon'
import { googleLists, type Group, type Saved } from './client'
import { mapLinks } from './links'

export function ExportPanel({ path, groups }: { path: string; groups: Group[] }) {
  const google = path === '/exports/google'
  const provider = google ? 'google' : 'naver'
  const [connected, setConnected] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    if (path !== '/exports') void fetch('/api/v2/transfers/provider-capabilities', {
      signal: controller.signal, cache: 'no-store',
    }).then(response => response.ok ? response.json() : undefined).then(value => {
      const capabilities = providerCapabilityListV2Schema.safeParse(value).data
      if (!controller.signal.aborted) setConnected(capabilities?.items.some(item =>
        item.providerKey === provider && item.exportCollections.availability === 'available') ?? false)
    }).catch(() => {})
    return () => controller.abort()
  }, [path, provider])
  const [id, setId] = useState('')
  const group = groups.find(g => g.collectionId === id)
  const [result, setResult] = useState<Awaited<ReturnType<typeof googleLists>>>()
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const [confirmed, setConfirmed] = useState<string[]>([])
  if (path === '/exports') return <><h1>내보내기</h1><p>즐겨찾기를 새 목록으로 저장할 지도를 선택하세요.</p>
    <Link className="row" href="/exports/naver">네이버 지도<Icon name="right" /></Link>
    <Link className="row" href="/exports/google">Google 지도<Icon name="right" /></Link></>
  function check(key: string) {
    return <input type="checkbox" aria-label="직접 저장 확인" checked={confirmed.includes(key)}
      onChange={() => setConfirmed(confirmed.includes(key) ? confirmed.filter(x => x !== key) : [...confirmed, key])} />
  }
  function manual(place: Saved) {
    const link = mapLinks(place).find(l => l.providerKey === (google ? 'google' : 'naver'))!
    return <div className="row" key={place.id}>
      <a target="_blank" rel="noreferrer" href={link.href}>{place.name || place.address || '지도 검색'}
        <small>{place.address} · {google || !place.naverPlaceId ? '검색 후 선택' : '장소 열기'}</small></a>{check(place.id)}
    </div>
  }
  return <>
    <Link className="back" href="/exports"><Icon name="left" /> 내보내기</Link>
    <h1>{google ? 'Google 지도' : '네이버 지도'}</h1>
    <label>내보낼 즐겨찾기<select value={id} disabled={busy} onChange={e => {
      setId(e.target.value); setResult(undefined); setError(false); setConfirmed([])
    }}>
      <option value="">목록 선택</option>
      {groups.map(g => <option key={g.collectionId} value={g.collectionId}>{g.name} · {g.items.length}곳</option>)}
    </select></label>
    {!groups.length && <Link className="row" href="/library">목록 만들기<Icon name="right" /></Link>}
    {group && <>
      {connected && group.items.length > 0 && <Link className="primary"
        href={'/settings?tab=export&provider=' + provider + '&collection=' + group.collectionId}>
        연결된 계정에 새 목록 만들기</Link>}
      <h3>직접 저장</h3>
      <p>첫 장소에서 저장을 누르고 새 목록 ‘{group.name}’을 만드세요. 나머지도 같은 목록에 저장하고 직접 확인한 항목에 체크하세요.</p>
      <small>체크는 이 화면에만 남습니다. 메모와 댓글은 보내지 않습니다.</small>
      {!group.items.length ? <p>빈 목록입니다.</p> : !google ? group.items.map(manual) : !result ?
        <button className="primary" disabled={busy} onClick={async () => {
          setBusy(true); setError(false)
          try { setResult(await googleLists(group)) } catch { setError(true) } finally { setBusy(false) }
        }}>{busy ? '확인 중' : 'Google 지도에서 열 목록 준비'}</button> : <>
          {result.batches.map((batch, i) => <div className="row" key={batch.url}>
            <a href={batch.url} rel="noreferrer" target="_blank">묶음 {i + 1} · {batch.count}곳 열기</a>{check(batch.url)}
          </div>)}
          {result.manual.map(manual)}
        </>}
      {error && <p role="alert">목록을 준비할 수 없습니다. 새로고침 후 다시 시도해 주세요.</p>}
    </>}
  </>
}
