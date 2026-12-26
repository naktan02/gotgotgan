import { useMemo, useState } from 'react'
import { Icon } from '@/shared/atlas/Icon'
import { clear, facets, matches, normalize, type Filter, type Place } from './selection'

function Choices({ title, items, selected, change }: {
  title: string; items: string[]; selected: string[]; change: (next: string[]) => void
}) {
  const [query, setQuery] = useState('')
  const [more, setMore] = useState(false)
  const options = items.filter(item => normalize(item).includes(normalize(query)))
  if (!items.length) return null
  return <fieldset>
    <legend>{title}</legend>
    {items.length > 10 && <input type="search" aria-label={title + ' 검색'} placeholder={title + ' 검색'}
      value={query} onChange={e => setQuery(e.target.value)} />}
    <div className="choices">{options.slice(0, more ? undefined : 10).map(item =>
      <button type="button" key={item} aria-pressed={selected.includes(item)}
        onClick={() => change(selected.includes(item) ? selected.filter(v => v !== item) : [...selected, item])}>{item}</button>)}
      {options.length > 10 && <button type="button" onClick={() => setMore(!more)}>{more ? '접기' : '더 보기'}</button>}
    </div>
  </fieldset>
}

export function Filters({ places, filter, apply, close }: {
  places: Place[]; filter: Filter; apply: (filter: Filter) => void; close: () => void
}) {
  const [draft, set] = useState(filter)
  const options = useMemo(() => {
    const values = places.map(facets)
    const collect = (key: 'regions' | 'genres' | 'details') =>
      [...new Set([...filter[key], ...values.flatMap(v => v[key])])].sort((a, b) => a.localeCompare(b, 'ko'))
    return { regions: collect('regions'), genres: collect('genres'), details: collect('details') }
  }, [places, filter])
  const invalid = !!draft.max && Number(draft.min) > Number(draft.max)
  const count = places.filter(place => matches(place, draft)).length
  return <form className="filters" aria-label="장소 필터" onKeyDown={e => { if (e.key === 'Escape') close() }}
    onSubmit={e => { e.preventDefault(); if (!invalid) apply(draft) }}>
    <div className="line filterTitle">
      <button type="button" autoFocus aria-label="필터 닫기" onClick={close}><Icon name="left" /></button>
      <h2>필터</h2><button type="button" onClick={() => set({ ...clear, query: filter.query })}>초기화</button>
    </div>
    <div className="scroll">
      {([['regions','지역'],['genres','장르'],['details','세부 분류 · 메뉴']] as const).map(([key, title]) =>
        <Choices key={key} title={title} items={options[key]} selected={draft[key]} change={next => set({ ...draft, [key]: next })} />)}
      <fieldset><legend>메뉴 가격</legend>
        <div className="line">{(['min','max'] as const).map(key => <label key={key}>
          {key === 'min' ? '최저가' : '최고가'} (원)
          <input type="number" min="0" max="2147483647" inputMode="numeric" placeholder="제한 없음"
            value={draft[key]} onChange={e => set({ ...draft, [key]: e.target.value })} /></label>)}</div>
        <small role="status">{invalid ? '최고가를 최저가 이상으로 설정하세요.' : '가격 범위를 정하면 가격이 등록된 메뉴만 검색합니다.'}</small>
      </fieldset>
      <fieldset><legend>출처</legend><div className="choices">
        {([['','전체'],['naver','네이버'],['google','Google']] as const).map(([value, label]) =>
          <button key={label} type="button" aria-pressed={draft.source === value}
            onClick={() => set({ ...draft, source: value })}>{label}</button>)}
      </div></fieldset>
      <fieldset><legend>기타</legend><div className="choices">
        {([['withNote','메모 있음'],['mapped','지도 표시 가능']] as const).map(([key, label]) =>
          <button type="button" key={key} aria-pressed={draft[key]} onClick={() => set({ ...draft, [key]: !draft[key] })}>{label}</button>)}
      </div></fieldset>
    </div>
    <div className="foot"><button className="primary" disabled={invalid}>{count}곳 보기</button></div>
  </form>
}
