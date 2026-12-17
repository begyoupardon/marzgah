import { useI18n } from '#/components/locale-provider'
import { QueryErrorState } from '#/components/query-error-state'
import { StatCard } from '#/components/stat-card'
import { Button } from '#/components/ui/button'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '#/components/ui/card'
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from '#/components/ui/chart'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select'
import { Skeleton } from '#/components/ui/skeleton'
import {
  buildDailyTrend,
  buildSettlementSlices,
  buildTypeBars,
  compactToman,
  localDayStarts,
  resellerChartConfig,
  settlementChartConfig,
  summarizeDailyTrend,
  trendChartConfig,
  typeChartConfig,
} from '#/lib/sales-analytics'
import { orpc } from '#/orpc/client'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import {
  createFileRoute,
  getRouteApi,
  Link,
  useNavigate,
} from '@tanstack/react-router'
import { cn } from 'cn'
import {
  CircleDollarSignIcon,
  HandCoinsIcon,
  ReceiptIcon,
  WalletIcon,
  XIcon,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import * as z from 'zod'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  XAxis,
  YAxis,
} from 'recharts'

const ALL_RESELLERS = '__all__'
const RANGE_OPTIONS = [7, 14, 30, 90] as const
type RangeDays = (typeof RANGE_OPTIONS)[number]

const analyticsSearchSchema = z.object({
  resellerId: z.string().min(1).optional().catch(undefined),
})

export const Route = createFileRoute('/_authenticated/analytics')({
  validateSearch: analyticsSearchSchema,
  component: AnalyticsPage,
})

const authRoute = getRouteApi('/_authenticated')

