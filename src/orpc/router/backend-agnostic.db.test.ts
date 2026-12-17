import { afterAll, expect, it } from 'bun:test'
import { eq } from 'drizzle-orm'

import { callAs, setupRouterTest } from '../../../test/helpers/orpc'
import { FakeBackend } from '../../../test/fakes/backend'
import { makeReseller, makeUser } from '../../../test/helpers/factories'
import { BackendError, type VpnBackend } from '#/lib/backends/types'
import { resetBackends, setBackend } from '#/lib/backends/registry'
import { auditLogs, billingEvents, vpnUsers } from '#/db/schema'
import { gbToBytes } from '#/lib/vpn-plans'

const db = await setupRouterTest()
const fake: FakeBackend & Pick<VpnBackend, 'reapplyUser'> = new FakeBackend()
setBackend('marzban', fake)
afterAll(() => resetBackends())

const vpn = await import('./vpn-users')
const tools = await import('./seller-tools')
const customers = await import('./customer')
const dashboard = await import('./dashboard')
const admin = await makeUser(db, 'admin')
const adminApi = await import('./admin')
const seller = await makeReseller(db, { usernameSuffix: 'fk' })
const GB = 1024 ** 3
const mirror = async (username: string) =>
  (
    await db
      .select()
      .from(vpnUsers)
      .where(eq(vpnUsers.marzbanUsername, username))
  )[0]

it('creates a customer on whatever backend is installed and mirrors it locally', async () => {
  fake.calls.length = 0
  await callAs(
    vpn.createVpnUser,
    { username: 'ali', dataLimitBytes: 10 * GB, durationDays: 30, note: 'hi' },
    seller.id,
  )
  const [call] = fake.callsTo('createUser')
  expect(call?.args[0]).toMatchObject({
    username: 'fk_ali',
    dataLimitBytes: 10 * GB,
    note: 'hi',
  })
  const expiration = (call?.args[0] as { expireAt?: Date })?.expireAt
  expect(expiration).toBeInstanceOf(Date)
  expect(expiration!.getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000)
  expect(expiration!.getTime()).toBeLessThan(Date.now() + 31 * 86_400_000)

  const row = await mirror('fk_ali')
  expect(row).toMatchObject({
    backend: 'marzban',
    status: 'active',
    dataLimitBytes: 10 * GB,
    note: 'hi',
    resellerId: seller.id,
  })
  expect(row?.subscriptionUrl).toContain('/sub/fake-')
  const [createdBilling] = await db
    .select()
    .from(billingEvents)
    .where(eq(billingEvents.marzbanUsername, 'fk_ali'))
  expect(createdBilling).toMatchObject({
    durationDays: 30,
    durationMonths: null,
  })
})

it('maps a duplicate on the backend to a conflict', async () => {
  fake.seed({ username: 'fk_taken' })
  await expect(
    callAs(
      vpn.createVpnUser,
      { username: 'taken', dataLimitBytes: 10 * GB, durationMonths: 1 },
      seller.id,
    ),
  ).rejects.toMatchObject({ code: 'CONFLICT' })
})

it('renews from now, resets usage, and sets the new quota', async () => {
  fake.addUsage('fk_ali', 4 * GB)
  await fake.updateUser('fk_ali', {
    expireAt: new Date('2030-01-01T00:00:00.000Z'),
  })
  fake.calls.length = 0
  await callAs(
    vpn.renewVpnUser,
    { username: 'fk_ali', durationDays: 60, additionalDataLimitBytes: 10 * GB },
    seller.id,
  )
  expect(fake.callsTo('resetUsage')).toHaveLength(1)
  const update = fake.callsTo('updateUser')[0].args[1] as {
    expireAt: Date
    status?: string
  }
  expect(update.expireAt.getTime()).toBeGreaterThan(
    Date.now() + 59 * 86_400_000,
  )
  expect(update.expireAt.getTime()).toBeLessThan(Date.now() + 61 * 86_400_000)
  expect(update.expireAt.getTime()).toBeLessThan(
    Date.parse('2030-01-01T00:00:00.000Z'),
  )
  expect(
    (fake.callsTo('updateUser')[0].args[1] as { dataLimitBytes: number })
      .dataLimitBytes,
  ).toBe(10 * GB)
  expect(update.status).toBe('active')
  const row = await mirror('fk_ali')
  expect(row?.usedTrafficBytes).toBe(0)
  expect(row?.expireAt?.getTime()).toBe(update.expireAt.getTime())
})

