import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Icon } from '@/shared/atlas/Icon'
import type { Group } from './client'
import type { Mode } from './Editor'
import { Filters } from './Filters'
import { activeFilters, clear, menuMatch, menuText, normalize, type Filter, type Place } from './selection'

export function Directory({ path, groups, selected, select, scope, places, filter, update, edit, open }: {
  path: string; groups: Group[]; selected: string[]; select: (ids: string[]) => void
  scope: Place[]; places: Place[]; filter: Filter; update: (v: Filter) => void
  edit: (v: Mode) => void; open: (id: string) => void
}) {
  const router = useRouter()
  const [filtering, setFiltering] = useState(false)
  const [listQuery, findList] = useState('')
  const browse = path === '/browse' || path === '/search'
  const shown = groups.filter(group => normalize(group.name).includes(normalize(listQuery)))
  const ids = new Set(shown.map(group => group.collectionId))
  const all = shown.every(group => selected.includes(group.collectionId))
  const missing = places.filter(p => !p.location).length
  const labels = activeFilters(filter)
  const names = groups.filter(g => selected.includes(g.collectionId)).map(g => g.name)
  const title = names.length === 1 ? names[0] : names.length ? names[0] + ' 외 ' + (names.length - 1) + '개' : '선택한 목록 없음'
  function openGroup(id: string) {
    select([id])
    router.push('/browse')
  }
  if (browse && filtering) return <Filters places={scope} filter={filter}
    apply={next => { update(next); setFiltering(false) }} close={() => setFiltering(false)} />
  return <>
    <div className="upper">
      <div className="line">
        {browse ? <Link href="/library" className="scopeTitle" title={names.join(', ')}>
          <Icon name="left" /><h1>{path === '/search' ? '장소 검색' : title}</h1></Link> : <h1>즐겨찾기</h1>}
        <button onClick={() => edit(browse && groups.length ? '장소 추가' : '목록 만들기')}>
          <Icon name="plus" size={16} /> {browse && groups.length ? '장소 추가' : '새 목록'}</button>
      </div>
      {browse && names.length > 1 && <div className="scopeNames">{names.join(' · ')}</div>}
      <div className="line searchLine">
        <div className="searchbox"><Icon name="search" />
          {browse ? <input aria-label="내 장소 검색" placeholder="음식명, 장소, 주소, 메모" value={filter.query}
            onChange={e => update({ ...filter, query: e.target.value })} />
            : <input aria-label="즐겨찾기 목록 검색" placeholder="목록 이름 검색" value={listQuery}
              onChange={e => findList(e.target.value)} />}
          {(browse ? filter.query : listQuery) && <button aria-label="검색 지우기"
            onClick={() => browse ? update({ ...filter, query: '' }) : findList('')}><Icon name="x" /></button>}
        </div>
        {browse && <button className="filterButton" aria-label="필터 열기" title="필터" onClick={() => setFiltering(true)}>
          <Icon name="filter" />{labels.length > 0 && <span>{labels.length}</span>}</button>}
      </div>
      {browse && labels.length > 0 && <button className="summaryFilter" onClick={() => setFiltering(true)}>{labels.join(' · ')}</button>}
      <div className="line minor">
        <span>{browse ? '장소 ' + places.length + '곳' + (missing ? ' · 좌표 없음 ' + missing + '곳' : '') : selected.length + '개 목록 선택'}</span>
        {browse ? <button onClick={() => update(clear)}>검색·필터 초기화</button>
          : shown.length > 0 && <button onClick={() => select(all ? selected.filter(id => !ids.has(id)) : [...new Set([...selected, ...ids])])}>
            {all ? '전체 해제' : '전체 선택'}</button>}
      </div>
    </div>
    <div className="rows">
      {!groups.length ? <div className="empty"><b>아직 즐겨찾기가 없습니다.</b>
        <p>목록을 만들거나 다른 지도에서 가져오세요.</p><Link href="/imports">가져오기 →</Link></div>
      : browse ? places.length ? places.map(place => {
        const group = place.groups.find(g => selected.includes(g.collectionId))!
        const menu = menuMatch(place, filter).labels.map(label => menuText(place, label))
        return <button className="row" key={place.id} onClick={() => open(place.id)}>
          <span className="star" style={{ background: group.color }}><Icon name="star" size={17} /></span>
          <span className="grow">{place.name || '이름 없는 장소'}<small>{[place.category, place.address, !place.location && '좌표 없음'].filter(Boolean).join(' · ')}</small>
            {!!menu?.length && <small className="matched">{menu.join(' · ')}</small>}</span>
          <Icon name="right" size={16} /></button>
      }) : <div className="empty">{selected.length ? '조건에 맞는 장소가 없습니다.' : <Link href="/library">즐겨찾기 선택하기</Link>}</div>
      : !shown.length ? <p className="empty">일치하는 목록이 없습니다.</p> : shown.map(group => {
        const id = group.collectionId
        const checked = selected.includes(id)
        return <div key={id} className="collection" data-selected={checked}>
          <button className="single" aria-pressed={checked} title="단독 선택 · 더블클릭으로 열기"
            onClick={e => e.detail === 0 ? openGroup(id) : select([id])} onDoubleClick={() => openGroup(id)}>
            <span className="star" style={{ background: group.color }}><Icon name="star" size={18} /></span>
            <span className="grow">{group.name}<small>{group.items.length}곳 · {group.visibility === 'private' ? '비공개' : group.visibility === 'public' ? '공개' : '링크 공개'}</small></span>
          </button>
          <input type="checkbox" aria-label={group.name + ' 함께 선택'} checked={checked}
            onChange={() => select(checked ? selected.filter(value => value !== id) : [...selected, id])} />
          <button className="openGroup" aria-label={group.name + ' 목록 열기'} onClick={() => openGroup(id)}><Icon name="right" size={17} /></button>
        </div>
      })}
      {browse && <Link className="row" href="/catalog">공용 장소 찾기<Icon name="right" /></Link>}
    </div>
    {!browse && !!groups.length && <div className="foot">{selected.length ?
      <Link className="primary" href="/browse">{selected.length}개 목록 · 장소 {scope.length}곳 보기<Icon name="right" size={17} /></Link>
      : <button className="primary" disabled>목록을 선택하세요</button>}</div>}
  </>
}
