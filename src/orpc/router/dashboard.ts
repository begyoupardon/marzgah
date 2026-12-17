import { and, asc, count, desc, eq, isNull, sql, sum } from 'drizzle-orm'
import * as z from 'zod'

import { db } from '#/db'
import { resellerProfiles, vpnUsers, webhookEvents } from '#/db/schema'
import { getResellerProfile } from '#/lib/marzban/quotas'
import { viewCondition } from '#/lib/user-filters'
import { authed } from '../middleware'
import { outputSpec } from '../openapi-response'

export const getDashboard = authed
  .route({
    summary: 'Get dashboard',
    description:
      'Use this operation to get dashboard under the caller’s current role and ownership rules.',
    tags: ['Dashboard'],
    spec: outputSpec('dashboard.getDashboard'),
  })
  .input(
    z.object({
      resellerId: z.string().optional(),
    }),
  )
  .handler(async ({ input, context }) => {
    const resellerId =
      context.user.role === 'admin'
        ? (input.resellerId ?? null)
        : context.user.id

    const whereClause = resellerId
      ? and(isNull(vpnUsers.removedAt), eq(vpnUsers.resellerId, resellerId))
      : isNull(vpnUsers.removedAt)

    const now = new Date()
    const expiringCond = viewCondition('expiring', now)
    const highUsageCond = viewCondition('high_usage', now)
    const unpaidCond = viewCondition('unpaid', now)
    const atRiskExpiring = and(whereClause, expiringCond)

    const [
      [agg],
      expiringSoon,
      profile,
      recentEvents,
      [resellerCount],
    ] = await Promise.all([
      db
        .select({
          total: count(),
          usedTraffic: sum(vpnUsers.usedTrafficBytes),
          dataLimit: sum(vpnUsers.dataLimitBytes),
          active: sql<number>`coalesce(sum(case when ${vpnUsers.status} = 'active' then 1 else 0 end), 0)`,
          limited: sql<number>`coalesce(sum(case when ${vpnUsers.status} = 'limited' then 1 else 0 end), 0)`,
          expired: sql<number>`coalesce(sum(case when ${vpnUsers.status} = 'expired' then 1 else 0 end), 0)`,
          disabled: sql<number>`coalesce(sum(case when ${vpnUsers.status} = 'disabled' then 1 else 0 end), 0)`,
          expiring: sql<number>`coalesce(sum(case when ${expiringCond} then 1 else 0 end), 0)`,
          highUsage: sql<number>`coalesce(sum(case when ${highUsageCond} then 1 else 0 end), 0)`,
          unpaid: sql<number>`coalesce(sum(case when ${unpaidCond} then 1 else 0 end), 0)`,
        })
        .from(vpnUsers)
        .where(whereClause),
      db
        .select({
          username: vpnUsers.marzbanUsername,
          expireAt: vpnUsers.expireAt,
          phone: vpnUsers.contactPhone,
          telegram: vpnUsers.contactTelegram,
        })
        .from(vpnUsers)
        .where(atRiskExpiring)
        .orderBy(asc(vpnUsers.expireAt))
        .limit(10),
      context.user.role === 'reseller'
        ? getResellerProfile(context.user.id)
        : resellerId
          ? getResellerProfile(resellerId)
          : Promise.resolve(null),
      context.user.role === 'admin'
        ? db
            .select()
            .from(webhookEvents)
            .orderBy(desc(webhookEvents.createdAt))
            .limit(20)
        : Promise.resolve([]),
      context.user.role === 'admin'
        ? db.select({ c: count() }).from(resellerProfiles)
        : Promise.resolve([{ c: 0 }]),
    ])

    return {
      user: context.user,
      stats: {
        totalUsers: Number(agg?.total ?? 0),
        activeUsers: Number(agg?.active ?? 0),
        limitedUsers: Number(agg?.limited ?? 0),
        expiredUsers: Number(agg?.expired ?? 0),
        disabledUsers: Number(agg?.disabled ?? 0),
        usedTrafficBytes: Number(agg?.usedTraffic ?? 0),
        dataLimitBytes: Number(agg?.dataLimit ?? 0),
        resellerCount: Number(resellerCount?.c ?? 0),
      },
      atRisk: {
        expiring: Number(agg?.expiring ?? 0),
        highUsage: Number(agg?.highUsage ?? 0),
        unpaid: Number(agg?.unpaid ?? 0),
        expiringSoon: expiringSoon.map((u) => ({
          ...u,
          expireAt: u.expireAt?.toISOString() ?? null,
        })),
      },
      profile,
      recentEvents: recentEvents.map((e) => ({
        ...e,
        processedAt: e.processedAt?.toISOString() ?? null,
        createdAt: e.createdAt.toISOString(),
      })),
    }
  })

export const getMe = authed
  .route({
    summary: 'Get current account',
    description:
      'Return the authenticated account and reseller profile, if present.',
    tags: ['Dashboard'],
    spec: outputSpec('dashboard.getMe'),
  })
  .handler(async ({ context }) => {
    const profile =
      context.user.role === 'reseller'
        ? await getResellerProfile(context.user.id)
        : null

    return {
      user: context.user,
      profile,
    }
  })