function AnalyticsPage() {
  const { t, formatToman, numberLocale, locale } = useI18n()
  const { session } = authRoute.useRouteContext()
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const isAdmin = session.user.role === 'admin'

  const filterResellerId = isAdmin ? (search.resellerId ?? '') : ''
  const [rangeDays, setRangeDays] = useState<RangeDays>(14)
  const dayStarts = useMemo(() => localDayStarts(rangeDays), [rangeDays])

  const setResellerFilter = (resellerId: string) => {
    void navigate({
      search: { resellerId: resellerId || undefined },
      replace: true,
    })
  }

  const resellerSummaryQuery = useQuery({
    ...orpc.billing.mySummary.queryOptions({
      input: { dayStarts, includeEvents: false },
    }),
    enabled: !isAdmin,
    placeholderData: keepPreviousData,
  })

  const adminSummaryQuery = useQuery({
    ...orpc.billing.adminSummary.queryOptions({
      input: {
        dayStarts,
        includeEvents: false,
        ...(filterResellerId ? { resellerId: filterResellerId } : {}),
      },
    }),
    enabled: isAdmin,
    placeholderData: keepPreviousData,
  })

  const activeQuery = isAdmin ? adminSummaryQuery : resellerSummaryQuery
  const summary = activeQuery.data?.summary
  const charts = activeQuery.data?.charts
  const resellers = adminSummaryQuery.data?.resellers ?? []

  const selectedReseller = useMemo(
    () =>
      filterResellerId
        ? resellers.find((r) => r.id === filterResellerId)
        : undefined,
    [filterResellerId, resellers],
  )

  const resellerSelectItems = useMemo(
    () => [
      { value: ALL_RESELLERS, label: t('همه نمایندگان') },
      ...resellers.map((r) => ({
        value: r.id,
        label: `${r.name} (${r.email})`,
      })),
    ],
    [resellers, t],
  )

  const trendData = useMemo(
    () =>
      buildDailyTrend(
        charts?.daily ?? Array(rangeDays).fill(0),
        dayStarts,
        locale,
      ),
    [charts?.daily, dayStarts, locale, rangeDays],
  )
  const trendStats = useMemo(
    () => summarizeDailyTrend(charts?.daily ?? []),
    [charts?.daily],
  )
  const settlementData = useMemo(
    () => buildSettlementSlices(summary),
    [summary],
  )
  const typeData = useMemo(
    () =>
      buildTypeBars(charts?.byType ?? { create: 0, renew: 0, extra_gb: 0 }).map(
        (item) => ({
          ...item,
          label: t(item.label),
        }),
      ),
    [charts?.byType, t],
  )
  const hasTrend = trendData.some((d) => d.amount > 0)

  const totalToman = summary?.totalToman ?? 0
  const settledToman = summary?.settledToman ?? 0
  const claimedToman = summary?.claimedToman ?? 0
  const outstandingToman = summary?.outstandingToman ?? 0
  const unclaimedToman = Math.max(0, outstandingToman - claimedToman)
  const settledRatio =
    totalToman > 0 ? Math.round((settledToman / totalToman) * 100) : 0
  const claimedRatio =
    totalToman > 0 ? Math.round((claimedToman / totalToman) * 100) : 0
  const unclaimedRatio =
    totalToman > 0 ? Math.max(0, 100 - settledRatio - claimedRatio) : 0

  const resellerBars = useMemo(() => {
    if (!isAdmin || filterResellerId) return []
    return (adminSummaryQuery.data?.byReseller ?? [])
      .map((row) => ({
        resellerId: row.resellerId,
        name: row.reseller?.name ?? row.resellerId.slice(0, 8),
        unclaimed: Math.max(0, row.outstandingToman - row.claimedToman),
        claimed: row.claimedToman,
        settled: row.settledToman,
        outstanding: row.outstandingToman,
      }))
      .sort((a, b) => b.outstanding - a.outstanding)
      .slice(0, 8)
  }, [adminSummaryQuery.data?.byReseller, filterResellerId, isAdmin])

  const loading = activeQuery.isLoading
  const summaryError = activeQuery.error
  const showEmpty = !loading && !(summaryError && !activeQuery.data)
  const staleStyle = activeQuery.isPlaceholderData
    ? 'opacity-60 transition-opacity'
    : undefined

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {t('آمار فروش')}
          </h1>
          <p className="text-sm text-muted-foreground">
            {t('نمودارها و خلاصه فروش؛ مدیریت تسویه در صفحه جداگانه است')}
          </p>
        </div>
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center">
          <div
            role="group"
            aria-label={t('بازه زمانی')}
            className="inline-flex w-full rounded-lg border bg-muted/40 p-0.5 sm:w-auto"
          >
            {RANGE_OPTIONS.map((days) => {
              const active = rangeDays === days
              return (
                <button
                  key={days}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setRangeDays(days)}
                  className={cn(
                    'flex-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-none',
                    active
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {t('{0} روز', { '0': days.toLocaleString(numberLocale) })}
                </button>
              )
            })}
          </div>
          {isAdmin ? (
            <Select
              items={resellerSelectItems}
              value={filterResellerId || ALL_RESELLERS}
              onValueChange={(value) =>
                setResellerFilter(!value || value === ALL_RESELLERS ? '' : value)
              }
            >
              <SelectTrigger
                aria-label={t('فیلتر بر اساس نماینده')}
                className="h-10 w-full sm:h-8 sm:w-56"
              >
                <SelectValue placeholder={t('همه نمایندگان')} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_RESELLERS} label={t('همه نمایندگان')}>
                  {t('همه نمایندگان')}
                </SelectItem>
                {resellers.map((r) => (
                  <SelectItem
                    key={r.id}
                    value={r.id}
                    label={`${r.name} (${r.email})`}
                    description={r.email}
                  >
                    {r.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
          <Button
            variant="outline"
            className="h-10 sm:h-8"
            nativeButton={false}
            render={
              <Link
                to="/sales"
                search={filterResellerId ? { resellerId: filterResellerId } : {}}
              />
            }
          >
            <ReceiptIcon aria-hidden="true" className="size-4" />
            {t('تسویه و بدهی')}
          </Button>
        </div>
      </div>

      {isAdmin && filterResellerId ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-muted/40 px-4 py-2.5 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground">{t('فیلتر نماینده:')}</span>
            <span className="font-medium">
              {selectedReseller?.name ?? filterResellerId}
            </span>
            {selectedReseller?.email ? (
              <span dir="ltr" className="text-xs text-muted-foreground">
                ({selectedReseller.email})
              </span>
            ) : null}
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setResellerFilter('')}
          >
            <XIcon aria-hidden="true" className="size-3.5" />
            {t('بازگشت به همه نمایندگان')}
          </Button>
        </div>
      ) : null}

      {summaryError ? (
        <QueryErrorState
          error={summaryError}
          onRetry={() => void activeQuery.refetch()}
        />
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          title="فروش کل"
          value={formatToman(totalToman)}
          hint={t('{0} گیگابایت · {1} ردیف', {
            '0': (summary?.soldGb ?? 0).toLocaleString(numberLocale),
            '1': (summary?.eventCount ?? 0).toLocaleString(numberLocale),
          })}
          icon={<ReceiptIcon className="size-4" />}
          loading={loading}
        />
        <StatCard
          title="تسویه شده"
          value={formatToman(settledToman)}
          hint={t('{0}٪ از فروش کل', {
            '0': settledRatio.toLocaleString(numberLocale),
          })}
          icon={<CircleDollarSignIcon className="size-4" />}
          tone="good"
          loading={loading}
        />
        <StatCard
          title="ادعای پرداخت"
          value={formatToman(claimedToman)}
          hint="در انتظار تایید مدیر"
          icon={<HandCoinsIcon className="size-4" />}
          tone={claimedToman > 0 ? 'warning' : undefined}
          loading={loading}
        />
        <StatCard
          title="مانده بدهی"
          value={formatToman(outstandingToman)}
          hint="تا تسویه مدیر باز می‌ماند"
          icon={<WalletIcon className="size-4" />}
          tone={outstandingToman > 0 ? 'danger' : 'good'}
          loading={loading}
        />
      </div>

      <div className={cn('grid gap-4 lg:grid-cols-5', staleStyle)}>
        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle>
              {t('روند فروش {0} روز اخیر', {
                '0': rangeDays.toLocaleString(numberLocale),
              })}
            </CardTitle>
            <CardDescription>
              {t('مجموع مبلغ ردیف‌های مالی ثبت‌شده در هر روز')}
            </CardDescription>
            {!loading && activeQuery.data ? (
              <CardAction className="text-end text-xs text-muted-foreground">
                <div className="font-medium text-foreground tabular-nums">
                  {formatToman(trendStats.total)}
                </div>
                <div className="tabular-nums">
                  {t('میانگین روزانه: {0}', {
                    '0': formatToman(trendStats.average),
                  })}
                </div>
              </CardAction>
            ) : null}
          </CardHeader>
          <CardContent>
            {loading && !activeQuery.data ? (
              <Skeleton className="h-64 w-full" />
            ) : hasTrend ? (
              <div dir="ltr">
                <ChartContainer
                  config={trendChartConfig}
                  className="aspect-auto h-64 w-full"
                >
                  <AreaChart
                    data={trendData}
                    margin={{ left: 8, right: 8, top: 8, bottom: 0 }}
                  >
                    <defs>
                      <linearGradient
                        id="fillAmount"
                        x1="0"
                        y1="0"
                        x2="0"
                        y2="1"
                      >
                        <stop
                          offset="5%"
                          stopColor="var(--color-amount)"
                          stopOpacity={0.35}
                        />
                        <stop
                          offset="95%"
                          stopColor="var(--color-amount)"
                          stopOpacity={0.02}
                        />
                      </linearGradient>
                    </defs>
                    <CartesianGrid vertical={false} />
                    <XAxis
                      dataKey="label"
                      tickLine={false}
                      axisLine={false}
                      tickMargin={8}
                      minTickGap={24}
                    />
                    <YAxis
                      tickLine={false}
                      axisLine={false}
                      width={52}
                      tickFormatter={(value: number) =>
                        compactToman(value, locale)
                      }
                    />
                    <ChartTooltip
                      content={
                        <ChartTooltipContent
                          indicator="dot"
                          formatter={(value) => (
                            <div className="flex w-full items-center justify-between gap-4">
                              <span className="text-muted-foreground">
                                {t('فروش')}
                              </span>
                              <span className="font-mono font-medium">
                                {formatToman(Number(value))}
                              </span>
                            </div>
                          )}
                        />
                      }
                    />
                    <Area
                      dataKey="amount"
                      type="monotone"
                      fill="url(#fillAmount)"
                      stroke="var(--color-amount)"
                      strokeWidth={2}
                    />
                  </AreaChart>
                </ChartContainer>
              </div>
            ) : showEmpty ? (
              <EmptyChart
                message={t('هنوز فروشی در {0} روز اخیر ثبت نشده است', {
                  '0': rangeDays.toLocaleString(numberLocale),
                })}
              />
            ) : null}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>{t('ترکیب تسویه')}</CardTitle>
            <CardDescription>
              {t('سهم بدهی، ادعای پرداخت و تسویه')}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {loading && !activeQuery.data ? (
              <Skeleton className="h-64 w-full" />
            ) : settlementData.length > 0 ? (
              <>
                <div dir="ltr">
                  <ChartContainer
                    config={settlementChartConfig}
                    className="mx-auto aspect-square max-h-52"
                  >
                    <PieChart>
                      <ChartTooltip
                        content={
                          <ChartTooltipContent
                            hideLabel
                            nameKey="name"
                            formatter={(value, name) => (
                              <div className="flex w-full items-center justify-between gap-4">
                                <span className="text-muted-foreground">
                                  {t(
                                    settlementChartConfig[
                                      name as keyof typeof settlementChartConfig
                                    ]?.label ?? String(name),
                                  )}
                                </span>
                                <span className="font-mono font-medium">
                                  {formatToman(Number(value))}
                                </span>
                              </div>
                            )}
                          />
                        }
                      />
                      <Pie
                        data={settlementData}
                        dataKey="value"
                        nameKey="name"
                        innerRadius={48}
                        outerRadius={76}
                        strokeWidth={2}
                      >
                        {settlementData.map((entry) => (
                          <Cell key={entry.key} fill={entry.fill} />
                        ))}
                      </Pie>
                      <ChartLegend
                        content={<ChartLegendContent nameKey="name" />}
                      />
                    </PieChart>
                  </ChartContainer>
                </div>
                <div className="space-y-1.5 border-t pt-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                      <span className="size-2 rounded-full bg-[var(--chart-2)]" />
                      {t('تسویه شده')} (
                      {settledRatio.toLocaleString(numberLocale)}
                      {t('٪')})
                    </span>
                    <span className="font-medium tabular-nums">
                      {formatToman(settledToman)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                      <span className="size-2 rounded-full bg-[var(--chart-4)]" />
                      {t('ادعای پرداخت')} (
                      {claimedRatio.toLocaleString(numberLocale)}
                      {t('٪')})
                    </span>
                    <span className="font-medium tabular-nums">
                      {formatToman(claimedToman)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                      <span className="size-2 rounded-full bg-[var(--chart-5)]" />
                      {t('بدهی تاییدنشده')} (
                      {unclaimedRatio.toLocaleString(numberLocale)}
                      {t('٪')})
                    </span>
                    <span className="font-medium tabular-nums">
                      {formatToman(unclaimedToman)}
                    </span>
                  </div>
                </div>
              </>
            ) : showEmpty ? (
              <EmptyChart message={t('داده‌ای برای ترکیب تسویه نیست')} />
            ) : null}
          </CardContent>
          <CardFooter className="justify-between text-xs text-muted-foreground">
            <span>{t('بدهی باز')}</span>
            <span className="font-medium text-foreground tabular-nums">
              {formatToman(outstandingToman)}
            </span>
          </CardFooter>
        </Card>
      </div>

      <div
        className={cn(
          'grid gap-4',
          isAdmin &&
            !filterResellerId &&
            (loading || resellerBars.length > 0)
            ? 'lg:grid-cols-2'
            : 'grid-cols-1',
          staleStyle,
        )}
      >
        <Card>
          <CardHeader>
            <CardTitle>{t('فروش بر اساس نوع رویداد')}</CardTitle>
            <CardDescription>{t('ایجاد، تمدید و افزایش حجم')}</CardDescription>
          </CardHeader>
          <CardContent>
            {loading && !activeQuery.data ? (
              <Skeleton className="h-64 w-full" />
            ) : typeData.some((d) => d.amount > 0) ? (
              <div dir="ltr">
                <ChartContainer
                  config={typeChartConfig}
                  className="aspect-auto h-64 w-full"
                >
                  <BarChart
                    data={typeData}
                    margin={{ left: 8, right: 8, top: 8, bottom: 0 }}
                  >
                    <CartesianGrid vertical={false} />
                    <XAxis
                      dataKey="label"
                      tickLine={false}
                      axisLine={false}
                      tickMargin={8}
                    />
                    <YAxis
                      tickLine={false}
                      axisLine={false}
                      width={52}
                      tickFormatter={(value: number) =>
                        compactToman(value, locale)
                      }
                    />
                    <ChartTooltip
                      cursor={{ fill: 'var(--muted)' }}
                      content={
                        <ChartTooltipContent
                          formatter={(value) => (
                            <div className="flex w-full items-center justify-between gap-4">
                              <span className="text-muted-foreground">
                                {t('مبلغ')}
                              </span>
                              <span className="font-mono font-medium">
                                {formatToman(Number(value))}
                              </span>
                            </div>
                          )}
                        />
                      }
                    />
                    <Bar dataKey="amount" radius={6}>
                      {typeData.map((entry) => (
                        <Cell key={entry.type} fill={entry.fill} />
                      ))}
                    </Bar>
                  </BarChart>
                </ChartContainer>
              </div>
            ) : showEmpty ? (
              <EmptyChart message={t('هنوز رویداد مالی ثبت نشده است')} />
            ) : null}
          </CardContent>
        </Card>

        {isAdmin && !filterResellerId && (loading || resellerBars.length > 0) ? (
          <Card>
            <CardHeader>
              <CardTitle>{t('نمایندگان با بیشترین بدهی')}</CardTitle>
              <CardDescription>
                {t('برای مشاهده جزئیات، روی میله هر نماینده کلیک کنید')}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {loading && !activeQuery.data ? (
                <Skeleton className="h-64 w-full" />
              ) : (
                <div dir="ltr">
                  <ChartContainer
                    config={resellerChartConfig}
                    className="aspect-auto h-64 w-full"
                  >
                    <BarChart
                      data={resellerBars}
                      layout="vertical"
                      margin={{ left: 8, right: 8, top: 8, bottom: 0 }}
                    >
                      <CartesianGrid horizontal={false} />
                      <XAxis
                        type="number"
                        tickLine={false}
                        axisLine={false}
                        tickFormatter={(value: number) =>
                          compactToman(value, locale)
                        }
                      />
                      <YAxis
                        dataKey="name"
                        type="category"
                        width={88}
                        tickLine={false}
                        axisLine={false}
                      />
                      <ChartTooltip
                        cursor={{ fill: 'var(--muted)' }}
                        content={
                          <ChartTooltipContent
                            formatter={(value, name) => (
                              <div className="flex w-full items-center justify-between gap-4">
                                <span className="text-muted-foreground">
                                  {t(
                                    resellerChartConfig[
                                      name as keyof typeof resellerChartConfig
                                    ]?.label ?? String(name),
                                  )}
                                </span>
                                <span className="font-mono font-medium">
                                  {formatToman(Number(value))}
                                </span>
                              </div>
                            )}
                          />
                        }
                      />
                      <ChartLegend content={<ChartLegendContent />} />
                      <Bar
                        dataKey="unclaimed"
                        stackId="a"
                        fill="var(--color-unclaimed)"
                        className="cursor-pointer"
                        onClick={(entry) => {
                          const id = (
                            entry?.payload as { resellerId?: string } | undefined
                          )?.resellerId
                          if (id) setResellerFilter(id)
                        }}
                      />
                      <Bar
                        dataKey="claimed"
                        stackId="a"
                        fill="var(--color-claimed)"
                        className="cursor-pointer"
                        onClick={(entry) => {
                          const id = (
                            entry?.payload as { resellerId?: string } | undefined
                          )?.resellerId
                          if (id) setResellerFilter(id)
                        }}
                      />
                      <Bar
                        dataKey="settled"
                        stackId="a"
                        fill="var(--color-settled)"
                        radius={[0, 4, 4, 0]}
                        className="cursor-pointer"
                        onClick={(entry) => {
                          const id = (
                            entry?.payload as { resellerId?: string } | undefined
                          )?.resellerId
                          if (id) setResellerFilter(id)
                        }}
                      />
                    </BarChart>
                  </ChartContainer>
                </div>
              )}
            </CardContent>
          </Card>
        ) : null}
      </div>
    </div>
  )
}

function EmptyChart({ message }: { message: string }) {
  return (
    <div className="flex h-64 items-center justify-center rounded-lg border border-dashed text-sm text-muted-foreground">
      {message}
    </div>
  )
}