it('updates only what changed and keeps the mirror in step', async () => {
  fake.calls.length = 0
  await callAs(
    vpn.updateVpnUser,
    { username: 'fk_ali', status: 'disabled', note: 'paused' },
    seller.id,
  )
  expect(fake.callsTo('updateUser')[0]?.args[1]).toEqual({
    status: 'disabled',
    note: 'paused',
  })
  expect(await mirror('fk_ali')).toMatchObject({
    status: 'disabled',
    note: 'paused',
  })
})

it('charges a concurrent quota increase only once', async () => {
  const parallelSeller = await makeReseller(db, { usernameSuffix: 'pa' })
  await callAs(
    vpn.createVpnUser,
    {
      username: 'parallel',
      dataLimitBytes: 10 * GB,
      durationDays: 30,
    },
    parallelSeller.id,
  )
  await Promise.all([
    callAs(
      vpn.updateVpnUser,
      { username: 'pa_parallel', dataLimitBytes: 20 * GB },
      parallelSeller.id,
    ),
    callAs(
      vpn.updateVpnUser,
      { username: 'pa_parallel', dataLimitBytes: 20 * GB },
      parallelSeller.id,
    ),
  ])
  const events = await db
    .select()
    .from(billingEvents)
    .where(eq(billingEvents.marzbanUsername, 'pa_parallel'))
  expect(events.filter((event) => event.type === 'extra_gb')).toHaveLength(1)
})

