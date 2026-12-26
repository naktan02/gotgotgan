import AccountPage from '../../settings/AccountPage'

export default async function Settings({ searchParams }: Parameters<typeof AccountPage>[0]) {
  return (await searchParams).tab ? <AccountPage searchParams={searchParams} /> : null
}
