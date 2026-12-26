'use client'

import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { useEffect, useState, type ReactNode } from 'react'
import type { FamilyNavigation } from '@/platform/family-navigation/family-navigation'
import { SignInLink } from '@/platform/auth/login-return/login-link'
import { Icon } from '@/shared/atlas/Icon'
import { SavedMap } from '@/features/saved-map/public'

const routes = [
  ['/', 'map', '지도'], ['/library', 'star', '즐겨찾기'], ['/search', 'search', '검색'],
  ['/imports', 'imp', '가져오기'], ['/exports', 'out', '내보내기'], ['/settings', 'settings', '설정'],
] as const

export function Atlas({ family, children }: { family: FamilyNavigation; children: ReactNode }) {
  const path = usePathname()
  const params = useSearchParams()
  const [dark, setDark] = useState(false)
  const [signedIn, setSignedIn] = useState(false)
  const [familyOpen, setFamilyOpen] = useState(false)
  const [fold, setFold] = useState<string | null>(null)
  const [large, setLarge] = useState(false)
  const closed = fold === path || (path === '/' && fold !== 'open')
  const active = path.startsWith('/places/') || path === '/browse' ? '/library' : '/' + path.split('/')[1]
  useEffect(() => {
    setFold(null)
    setFamilyOpen(false)
  }, [path])
  useEffect(() => {
    try { setDark(localStorage.getItem('atlas-theme') === 'dark') } catch { /* session only */ }
  }, [])
  function theme() {
    try { localStorage.setItem('atlas-theme', dark ? 'light' : 'dark') } catch { /* session only */ }
    setDark(!dark)
  }
  if (path === '/settings' && params.has('tab')) return children
  return <div className="atlas" data-dark={dark} data-closed={closed} data-large={large}>
    <nav aria-label="곳곳간 메뉴" className="rail">
      <Link className="brand" href="/" aria-label="곳곳간 홈"><Icon name="save" size={26} /></Link>
      {routes.map(([href, icon, label]) => <Link key={href} href={href}
        onClick={() => setFold(null)} aria-current={active === href ? 'page' : undefined}>
        <Icon name={icon} size={22} />{label}
      </Link>)}
      <div className="spacer" />
      {signedIn ? <Link className="account" href="/profile">프로필</Link> : <SignInLink className="account">로그인</SignInLink>}
      <button aria-expanded={familyOpen} aria-label="패밀리 서비스" onClick={() => setFamilyOpen(!familyOpen)}>
        <Icon name="grid" size={23} /><span>패밀리</span>
      </button>
    </nav>
    {familyOpen && <div className="family" onKeyDown={event => { if (event.key === 'Escape') setFamilyOpen(false) }}>
      <div className="line"><b>패밀리 서비스</b><button aria-label="닫기" onClick={() => setFamilyOpen(false)}><Icon name="x" /></button></div>
      {family.items.map(item => <a className="row" key={item.serviceId} href={item.href}>{item.label}</a>)}
      {!family.items.length && <p>연결 준비 중</p>}
    </div>}
    <SavedMap path={path} onSession={setSignedIn} dark={dark} theme={theme}
      onExpand={() => setLarge(!large)} expanded={large} onOpen={() => setFold('open')} />
    <button className="fold" aria-expanded={!closed} aria-label={closed ? '패널 열기' : '패널 닫기'}
      onClick={() => setFold(closed ? 'open' : path)}><Icon name={closed ? 'right' : 'left'} size={17} /></button>
  </div>
}
