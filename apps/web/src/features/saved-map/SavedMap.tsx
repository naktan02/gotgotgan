'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import { SignInLink } from '@/platform/auth/login-return/login-link'
import { MapLibrePlaceMap } from '@/platform/maps/public'
import { Icon } from '@/shared/atlas/Icon'
import { LibraryFailure, readLibrary, type Group } from './client'
import { clear, matches, mergePlaces } from './selection'
import { Directory } from './Directory'
import { Editor, type Mode } from './Editor'
import { Detail } from './Detail'
import { ExportPanel } from './ExportPanel'

const start = { latitude: 37.56, longitude: 126.98, zoom: 11 }
const world = { latitude: 28, longitude: 122, zoom: 1.65 }
function bounds({ latitude, longitude }: typeof start) {
  return { north: latitude, south: latitude, east: longitude, west: longitude }
}

export function SavedMap({ path, onSession, dark, theme, onExpand, expanded, onOpen }: {
  path: string; onSession: (ok: boolean) => void; dark: boolean; theme: () => void
  onExpand: () => void; expanded: boolean; onOpen: () => void
}) {
  const router = useRouter()
  const [groups, setGroups] = useState<Group[]>([])
  const [status, setStatus] = useState<'loading' | 'ready' | 'login' | 'error'>('loading')
  const [generation, reload] = useState(0)
  const [selection, select] = useState<string[] | null>(null)
  const [filter, update] = useState(clear)
  const [editor, edit] = useState<Mode>()
  const [camera, move] = useState(start)
  const back = useRef('/browse')
  const drag = useRef(0)
  const moved = useRef(false)
  const active = path.startsWith('/places/') ? path.slice(8) : ''
  useEffect(() => {
    const controller = new AbortController()
    setStatus('loading')
    readLibrary(controller.signal).then(data => {
      if (controller.signal.aborted) return
      setGroups(data)
      setStatus('ready')
      onSession(true)
    }).catch(error => {
      if (controller.signal.aborted) return
      setGroups([])
      onSession(false)
      setStatus(error instanceof LibraryFailure && error.status === 401 ? 'login' : 'error')
      controller.abort()
    })
    return () => controller.abort()
  }, [generation, onSession])

  const selected = useMemo(() => groups.filter(g => !selection || selection.includes(g.collectionId))
    .map(g => g.collectionId), [selection, groups])
  const selectedSet = useMemo(() => new Set(selected), [selected])
  const all = useMemo(() => mergePlaces(groups), [groups])
  const detail = all.find(p => p.id === active)
  const scope = useMemo(() => all.filter(p => p.groups.some(g => selectedSet.has(g.collectionId))), [all, selectedSet])
  const places = useMemo(() => scope.filter(p => matches(p, filter)), [scope, filter])
  const markers = useMemo(() => (detail && !places.includes(detail) ? [detail, ...places] : places)
    .flatMap(p => p.location ? [{
      id: p.id, label: p.name || '이름 없는 장소', location: p.location,
      accentColors: p.groups.filter(g => selectedSet.has(g.collectionId)).map(g => g.color),
    }] : []), [places, selectedSet, detail])
  const frame = useMemo(() => bounds(camera), [camera])
  useEffect(() => {
    if (detail?.location) move({ ...detail.location, zoom: 16 })
  }, [detail])
  function open(id: string) {
    if (!active) back.current = path === '/search' ? path : '/browse'
    if (id === active && detail?.location) move({ ...detail.location, zoom: 16 })
    router.push('/places/' + id)
    onOpen()
  }
  function content() {
    if (path === '/settings/map') return <div className="scroll">
      <Link href="/settings" className="back"><Icon name="left" /> 설정</Link><h1>지도 설정</h1>
      <button className="row" onClick={theme}>어두운 화면<span>{dark ? '켜짐' : '꺼짐'}</span></button>
      <button className="row" onClick={() => move({ ...world })}>세계 지도 보기<Icon name="world" /></button>
      <Link className="row" href="/data-licenses">지도 데이터 출처<Icon name="right" /></Link>
    </div>
    if (path === '/settings') return <div className="scroll">
      <h1>설정</h1>
      {[['/settings/map','지도 설정'],['/settings?tab=account','계정 관리'],['/profile','내 프로필'],
        ['/settings?tab=connections','연결된 계정'],['/organize','목록 관리 및 공유'],['/discover','공개 목록 둘러보기'],
        ['/settings?tab=history','가져오기 및 내보내기 상태']].map(([url, label]) =>
        <Link className="row" key={url} href={url!}>{label}<Icon name="right" /></Link>)}
      {status === 'ready' ? <form action="/api/auth/logout" method="post"><button className="row">로그아웃</button></form> : <SignInLink className="row">로그인</SignInLink>}
    </div>
    if (path === '/imports') return <div className="scroll"><h1>가져오기</h1><p>원본은 그대로 두고 내 목록에 저장합니다.</p>
      {(['naver','google'] as const).map(key => <Link className="row" href={'/settings?tab=import&provider=' + key} key={key}>
        {key === 'naver' ? '네이버 지도' : 'Google 지도'}<Icon name="right" /></Link>)}
      <Link className="row" href="/settings?tab=history">가져오기 상태<Icon name="right" /></Link>
    </div>
    if (status !== 'ready') return <div className="scroll"><h1>즐겨찾기</h1>
      {status === 'loading' ? <p role="status">목록을 불러오는 중입니다.</p> : status === 'login' ?
        <><p>로그인하면 저장한 장소를 지도에서 볼 수 있어요.</p><SignInLink className="primary">로그인</SignInLink></> :
        <><p role="alert">내 목록을 불러오지 못했습니다.</p><button className="primary" onClick={() => reload(n => n + 1)}>다시 불러오기</button></>}
      <Link className="row" href="/catalog">공용 장소 찾기<Icon name="right" /></Link>
    </div>
    if (path.startsWith('/exports')) return <div className="scroll"><ExportPanel key={path} path={path} groups={groups} /></div>
    if (active) return detail ? <Detail key={detail.id} groups={groups} refresh={() => reload(n => n + 1)} place={detail} edit={edit} back={back.current} /> :
      <div className="scroll"><p>내 목록에 없는 장소입니다.</p><Link href="/library">즐겨찾기 보기</Link></div>
    return <Directory key={path} scope={scope} path={path} groups={groups} selected={selected} select={ids => {
      select(ids)
      update(clear)
      if (ids.length === 1) {
        const first = groups.find(g => g.collectionId === ids[0])?.items.find(p => p.location)
        if (first?.location) move({ ...first.location, zoom: 11 })
      }
    }} places={places} filter={filter} update={update} edit={edit} open={open} />
  }
  return <>
    <aside aria-label="지도 패널">
      <button className="handle" aria-label={expanded ? '패널 줄이기' : '패널 확대'} onClick={() => { if (!moved.current) onExpand(); moved.current = false }}
        onPointerDown={e => { moved.current = false; drag.current = e.clientY; e.currentTarget.setPointerCapture(e.pointerId) }}
        onPointerUp={e => { const delta = e.clientY - drag.current
          moved.current = Math.abs(delta) > 30
          if (moved.current && (delta < 0) !== expanded) onExpand()
        }} />
      {content()}
    </aside>
    <main>
      <MapLibrePlaceMap bounds={frame} zoom={camera.zoom} animateCamera markers={markers}
        selectedMarkerId={active} onSelect={open} />
      <div className="tools">
        <button aria-label="세계 지도" title="세계 지도" onClick={() => move({ ...world })}><Icon name="world" /></button>
        <button aria-label="어두운 화면" title="어두운 화면" aria-pressed={dark} onClick={theme}><Icon name="sun" /></button>
      </div>
    </main>
    {editor && <Editor mode={editor} groups={editor === '장소 추가' && selected.length ? groups.filter(g => selectedSet.has(g.collectionId)) : groups} place={detail} close={() => edit(undefined)}
      refresh={() => { if (editor === '목록 만들기') select(null); reload(n => n + 1) }} />}
  </>
}
