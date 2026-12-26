import Link from 'next/link'
import { Icon } from '@/shared/atlas/Icon'
import type { Place } from './selection'
import type { Mode } from './Editor'
import { mapLinks } from './links'

export function Detail({ place, edit, back }: { place: Place; edit: (value: Mode) => void; back: string }) {
  const notes = (place.note ? 1 : 0) + (place.importedNotes?.length ?? 0)
  return <>
    <div className="scroll detail">
      <Link href={back} className="back"><Icon name="left" /> 장소 목록</Link>
      <small>{place.category}</small>
      <h1>{place.name || '이름 없는 장소'}</h1>
      <p>{place.address || '주소 미등록'}{!place.location && ' · 좌표 없음'}</p>
      <div className="brands">
        {mapLinks(place).map(link => <a className={link.providerKey} key={link.providerKey} href={link.href}
          title={link.label} aria-label={link.label} target="_blank" rel="noreferrer">
          {link.providerKey === 'naver' ? 'N' : link.providerKey === 'google' ? 'G' : <Icon name="loc" />}</a>)}
        <a className="catch" href={'https://app.catchtable.co.kr/ct/search?keyword=' + encodeURIComponent(place.name ?? '')}
          title="캐치테이블 검색" aria-label="캐치테이블 검색" target="_blank" rel="noreferrer">C</a>
      </div>
      <div className="row"><b>영업시간</b><small>외부 지도에서 확인</small></div>
      <div className="line"><h3>메뉴</h3><button onClick={() => edit('메뉴 추가')}><Icon name="plus" size={16} /> 추가</button></div>
      {place.menus?.length ? place.menus.map(name => <div className="row" key={name}>{name}</div>) : <p>등록한 메뉴가 없습니다.</p>}
    </div>
    <div className="foot actions">
      <button onClick={() => edit('저장한 목록')}><Icon name="star" /> 저장됨 {place.groups.length}</button>
      <button onClick={() => edit('메모')}>메모 {notes}</button>
    </div>
  </>
}
