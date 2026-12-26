import Link from 'next/link'
import { Icon } from '@/shared/atlas/Icon'
import type { Place } from './selection'
import { useState } from 'react'
import { Editor, type Mode } from './Editor'
import type { Group } from './client'
import { mapLinks } from './links'

export function Detail({ place, edit, back, groups, refresh }: {
  place: Place; edit: (value: Mode) => void; back: string; groups: Group[]; refresh: () => void
}) {
  const [panel, setPanel] = useState<'저장한 목록' | '메모'>()
  const notes = (place.note ? 1 : 0) + (place.importedNotes?.length ?? 0)
  return <>
    <div className="scroll detail">
      <div className="detailBar">
        <Link href={back} className="back"><Icon name="left" /> 장소 목록</Link>
        {!panel && <>
          <button aria-label={'저장한 목록 ' + place.groups.length} title="저장한 목록" onClick={() => setPanel('저장한 목록')}>
            <Icon name="star" size={18} /> {place.groups.length}</button>
          <button aria-label={'메모 ' + notes} title="메모" onClick={() => setPanel('메모')}>
            <Icon name="note" size={18} /> {notes || ''}</button>
        </>}
      </div>
      <small>{place.category}</small>
      <h1>{place.name || '이름 없는 장소'}</h1>
      <p>{place.address || '주소 미등록'}{!place.location && ' · 좌표 없음'}</p>
      {panel && <Editor mode={panel} groups={groups} place={place} close={() => setPanel(undefined)} refresh={refresh} />}
      <div className="brands">
        {mapLinks(place).map(link => <a className={link.providerKey} key={link.providerKey} href={link.href}
          title={link.label} aria-label={link.label} target="_blank" rel="noreferrer">
          {link.providerKey === 'naver' ? 'N' : link.providerKey === 'google' ? 'G' : <Icon name="loc" />}</a>)}
        <a className="catch" href={'https://app.catchtable.co.kr/ct/search?keyword=' + encodeURIComponent(place.name ?? '')}
          title="캐치테이블 검색" aria-label="캐치테이블 검색" target="_blank" rel="noreferrer">C</a>
      </div>
      <div className="row"><b>영업시간</b><small>외부 지도에서 확인</small></div>
      <div className="line"><h3>메뉴</h3><button onClick={() => edit('메뉴 추가')}><Icon name="plus" size={16} /> 추가</button></div>
      {place.menus?.length ? place.menus.map(name => {
        const price = place.menuPrices?.find(item => item.label === name)?.priceKrw
        return <div className="row" key={name}>{name}{price !== undefined && <span>{price.toLocaleString('ko-KR')}원</span>}</div>
      }) : <p>등록한 메뉴가 없습니다.</p>}
    </div>
  </>
}
