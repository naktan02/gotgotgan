import type { ReactNode } from 'react'
import { readFamilyNavigation } from '@/platform/family-navigation/family-navigation'
import { Atlas } from '@/shells/atlas/Atlas'
import '@/shared/atlas/web-tokens.css'
import '@/shells/atlas/atlas.css'

export const dynamic = 'force-dynamic'
export default function Layout({ children }: { children: ReactNode }) {
  return <Atlas family={readFamilyNavigation(process.env.PLACE_FAMILY_NAVIGATION_MANIFEST)}>{children}</Atlas>
}
