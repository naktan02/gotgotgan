'use client'

import { usePathname } from 'next/navigation'
import type { ComponentPropsWithoutRef } from 'react'
import { loginHref } from './destination'

export function SignInLink(props: Omit<ComponentPropsWithoutRef<'a'>, 'href' | 'onClick'>) {
  const pathname = usePathname()
  return <a {...props} href={loginHref(pathname)} onClick={(event) => {
    event.currentTarget.href = loginHref(window.location.pathname + window.location.search)
  }} />
}