it('rejects direct expiry edits by sellers', async () => {
  await expect(
    callAs(
      vpn.updateVpnUser,
      { username: 'fk_ali', expireAt: null },
      seller.id,
    ),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await expect(
    callAs(
      vpn.updateVpnUser,
      { username: 'fk_ali', expireAt: '2035-01-01T00:00:00.000Z' },
      seller.id,
    ),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' })
})

it('charges an allowance increase even when disabling in the same edit', async () => {
  const chargedSeller = await makeReseller(db, { usernameSuffix: 'ch' })
  await callAs(
    vpn.createVpnUser,
    { username: 'user', dataLimitBytes: 10 * GB, durationDays: 30 },
    chargedSeller.id,
  )
  await callAs(
    vpn.updateVpnUser,
    { username: 'ch_user', dataLimitBytes: 20 * GB, status: 'disabled' },
    chargedSeller.id,
  )
  const events = await db
    .select()
    .from(billingEvents)
    .where(eq(billingEvents.marzbanUsername, 'ch_user'))
  expect(events.filter((event) => event.type === 'extra_gb')).toHaveLength(1)
})

it('enforces the total data cap on edits and renewals', async () => {
  const cappedSeller = await makeReseller(db, {
    usernameSuffix: 'cap',
    maxTotalGb: 15,
  })
  await callAs(
    vpn.createVpnUser,
    { username: 'user', dataLimitBytes: 10 * GB, durationDays: 30 },
    cappedSeller.id,
  )
  await expect(
    callAs(
      vpn.updateVpnUser,
      { username: 'cap_user', dataLimitBytes: 20 * GB },
      cappedSeller.id,
    ),
  ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  await expect(
    callAs(
      vpn.renewVpnUser,
      {
        username: 'cap_user',
        durationDays: 30,
        additionalDataLimitBytes: 20 * GB,
      },
      cappedSeller.id,
    ),
  ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  expect((await mirror('cap_user')).dataLimitBytes).toBe(10 * GB)
})

it('explains when an account cannot take a password, and applies it when it can', async () => {
  await expect(
    callAs(
      vpn.updateVpnUser,
      { username: 'fk_ali', password: 'secret-pass-1' },
      seller.id,
    ),
  ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  await callAs(
    vpn.createVpnUser,
    {
      username: 'bob',
      resellerId: seller.id,
      dataLimitBytes: 10 * GB,
      durationMonths: 1,
      proxies: { trojan: {} },
    },
    admin.id,
  )
  fake.calls.length = 0
  await callAs(
    vpn.updateVpnUser,
    { username: 'fk_bob', password: 'secret-pass-1' },
    seller.id,
  )
  expect(fake.callsTo('updateUser')[0]?.args[1]).toEqual({
    password: 'secret-pass-1',
  })
})

it('resets usage and revokes subscriptions through the interface', async () => {
  const before = (await mirror('fk_bob')).subscriptionUrl
  fake.addUsage('fk_bob', 2 * GB)
  await expect(
    callAs(vpn.resetVpnUserUsage, { username: 'fk_bob' }, seller.id),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await callAs(vpn.resetVpnUserUsage, { username: 'fk_bob' }, admin.id)
  expect((await mirror('fk_bob'))?.usedTrafficBytes).toBe(0)
  await callAs(vpn.revokeVpnUserSub, { username: 'fk_bob' }, seller.id)
  const after = (await mirror('fk_bob')).subscriptionUrl
  expect(after).not.toBe(before)
})

it('suspends and resumes a seller through the interface', async () => {
  await callAs(
    vpn.updateVpnUser,
    { username: 'fk_ali', status: 'active' },
    seller.id,
  )
  fake.calls.length = 0
  const r = (await callAs(
    tools.suspendResellerAccount,
    { resellerId: seller.id },
    admin.id,
  )) as { changed: number; failed: unknown[] }
  expect(r.changed).toBe(2)
  expect(
    fake
      .callsTo('updateUser')
      .every((c) => (c.args[1] as { status: string }).status === 'disabled'),
  ).toBe(true)
  expect((await fake.getUser('fk_ali')).status).toBe('disabled')
  await callAs(tools.resumeResellerAccount, { resellerId: seller.id }, admin.id)
  expect((await fake.getUser('fk_ali')).status).toBe('active')
})

it('editing reseller status suspends remote users and blocks reseller changes', async () => {
  await callAs(
    adminApi.updateReseller,
    { userId: seller.id, status: 'disabled' },
    admin.id,
  )
  expect((await fake.getUser('fk_ali')).status).toBe('disabled')
  await expect(
    callAs(
      vpn.updateVpnUser,
      { username: 'fk_ali', status: 'active' },
      seller.id,
    ),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await expect(
    callAs(
      vpn.renewVpnUser,
      { username: 'fk_ali', durationDays: 30 },
      seller.id,
    ),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await callAs(
    adminApi.updateReseller,
    { userId: seller.id, status: 'active' },
    admin.id,
  )
  expect((await fake.getUser('fk_ali')).status).toBe('active')
})

it('retries cleanup when create fails after the remote account exists', async () => {
  fake.failNext.set('getUser', new BackendError('down', 'UNAVAILABLE', 503))
  fake.failNext.set('deleteUser', new BackendError('down', 'UNAVAILABLE', 503))
  await expect(
    callAs(
      vpn.createVpnUser,
      {
        username: 'orphan',
        dataLimitBytes: 10 * GB,
        durationDays: 30,
      },
      seller.id,
    ),
  ).rejects.toMatchObject({ code: 'INTERNAL_SERVER_ERROR' })
  expect((await fake.getUser('fk_orphan')).username).toBe('fk_orphan')
  const [pending] = await db
    .select()
    .from(auditLogs)
    .where(eq(auditLogs.action, 'vpn_user.pending_create_cleanup'))
  expect(pending).toBeDefined()
  await db
    .update(auditLogs)
    .set({ createdAt: new Date(Date.now() - 31_000) })
    .where(eq(auditLogs.id, pending.id))
  const { repairVpnOperations } = await import('#/lib/vpn-operations')
  await repairVpnOperations()
  await expect(fake.getUser('fk_orphan')).rejects.toMatchObject({
    code: 'NOT_FOUND',
  })
  const [bill] = await db
    .select()
    .from(billingEvents)
    .where(eq(billingEvents.marzbanUsername, 'fk_orphan'))
  expect(bill).toBeUndefined()
})

it('retries registration after a create without deleting, revoking, or billing again', async () => {
  const owner = await makeReseller(db, { usernameSuffix: 'reg' })
  const reapplied: string[] = []
  fake.reapplyUser = async (username) => {
    reapplied.push(username)
    if (reapplied.length === 1)
      throw new BackendError('Marzban unavailable', 'UNAVAILABLE', 503)
  }
  try {
    const username = 'reg_registration_retry'
    const created = await callAs(
      vpn.createVpnUser,
      { username: 'registration_retry', dataLimitBytes: GB, durationDays: 30 },
      owner.id,
    )
    expect(created?.subscriptionUrl).toBeTruthy()
    const originalLink = (await fake.getUser(username)).subscriptionUrl
    const [pending] = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, 'vpn_user.pending_registration'))
    expect(pending.vpnUsername).toBe(username)
    await db
      .update(auditLogs)
      .set({ createdAt: new Date(Date.now() - 31_000) })
      .where(eq(auditLogs.id, pending.id))

    const { hasPendingVpnOperation, repairVpnOperations } =
      await import('#/lib/vpn-operations')
    expect(await hasPendingVpnOperation(username)).toBe(false)
    await Promise.all([repairVpnOperations(), repairVpnOperations()])

    expect(reapplied).toEqual([username, username])
    expect((await fake.getUser(username)).subscriptionUrl).toBe(originalLink)
    expect((await mirror(username))?.subscriptionUrl).toBe(
      created?.subscriptionUrl,
    )
    const bills = await db
      .select({ id: billingEvents.id })
      .from(billingEvents)
      .where(eq(billingEvents.marzbanUsername, username))
    expect(bills).toEqual([{ id: pending.id }])
  } finally {
    fake.reapplyUser = undefined
  }
})

it('never deletes a remote account when create ownership is uncertain', async () => {
  fake.seed({ username: 'fk_foreign' })
  const id = crypto.randomUUID()
  await db.insert(auditLogs).values({
    id,
    actorUserId: seller.id,
    actorRole: 'system',
    action: 'vpn_user.pending_create',
    entityType: 'vpn_operation',
    vpnUsername: 'fk_foreign',
    resellerId: seller.id,
    payloadJson: JSON.stringify({ kind: 'create', backend: 'marzban' }),
    createdAt: new Date(Date.now() - 31_000),
  })
  const { repairVpnOperations } = await import('#/lib/vpn-operations')
  await repairVpnOperations()
  expect((await fake.getUser('fk_foreign')).username).toBe('fk_foreign')
  const [row] = await db.select().from(auditLogs).where(eq(auditLogs.id, id))
  expect(row.action).toBe('vpn_user.create_review')
})

it('recovers a renewal after the first remote update fails and bills once', async () => {
  fake.failNext.set('updateUser', new BackendError('down', 'UNAVAILABLE', 503))
  await expect(
    callAs(
      vpn.renewVpnUser,
      { username: 'fk_ali', durationDays: 30 },
      seller.id,
    ),
  ).rejects.toMatchObject({ code: 'INTERNAL_SERVER_ERROR' })
  const [pending] = await db
    .select()
    .from(auditLogs)
    .where(eq(auditLogs.action, 'vpn_user.pending_renew'))
  expect(pending).toBeDefined()
  await db
    .update(auditLogs)
    .set({ createdAt: new Date(Date.now() - 31_000) })
    .where(eq(auditLogs.id, pending.id))
  const { repairVpnOperations } = await import('#/lib/vpn-operations')
  await repairVpnOperations()
  await repairVpnOperations()
  const bills = await db
    .select()
    .from(billingEvents)
    .where(eq(billingEvents.id, pending.id))
  expect(bills).toHaveLength(1)
})

it('reports backend health to admins', async () => {
  const health = (await callAs(
    adminApi.marzbanHealth,
    undefined,
    admin.id,
  )) as { ok: boolean; configured: boolean; stats: { version: string } }
  expect(health).toMatchObject({ ok: true, configured: true })
  expect(health.stats.version).toBe('fake-1')
})

it('surfaces backend outages as a server error, not a crash', async () => {
  fake.failNext.set('updateUser', new BackendError('down', 'UNAVAILABLE', 503))
  await expect(
    callAs(vpn.updateVpnUser, { username: 'fk_ali', note: 'x' }, seller.id),
  ).rejects.toMatchObject({ code: 'INTERNAL_SERVER_ERROR' })
})

it('refuses to guess when a user belongs to an unknown backend', async () => {
  await db
    .update(vpnUsers)
    .set({ backend: 'ghost' })
    .where(eq(vpnUsers.marzbanUsername, 'fk_bob'))
  await expect(
    callAs(vpn.resetVpnUserUsage, { username: 'fk_bob' }, seller.id),
  ).rejects.toBeTruthy()
  await db
    .update(vpnUsers)
    .set({ backend: 'marzban' })
    .where(eq(vpnUsers.marzbanUsername, 'fk_bob'))
})

it('allows admins to archive by soft-removal while preserving ledger and invalidating links', async () => {
  const tokenResult = (await callAs(
    customers.createCustomerLink,
    { username: 'fk_ali' },
    seller.id,
  )) as { url: string }
  const token = tokenResult.url.split('/s/')[1]
  const beforeBills = await db
    .select()
    .from(billingEvents)
    .where(eq(billingEvents.marzbanUsername, 'fk_ali'))
  await expect(
    callAs(vpn.deleteVpnUser, { username: 'fk_ali' }, seller.id),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await callAs(vpn.deleteVpnUser, { username: 'fk_ali' }, admin.id)
  const [archived] = await db
    .select()
    .from(vpnUsers)
    .where(eq(vpnUsers.marzbanUsername, 'fk_ali'))
  expect(archived).toMatchObject({ status: 'disabled' })
  expect(archived?.removedAt).toBeInstanceOf(Date)
  expect(
    await db
      .select()
      .from(billingEvents)
      .where(eq(billingEvents.marzbanUsername, 'fk_ali')),
  ).toHaveLength(beforeBills.length)
  expect(
    await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, 'vpn_user.soft_remove')),
  ).not.toHaveLength(0)
  await expect(
    callAs(customers.publicView, { token }, null),
  ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  expect(
    (
      (await callAs(dashboard.getDashboard, {}, seller.id)) as {
        stats: { totalUsers: number }
      }
    ).stats.totalUsers,
  ).toBe(1)
  expect(fake.callsTo('updateUser').at(-1)?.args[1]).toMatchObject({
    status: 'disabled',
  })
})

it('accepts and bills a 0.1 GB plan while rejecting smaller byte limits', async () => {
  const minimum = gbToBytes(0.1)
  await expect(
    callAs(
      vpn.createVpnUser,
      { username: 'too_small', dataLimitBytes: minimum - 1, durationDays: 30 },
      seller.id,
    ),
  ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  await callAs(
    vpn.createVpnUser,
    { username: 'small', dataLimitBytes: minimum, durationDays: 30 },
    seller.id,
  )
  expect((await mirror('fk_small'))?.dataLimitBytes).toBe(minimum)
  const [event] = await db
    .select()
    .from(billingEvents)
    .where(eq(billingEvents.marzbanUsername, 'fk_small'))
  expect(event?.dataLimitGb).toBe(0.1)
  expect(event?.amountToman).toBe(100)
  await callAs(
    vpn.renewVpnUser,
    {
      username: 'fk_small',
      durationDays: 30,
      additionalDataLimitBytes: minimum,
    },
    seller.id,
  )
  expect((await mirror('fk_small'))?.dataLimitBytes).toBe(minimum)
})

it('lets a name be created again after a failed attempt soft-removed it', async () => {
  const input = { username: 'retry', dataLimitBytes: 10 * GB, durationDays: 30 }
  await callAs(vpn.createVpnUser, input, seller.id)
  await db
    .update(vpnUsers)
    .set({ removedAt: new Date(), status: 'disabled' })
    .where(eq(vpnUsers.marzbanUsername, 'fk_retry'))
  await fake.deleteUser('fk_retry')

  await callAs(vpn.createVpnUser, input, seller.id)
  expect((await mirror('fk_retry'))?.removedAt).toBeNull()
  expect(fake.callsTo('createUser').length).toBeGreaterThan(0)
})

it('removes a user the backend created but failed to confirm', async () => {
  fake.failNext.set(
    'createUser',
    new BackendError('timeout', 'UNAVAILABLE', 503),
  )
  // The request "timed out" after the backend had already made the user.
  const create = fake.createUser.bind(fake)
  fake.createUser = async (input) => {
    await create(input)
    fake.createUser = create
    throw new BackendError('timeout', 'UNAVAILABLE', 503)
  }
  fake.failNext.clear()
  await expect(
    callAs(
      vpn.createVpnUser,
      { username: 'ghost', dataLimitBytes: 10 * GB, durationDays: 30 },
      seller.id,
    ),
  ).rejects.toThrow()
  await expect(fake.getUser('fk_ghost')).rejects.toMatchObject({
    code: 'NOT_FOUND',
  })
})

it('closes the pending record when a password change is unsupported, so nothing is billed later', async () => {
  const current = (await fake.getUser('fk_bob')).dataLimitBytes!
  const billsBefore = await db.select().from(billingEvents)
  fake.failNext.set(
    'updateUser',
    new BackendError('no password protocol', 'UNSUPPORTED', 400),
  )
  await expect(
    callAs(
      vpn.updateVpnUser,
      { username: 'fk_bob', dataLimitBytes: current + 5 * GB, password: 'x' },
      seller.id,
    ),
  ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  const pending = await db
    .select()
    .from(auditLogs)
    .where(eq(auditLogs.action, 'vpn_user.pending_extra_gb'))
  expect(pending).toHaveLength(0)
  const { repairVpnOperations } = await import('#/lib/vpn-operations')
  await repairVpnOperations()
  expect((await fake.getUser('fk_bob')).dataLimitBytes).toBe(current)
  expect(await db.select().from(billingEvents)).toHaveLength(billsBefore.length)
})

it('refuses to create over a remote account the panel does not know about', async () => {
  fake.seed({ username: 'fk_manual' })
  await expect(
    callAs(
      vpn.createVpnUser,
      { username: 'manual', dataLimitBytes: 10 * GB, durationDays: 30 },
      seller.id,
    ),
  ).rejects.toMatchObject({ code: 'CONFLICT' })
  expect((await fake.getUser('fk_manual')).username).toBe('fk_manual')
})

it('stops retrying a recovery that keeps failing and takes it out of the queue', async () => {
  const id = crypto.randomUUID()
  await db.insert(auditLogs).values({
    id,
    actorUserId: seller.id,
    actorRole: 'system',
    action: 'vpn_user.pending_renew',
    entityType: 'vpn_operation',
    vpnUsername: 'fk_deleted_remotely',
    resellerId: seller.id,
    payloadJson: JSON.stringify({
      kind: 'renew',
      backend: 'marzban',
      vpnUserId: 'none',
      dataLimitBytes: 10 * GB,
      expireAt: null,
      durationMonths: null,
      durationDays: 30,
      pricePerGbToman: 1000,
      reactivate: true,
    }),
    createdAt: new Date(Date.now() - 31_000),
  })
  const { repairVpnOperations, hasPendingVpnOperation } =
    await import('#/lib/vpn-operations')
  for (let i = 0; i < 5; i++) await repairVpnOperations()
  const [row] = await db.select().from(auditLogs).where(eq(auditLogs.id, id))
  expect(row.action).toBe('vpn_user.operation_failed')
  expect(await hasPendingVpnOperation('fk_deleted_remotely')).toBe(false)
  expect(
    await db.select().from(billingEvents).where(eq(billingEvents.id, id)),
  ).toHaveLength(0)
})
