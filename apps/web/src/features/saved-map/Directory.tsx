import Link from 'next/link'
import { Icon } from '@/shared/atlas/Icon'
import type { Group } from './client'
import type { Mode } from './Editor'
import type { Place } from './selection'

export type Filter = { query: string; source: string; category: string }
export const clear: Filter = { query: '', source: '', category: '' }

export function Directory({ path, groups, selected, select, places, filter, update, edit, open }: {
  path: string; groups: Group[]; selected: string[]; select: (ids: string[]) => void; places: Place[]
  filter: Filter; update: (v: Filter) => void; edit: (v: Mode) => void; open: (id: string) => void
}) {
  const browse = path === '/browse' || path === '/search'
  const shown = groups.filter(group => !filter.source || group.items.some(item => item.providers?.some(p => p === filter.source)))
  const ids = new Set(shown.map(group => group.collectionId))
  const all = shown.every(group => selected.includes(group.collectionId))
  const missing = places.filter(p => !p.location).length
  return <>
    <div className="upper">
      <div className="line">
        <h1>{path === '/search' ? '장소 검색' : '즐겨찾기'}</h1>
        <button onClick={() => edit(browse && groups.length ? '장소 추가' : '목록 만들기')}>
          <Icon name="plus" size={16} /> {browse && groups.length ? '장소 추가' : '새 목록'}</button>
      </div>
      <div className="searchbox"><Icon name="search" />
        <input aria-label="내 장소 검색" placeholder="장소, 메뉴, 주소, 메모 검색" value={filter.query}
          onChange={e => update({ ...filter, query: e.target.value })} />
        {filter.query && <button aria-label="검색 지우기" onClick={() => update({ ...filter, query: '' })}><Icon name="x" /></button>}
      </div>
      <div className="tabs"><Link href="/library" aria-current={!browse}>목록</Link>
        <Link href="/browse" aria-current={browse}>장소 {places.length}</Link></div>
      <div className="chips">
        <select aria-label="출처" value={filter.source} onChange={e => update({ ...filter, source: e.target.value })}>
          <option value="">모든 출처</option><option value="naver">네이버</option><option value="google">Google</option></select>
        {['음식점','카페','라멘'].map(category => <button key={category} aria-pressed={filter.category === category}
          onClick={() => update({ ...filter, category: filter.category === category ? '' : category })}>{category}</button>)}
      </div>
      <div className="line minor"><span>{browse ? (missing ? '좌표 없음 ' + missing + '곳' : '장소 ' + places.length + '곳') : selected.length + '개 목록 선택'}</span>
        <button onClick={() => { if (browse) {
            update(clear)
            select(groups.map(g => g.collectionId))
          } else select(all ? selected.filter(id => !ids.has(id)) : [...new Set([...selected, ...ids])]) }}>
          {browse ? '필터 초기화' : all ? '전체 해제' : '전체 선택'}</button></div>
    </div>
    <div className="rows">
      {!groups.length ? <div className="empty"><b>아직 즐겨찾기가 없습니다.</b>
        <p>목록을 만들거나 다른 지도에서 가져오세요.</p><Link href="/imports">가져오기 →</Link></div>
      : browse ? places.length ? places.map(place => <button className="row" key={place.id} onClick={() => open(place.id)}>
        <span className="star" style={{ background: place.groups[0]!.color }}><Icon name="star" size={17} /></span>
        <span className="grow">{place.name || '이름 없는 장소'}<small>{[place.category, place.address, !place.location && '좌표 없음'].filter(Boolean).join(' · ')}</small></span>
        <Icon name="right" size={16} /></button>) : <p className="empty">조건에 맞는 장소가 없습니다.</p>
      : !shown.length ? <p className="empty">이 출처에서 가져온 목록이 없습니다.</p> : shown.map(group => {
        const id = group.collectionId
        const checked = selected.includes(id)
        return <div key={id} className="collection" data-selected={checked}>
          <button className="single" aria-pressed={checked} onClick={() => select([id])}>
            <span className="star" style={{ background: group.color }}><Icon name="star" size={18} /></span>
            <span className="grow">{group.name}<small>{group.items.length}곳 · {group.visibility === 'private' ? '비공개' : group.visibility === 'public' ? '공개' : '링크 공개'}</small></span>
          </button>
          <input type="checkbox" aria-label={group.name + ' 함께 선택'} checked={checked}
            onChange={() => select(checked ? selected.filter(value => value !== id) : [...selected, id])} />
        </div>
      })}
      {browse && <Link className="row" href="/catalog">공용 장소 찾기<Icon name="right" /></Link>}
    </div>
    {!browse && <div className="foot"><Link className="primary" href="/browse">{selected.length}개 목록 · 장소 {places.length}곳 보기<Icon name="right" size={17} /></Link></div>}
  </>
}
