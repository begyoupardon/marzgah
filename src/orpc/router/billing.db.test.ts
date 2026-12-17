import { expect, it } from 'bun:test'

import { billingEvents } from '#/db/schema'
import {
  makeReseller,
  makeUser,
  makeVpnUser,
} from '../../../test/helpers/factories'
import { callAs, setupRouterTest } from '../../../test/helpers/orpc'
import { localDayStarts } from '#/lib/sales-analytics'

const db = await setupRouterTest()
const seller = await makeReseller(db)
const admin = await makeUser(db, 'admin')
const vpnUser = await makeVpnUser(db, seller.id)
const billing = await import('./billing')

it('keeps full ledger totals while paging and filtering event rows', async () => {
  const dayStarts = localDayStarts()
  await db.insert(billingEvents).values(
    Array.from({ length: 51 }, (_, i) => ({
      id: `sale-${i}`,
      resellerId: seller.id,
      vpnUserId: vpnUser.id,
      marzbanUsername: vpnUser.marzbanUsername,
      type: 'create' as const,
      dataLimitGb: 1,
      pricePerGbToman: 1000,
      amountToman: 1000,
      actorUserId: seller.id,
      settledAt: i === 0 ? new Date() : null,
    })),
  )

  const first = (await callAs(
    billing.myBillingSummary,
    { page: 1, status: 'all', dayStarts },
    seller.id,
  )) as {
    summary: { totalToman: number; settledToman: number; eventCount: number }
    events: unknown[]
    pageCount: number
    totalCount: number
    page: number
    charts: { daily: number[]; byType: { create: number } }
  }
  expect(first.summary).toMatchObject({
    totalToman: 51_000,
    settledToman: 1000,
    eventCount: 51,
  })
  expect(first.events).toHaveLength(50)
  expect(first.pageCount).toBe(2)
  expect(first.totalCount).toBe(51)
  expect(first.page).toBe(1)
  expect(first.charts.daily.reduce((sum, amount) => sum + amount, 0)).toBe(
    51_000,
  )
  expect(first.charts.byType.create).toBe(51_000)
  const second = (await callAs(
    billing.myBillingSummary,
    { page: 2, status: 'all' },
    seller.id,
  )) as { events: unknown[]; page: number }
  expect(second.events).toHaveLength(1)
  expect(second.page).toBe(2)
  const filtered = (await callAs(
    billing.adminBillingSummary,
    { status: 'settled' },
    admin.id,
  )) as {
    summary: { totalToman: number }
    events: unknown[]
    pageCount: number
    totalCount: number
  }
  expect(filtered.summary.totalToman).toBe(51_000)
  expect(filtered.events).toHaveLength(1)
  expect(filtered.pageCount).toBe(1)
  expect(filtered.totalCount).toBe(1)

  const chartOnly = (await callAs(
    billing.adminBillingSummary,
    {
      includeEvents: false,
      dayStarts: localDayStarts(7),
      q: vpnUser.marzbanUsername.slice(0, 4),
    },
    admin.id,
  )) as {
    summary: { totalToman: number }
    events: unknown[]
    totalCount: number
    charts: { daily: number[] }
  }
  expect(chartOnly.summary.totalToman).toBe(51_000)
  expect(chartOnly.events).toHaveLength(0)
  expect(chartOnly.totalCount).toBe(0)
  expect(chartOnly.charts.daily).toHaveLength(7)

  const noMatch = (await callAs(
    billing.myBillingSummary,
    { q: 'no_such_user_xyz', page: 5 },
    seller.id,
  )) as { events: unknown[]; totalCount: number; page: number }
  expect(noMatch.events).toHaveLength(0)
  expect(noMatch.totalCount).toBe(0)
  expect(noMatch.page).toBe(1)
})
