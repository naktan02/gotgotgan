import type { Metadata } from 'next'
import type { ReactNode } from 'react'

import 'maplibre-gl/dist/maplibre-gl.css'
import './globals.css'

import { resolvePlaceMapStyleUrl } from '@/platform/maps/public'

export const metadata: Metadata = {
  title: '곳곳간',
  description: '지도에서 내 즐겨찾기를 모으고 검색하는 곳곳간',
}

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  const mapStyleUrl = resolvePlaceMapStyleUrl(
    process.env.PLACE_MAP_STYLE_URL,
    process.env.PLACE_WEB_E2E_BASE_URL,
  )
  return (
    <html lang="ko">
      <body data-place-map-style-url={mapStyleUrl}>{children}</body>
    </html>
  )
}
