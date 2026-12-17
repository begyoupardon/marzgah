import { useI18n } from '#/components/locale-provider'
import { QueryErrorState } from '#/components/query-error-state'
import { StatCard } from '#/components/stat-card'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '#/components/ui/alert-dialog'
import { Badge } from '#/components/ui/badge'
import { Button } from '#/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#/components/ui/card'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '#/components/ui/input-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select'
import { Skeleton } from '#/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#/components/ui/table'
import { useDebouncedValue } from '#/hooks/use-debounced-value'
import { settlementStatus } from '#/lib/billing'
import { eventTypeLabel } from '#/lib/sales-analytics'
import type { BillingEvent } from '#/lib/sales-analytics'
import { toastError, toastSuccess } from '#/lib/toast'
import { orpc } from '#/orpc/client'
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import {
  createFileRoute,
  getRouteApi,
  Link,
  useNavigate,
} from '@tanstack/react-router'
import { cn } from 'cn'
import {
  ChartColumnIcon,
  CircleDollarSignIcon,
  DownloadIcon,
  HandCoinsIcon,
  SearchIcon,
  WalletIcon,
  XIcon,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import * as z from 'zod'

type BillingStatusFilter = 'all' | 'outstanding' | 'claimed' | 'settled'

const ALL_RESELLERS = '__all__'

const salesSearchSchema = z.object({
  resellerId: z.string().min(1).optional().catch(undefined),
  status: z
    .enum(['all', 'outstanding', 'claimed', 'settled'])
    .optional()
    .catch(undefined),
})

export const Route = createFileRoute('/_authenticated/sales')({
  validateSearch: salesSearchSchema,
  component: SalesPage,
})

const authRoute = getRouteApi('/_authenticated')

const STATUS_TABS: Array<{ value: BillingStatusFilter; label: string }> = [
  { value: 'outstanding', label: 'بدهی' },
  { value: 'claimed', label: 'ادعای پرداخت' },
  { value: 'settled', label: 'تسویه شده' },
  { value: 'all', label: 'همه' },
]

function SettlementBadge({ event }: { event: BillingEvent }) {
  const { t } = useI18n()

  const status = settlementStatus(event)
  if (status === 'settled') {
    return (
      <Badge className="border-0 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
        {t('تسویه شده')}
      </Badge>
    )
  }
  if (status === 'claimed') {
    return (
      <Badge className="border-0 bg-amber-500/15 text-amber-700 dark:text-amber-300">
        {t('ادعای پرداخت')}
      </Badge>
    )
  }
  return (
    <Badge className="border-0 bg-destructive/10 text-destructive">
      {t('بدهی')}
    </Badge>
  )
}

function SalesPage() {
  const { t, formatToman, numberLocale, formatDate } = useI18n()
  const { session } = authRoute.useRouteContext()
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const queryClient = useQueryClient()
  const isAdmin = session.user.role === 'admin'

  const filterResellerId = isAdmin ? (search.resellerId ?? '') : ''
  const statusFilter: BillingStatusFilter = search.status ?? 'outstanding'
  const [page, setPage] = useState(1)
  const [searchInput, setSearchInput] = useState('')
  const debouncedQuery = useDebouncedValue(searchInput.trim(), 300)
  const [pending, setPending] = useState<{
    mode: 'claim' | 'settle' | 'unsettle'
    event: BillingEvent
  } | null>(null)

  useEffect(() => {
    setPage(1)
  }, [debouncedQuery, filterResellerId, statusFilter])

  const updateFilters = (patch: {
    resellerId?: string
    status?: BillingStatusFilter
  }) => {
    const nextReseller =
      patch.resellerId !== undefined ? patch.resellerId : filterResellerId
    const nextStatus = patch.status !== undefined ? patch.status : statusFilter
    setPage(1)
    void navigate({
      search: {
        resellerId: nextReseller || undefined,
        status: nextStatus === 'outstanding' ? undefined : nextStatus,
      },
      replace: true,
    })
  }

  const resellerSummaryQuery = useQuery({
    ...orpc.billing.mySummary.queryOptions({
      input: {
        page,
        status: statusFilter,
        ...(debouncedQuery ? { q: debouncedQuery } : {}),
      },
    }),
    enabled: !isAdmin,
    placeholderData: keepPreviousData,
  })

  const adminSummaryQuery = useQuery({
    ...orpc.billing.adminSummary.queryOptions({
      input: {
        ...(filterResellerId ? { resellerId: filterResellerId } : {}),
        page,
        status: statusFilter,
        ...(debouncedQuery ? { q: debouncedQuery } : {}),
      },
    }),
    enabled: isAdmin,
    placeholderData: keepPreviousData,
  })

  const activeQuery = isAdmin ? adminSummaryQuery : resellerSummaryQuery

  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: orpc.billing.mySummary.key() }),
      queryClient.invalidateQueries({
        queryKey: orpc.billing.adminSummary.key(),
      }),
      queryClient.invalidateQueries({ queryKey: orpc.billing.list.key() }),
      queryClient.invalidateQueries({ queryKey: orpc.audit.list.key() }),
      queryClient.invalidateQueries({ queryKey: orpc.wallet.mine.key() }),
      queryClient.invalidateQueries({
        queryKey: orpc.wallet.forReseller.key(),
      }),
      queryClient.invalidateQueries({ queryKey: orpc.vpnUsers.list.key() }),
      queryClient.invalidateQueries({ queryKey: orpc.dashboard.key() }),
    ])
  }

  const claimMutation = useMutation({
    mutationFn: (eventId: string) => orpc.billing.claimPaid.call({ eventId }),
    onSuccess: async () => {
      await invalidate()
      toastSuccess(t('پرداخت اعلام شد'))
      setPending(null)
    },
    onError: (err) => {
      toastError(t('اعلام پرداخت انجام نشد'), err)
    },
  })

  const settleMutation = useMutation({
    mutationFn: (eventId: string) => orpc.billing.settle.call({ eventId }),
    onSuccess: async () => {
      await invalidate()
      toastSuccess(t('تسویه تایید شد'))
      setPending(null)
    },
    onError: (err) => {
      toastError(t('تایید تسویه انجام نشد'), err)
    },
  })

  const unsettleMutation = useMutation({
    mutationFn: (eventId: string) => orpc.billing.unsettle.call({ eventId }),
    onSuccess: async () => {
      await invalidate()
      toastSuccess(t('تسویه برگشت خورد'))
      setPending(null)
    },
    onError: (err) => {
      toastError(t('برگشت تسویه انجام نشد'), err)
    },
  })

  const exportMutation = useMutation({
    mutationFn: () =>
      orpc.tools.exportBilling.call({
        ...(isAdmin && filterResellerId
          ? { resellerId: filterResellerId }
          : {}),
        ...(statusFilter === 'settled'
          ? { settled: true }
          : statusFilter === 'outstanding' || statusFilter === 'claimed'
            ? { settled: false }
            : {}),
      }),
    onSuccess: ({ csv, filename }) => {
      const url = URL.createObjectURL(
        new Blob([csv], { type: 'text/csv;charset=utf-8' }),
      )
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = filename
      anchor.click()
      URL.revokeObjectURL(url)
    },
    onError: (err) => toastError(t('خروجی گرفتن انجام نشد'), err),
  })

  const summary = activeQuery.data?.summary
  const summaryError = activeQuery.error
  const events = (activeQuery.data?.events ?? []) as BillingEvent[]
  const pageCount = activeQuery.data?.pageCount ?? 0
  const totalCount = activeQuery.data?.totalCount ?? events.length
  const currentPage = activeQuery.data?.page ?? page

  const busy =
    claimMutation.isPending ||
    settleMutation.isPending ||
    unsettleMutation.isPending

  const loading = activeQuery.isLoading
  const resellers = adminSummaryQuery.data?.resellers ?? []
  const byReseller = adminSummaryQuery.data?.byReseller ?? []

  const resellerMap = useMemo(
    () => new Map(resellers.map((r) => [r.id, r])),
    [resellers],
  )
  const selectedReseller = filterResellerId
    ? resellerMap.get(filterResellerId)
    : undefined

  const totalToman = summary?.totalToman ?? 0
  const settledToman = summary?.settledToman ?? 0
  const claimedToman = summary?.claimedToman ?? 0
  const outstandingToman = summary?.outstandingToman ?? 0
  const unclaimedToman = Math.max(0, outstandingToman - claimedToman)

  const settledPct =
    totalToman > 0 ? Math.round((settledToman / totalToman) * 100) : 0
  const claimedPct =
    totalToman > 0 ? Math.round((claimedToman / totalToman) * 100) : 0
  const unclaimedPct =
    totalToman > 0 ? Math.max(0, 100 - settledPct - claimedPct) : 0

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

  const confirmCopy =
    pending?.mode === 'claim'
      ? {
          title: t('اعلام پرداخت'),
          description: t(
            'آیا پرداخت این ردیف را انجام داده‌اید؟ تا تایید مدیر، بدهی باز می‌ماند.',
          ),
          confirm: t('پرداخت کردم'),
        }
      : pending?.mode === 'settle'
        ? {
            title: t('تایید تسویه'),
            description: t('با تایید، این مبلغ از بدهی نماینده کم می‌شود.'),
            confirm: t('تسویه شد'),
          }
        : {
            title: t('برگشت تسویه'),
            description: t('این ردیف دوباره به بدهی باز برمی‌گردد.'),
            confirm: t('برگشت تسویه'),
          }

  const showResellerColumn = isAdmin && !filterResellerId

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {t('تسویه و بدهی')}
          </h1>
          <p className="text-sm text-muted-foreground">
            {t('اعلام پرداخت، تایید تسویه و پیگیری بدهی‌های باز')}
          </p>
        </div>
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
          {isAdmin ? (
            <Select
              items={resellerSelectItems}
              value={filterResellerId || ALL_RESELLERS}
              onValueChange={(value) => {
                updateFilters({
                  resellerId: !value || value === ALL_RESELLERS ? '' : value,
                })
              }}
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
            disabled={exportMutation.isPending}
            onClick={() => exportMutation.mutate()}
          >
            <DownloadIcon aria-hidden="true" className="size-4" />
            {exportMutation.isPending ? t('در حال خروجی…') : t('خروجی CSV')}
          </Button>
          <Button
            variant="outline"
            className="h-10 sm:h-8"
            nativeButton={false}
            render={
              <Link
                to="/analytics"
                search={filterResellerId ? { resellerId: filterResellerId } : {}}
              />
            }
          >
            <ChartColumnIcon aria-hidden="true" className="size-4" />
            {t('آمار فروش')}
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
            onClick={() => updateFilters({ resellerId: '' })}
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

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          title="مانده بدهی"
          value={formatToman(outstandingToman)}
          hint={
            claimedToman > 0
              ? t('شامل {0} ادعای پرداخت', {
                  '0': formatToman(claimedToman),
                })
              : t('تا تایید مدیر باز است')
          }
          icon={<WalletIcon className="size-4" />}
          tone={outstandingToman > 0 ? 'danger' : 'good'}
          loading={loading}
          active={statusFilter === 'outstanding'}
          onClick={() => updateFilters({ status: 'outstanding' })}
        />
        <StatCard
          title="ادعای پرداخت"
          value={formatToman(claimedToman)}
          hint="منتظر تایید مدیر"
          icon={<HandCoinsIcon className="size-4" />}
          tone={claimedToman > 0 ? 'warning' : undefined}
          loading={loading}
          active={statusFilter === 'claimed'}
          onClick={() => updateFilters({ status: 'claimed' })}
        />
        <StatCard
          title="تسویه شده"
          value={formatToman(settledToman)}
          hint={t('از کل {0}', { '0': formatToman(totalToman) })}
          icon={<CircleDollarSignIcon className="size-4" />}
          tone="good"
          loading={loading}
          active={statusFilter === 'settled'}
          onClick={() => updateFilters({ status: 'settled' })}
        />
      </div>

      {totalToman > 0 ? (
        <Card size="sm">
          <CardContent className="space-y-2.5 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-foreground">
                {t('نسبت تسویه کل')}
              </span>
              <span className="text-muted-foreground tabular-nums">
                {t('{0}٪ تسویه شده', {
                  '0': settledPct.toLocaleString(numberLocale),
                })}
              </span>
            </div>
            <div
              className="flex h-2 w-full overflow-hidden rounded-full bg-muted"
              role="img"
              aria-label={t('نسبت تسویه کل')}
            >
              {settledPct > 0 ? (
                <div
                  className="bg-emerald-500 transition-all"
                  style={{ width: `${settledPct}%` }}
                />
              ) : null}
              {claimedPct > 0 ? (
                <div
                  className="bg-amber-500 transition-all"
                  style={{ width: `${claimedPct}%` }}
                />
              ) : null}
              {unclaimedPct > 0 ? (
                <div
                  className="bg-destructive transition-all"
                  style={{ width: `${unclaimedPct}%` }}
                />
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-full bg-emerald-500" />
                {t('تسویه شده')}: {formatToman(settledToman)}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-full bg-amber-500" />
                {t('ادعای پرداخت')}: {formatToman(claimedToman)}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-full bg-destructive" />
                {t('بدهی تاییدنشده')}: {formatToman(unclaimedToman)}
              </span>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {isAdmin && !filterResellerId ? (
        <Card>
          <CardHeader className="border-b">
            <CardTitle>{t('بدهی نمایندگان')}</CardTitle>
            <CardDescription>
              {t('برای مشاهده و تسویه ردیف‌های هر نماینده روی آن کلیک کنید')}
            </CardDescription>
          </CardHeader>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>{t('نماینده')}</TableHead>
                  <TableHead>{t('فروش')}</TableHead>
                  <TableHead>{t('تسویه')}</TableHead>
                  <TableHead>{t('ادعای پرداخت')}</TableHead>
                  <TableHead>{t('بدهی')}</TableHead>
                  <TableHead className="min-w-28">{t('وضعیت تسویه')}</TableHead>
                  <TableHead className="text-end">{t('عملیات')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading && !adminSummaryQuery.data ? (
                  Array.from({ length: 3 }).map((_, idx) => (
                    <TableRow key={idx}>
                      <TableCell colSpan={7}>
                        <Skeleton className="h-8 w-full" />
                      </TableCell>
                    </TableRow>
                  ))
                ) : (
                  <>
                    {byReseller.map((row) => {
                      const ratio =
                        row.totalToman > 0
                          ? Math.round((row.settledToman / row.totalToman) * 100)
                          : 0
                      return (
                        <TableRow
                          key={row.resellerId}
                          className="cursor-pointer"
                          onClick={() =>
                            updateFilters({ resellerId: row.resellerId })
                          }
                        >
                          <TableCell>
                            <div className="flex flex-col gap-0.5">
                              <span className="font-medium">
                                {row.reseller?.name ?? row.resellerId}
                              </span>
                              {row.reseller?.email ? (
                                <span
                                  dir="ltr"
                                  className="w-fit text-xs text-muted-foreground rtl:text-right"
                                >
                                  {row.reseller.email}
                                </span>
                              ) : null}
                            </div>
                          </TableCell>
                          <TableCell className="tabular-nums">
                            {formatToman(row.totalToman)}
                          </TableCell>
                          <TableCell className="tabular-nums">
                            {formatToman(row.settledToman)}
                          </TableCell>
                          <TableCell className="tabular-nums">
                            {row.claimedToman > 0 ? (
                              <span className="font-medium text-amber-600 dark:text-amber-400">
                                {formatToman(row.claimedToman)}
                              </span>
                            ) : (
                              formatToman(0)
                            )}
                          </TableCell>
                          <TableCell
                            className={cn(
                              'font-medium tabular-nums',
                              row.outstandingToman > 0
                                ? 'text-destructive'
                                : 'text-emerald-600 dark:text-emerald-400',
                            )}
                          >
                            {formatToman(row.outstandingToman)}
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-2">
                              <div className="h-1.5 w-16 overflow-hidden rounded-full bg-muted">
                                <div
                                  className="h-full rounded-full bg-emerald-500"
                                  style={{ width: `${ratio}%` }}
                                />
                              </div>
                              <span className="text-xs text-muted-foreground tabular-nums">
                                {ratio.toLocaleString(numberLocale)}
                                {t('٪')}
                              </span>
                            </div>
                          </TableCell>
                          <TableCell className="text-end">
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={(e) => {
                                e.stopPropagation()
                                updateFilters({ resellerId: row.resellerId })
                              }}
                            >
                              {t('جزئیات')}
                            </Button>
                          </TableCell>
                        </TableRow>
                      )
                    })}
                    {!summaryError && byReseller.length === 0 ? (
                      <TableRow>
                        <TableCell
                          colSpan={7}
                          className="h-20 text-center text-sm text-muted-foreground"
                        >
                          {t('هنوز ردیف مالی ثبت نشده است')}
                        </TableCell>
                      </TableRow>
                    ) : null}
                  </>
                )}
              </TableBody>
            </Table>
          </div>
        </Card>
      ) : null}

      <Card>
        <CardHeader className="gap-4 border-b">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>{t('ردیف‌های مالی')}</CardTitle>
              <CardDescription>
                {loading && !activeQuery.data
                  ? t('در حال بارگذاری…')
                  : t('{0} ردیف', {
                      '0': totalCount.toLocaleString(numberLocale),
                    })}
                {statusFilter !== 'all' ? t(' با فیلتر فعلی') : ''}
                {activeQuery.isFetching && !loading
                  ? ` · ${t('در حال به‌روزرسانی…')}`
                  : ''}
              </CardDescription>
            </div>
            <InputGroup className="w-full sm:w-64">
              <InputGroupAddon>
                <SearchIcon className="size-4" aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput
                aria-label={t('جستجو بر اساس نام کاربری')}
                placeholder={t('جستجوی نام کاربری…')}
                dir="ltr"
                className="rtl:text-right"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
              />
              {searchInput ? (
                <InputGroupAddon align="inline-end">
                  <InputGroupButton
                    aria-label={t('پاک کردن جستجو')}
                    onClick={() => setSearchInput('')}
                  >
                    <XIcon />
                  </InputGroupButton>
                </InputGroupAddon>
              ) : null}
            </InputGroup>
          </div>
          <div
            role="tablist"
            aria-label={t('وضعیت تسویه')}
            className="flex flex-wrap gap-1.5"
          >
            {STATUS_TABS.map((tab) => {
              const active = statusFilter === tab.value
              return (
                <button
                  key={tab.value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => updateFilters({ status: tab.value })}
                  className={cn(
                    'rounded-lg px-3 py-1.5 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    active
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground',
                  )}
                >
                  {t(tab.label)}
                </button>
              )
            })}
          </div>
        </CardHeader>

        <div
          className={cn(
            'grid gap-3 p-4 md:hidden',
            activeQuery.isPlaceholderData && 'opacity-60 transition-opacity',
          )}
        >
          {loading && !activeQuery.data ? (
            Array.from({ length: 3 }).map((_, idx) => (
              <Skeleton key={idx} className="h-28 w-full rounded-2xl" />
            ))
          ) : (
            <>
              {events.map((event) => {
                const owner = showResellerColumn
                  ? resellerMap.get(event.resellerId)
                  : undefined
                return (
                  <article
                    key={event.id}
                    className="space-y-3 rounded-2xl border bg-card p-4 shadow-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <p
                          className="inline-block max-w-full truncate font-mono text-sm font-semibold rtl:text-right"
                          dir="ltr"
                        >
                          {event.marzbanUsername}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {t(eventTypeLabel(event.type))} ·{' '}
                          {t('{0} گیگ', {
                            '0': event.dataLimitGb.toLocaleString(numberLocale),
                          })}
                          {event.durationDays
                            ? ` · ${event.durationDays.toLocaleString(numberLocale)} ${t('روز')}`
                            : event.durationMonths
                              ? ` · ${event.durationMonths.toLocaleString(numberLocale)} ${t('ماه')}`
                              : ''}
                        </p>
                        {owner ? (
                          <p className="text-xs text-muted-foreground">
                            {t('نماینده')}: {owner.name}
                          </p>
                        ) : null}
                      </div>
                      <SettlementBadge event={event} />
                    </div>
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-muted-foreground">{t('مبلغ')}</span>
                      <span className="font-medium tabular-nums">
                        {formatToman(event.amountToman)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span>{formatDate(event.createdAt)}</span>
                      <EventActions
                        event={event}
                        isAdmin={isAdmin}
                        busy={busy}
                        onClaim={() => setPending({ mode: 'claim', event })}
                        onSettle={() => setPending({ mode: 'settle', event })}
                        onUnsettle={() =>
                          setPending({ mode: 'unsettle', event })
                        }
                      />
                    </div>
                  </article>
                )
              })}
              {!summaryError && events.length === 0 ? (
                <div className="rounded-2xl border border-dashed p-10 text-center text-sm text-muted-foreground">
                  {debouncedQuery
                    ? t('ردیفی با این جستجو پیدا نشد')
                    : t('ردیفی برای نمایش نیست')}
                </div>
              ) : null}
            </>
          )}
        </div>

        <div
          className={cn(
            'hidden overflow-x-auto md:block',
            activeQuery.isPlaceholderData && 'opacity-60 transition-opacity',
          )}
        >
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>{t('کاربر')}</TableHead>
                {showResellerColumn ? (
                  <TableHead>{t('نماینده')}</TableHead>
                ) : null}
                <TableHead>{t('نوع')}</TableHead>
                <TableHead>{t('حجم')}</TableHead>
                <TableHead>{t('مبلغ')}</TableHead>
                <TableHead>{t('وضعیت')}</TableHead>
                <TableHead>{t('تاریخ')}</TableHead>
                <TableHead className="text-end">{t('عملیات')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && !activeQuery.data ? (
                Array.from({ length: 4 }).map((_, idx) => (
                  <TableRow key={idx}>
                    <TableCell colSpan={showResellerColumn ? 8 : 7}>
                      <Skeleton className="h-8 w-full" />
                    </TableCell>
                  </TableRow>
                ))
              ) : (
                <>
                  {events.map((event) => {
                    const owner = showResellerColumn
                      ? resellerMap.get(event.resellerId)
                      : undefined
                    return (
                      <TableRow key={event.id}>
                        <TableCell>
                          <span
                            className="inline-block max-w-48 truncate font-mono text-sm rtl:text-right"
                            dir="ltr"
                          >
                            {event.marzbanUsername}
                          </span>
                        </TableCell>
                        {showResellerColumn ? (
                          <TableCell className="text-sm">
                            {owner?.name ?? event.resellerId}
                          </TableCell>
                        ) : null}
                        <TableCell>{t(eventTypeLabel(event.type))}</TableCell>
                        <TableCell className="tabular-nums">
                          {t('{0} گیگ', {
                            '0': event.dataLimitGb.toLocaleString(numberLocale),
                          })}
                          {event.durationDays
                            ? ` · ${event.durationDays.toLocaleString(numberLocale)} ${t('روز')}`
                            : event.durationMonths
                              ? ` · ${event.durationMonths.toLocaleString(numberLocale)} ${t('ماه')}`
                              : ''}
                        </TableCell>
                        <TableCell className="tabular-nums">
                          {formatToman(event.amountToman)}
                        </TableCell>
                        <TableCell>
                          <SettlementBadge event={event} />
                        </TableCell>
                        <TableCell className="text-sm text-muted-foreground">
                          {formatDate(event.createdAt)}
                        </TableCell>
                        <TableCell className="text-end">
                          <EventActions
                            event={event}
                            isAdmin={isAdmin}
                            busy={busy}
                            onClaim={() => setPending({ mode: 'claim', event })}
                            onSettle={() =>
                              setPending({ mode: 'settle', event })
                            }
                            onUnsettle={() =>
                              setPending({ mode: 'unsettle', event })
                            }
                          />
                        </TableCell>
                      </TableRow>
                    )
                  })}
                  {!summaryError && events.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={showResellerColumn ? 8 : 7}
                        className="h-24 text-center text-sm text-muted-foreground"
                      >
                        {debouncedQuery
                          ? t('ردیفی با این جستجو پیدا نشد')
                          : t('ردیفی برای نمایش نیست')}
                      </TableCell>
                    </TableRow>
                  ) : null}
                </>
              )}
            </TableBody>
          </Table>
        </div>

        {pageCount > 1 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t p-4">
            <span className="text-xs text-muted-foreground">
              {t('صفحه {0} از {1}', {
                '0': currentPage.toLocaleString(numberLocale),
                '1': pageCount.toLocaleString(numberLocale),
              })}
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                disabled={currentPage <= 1 || activeQuery.isPlaceholderData}
                onClick={() => setPage(Math.max(1, currentPage - 1))}
              >
                {t('قبلی')}
              </Button>
              <Button
                variant="outline"
                disabled={
                  currentPage >= pageCount || activeQuery.isPlaceholderData
                }
                onClick={() => setPage(currentPage + 1)}
              >
                {t('بعدی')}
              </Button>
            </div>
          </div>
        ) : null}
      </Card>

      <AlertDialog
        open={pending != null}
        onOpenChange={(open) => {
          if (!open && !busy) setPending(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmCopy.title}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmCopy.description}{' '}
              {pending ? (
                <span className="font-mono text-foreground" dir="ltr">
                  {pending.event.marzbanUsername}
                </span>
              ) : null}{' '}
              ({formatToman(pending?.event.amountToman ?? 0)})
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>{t('انصراف')}</AlertDialogCancel>
            <AlertDialogAction
              variant={pending?.mode === 'unsettle' ? 'destructive' : 'default'}
              disabled={busy}
              onClick={(e) => {
                e.preventDefault()
                if (!pending) return
                if (pending.mode === 'claim') {
                  claimMutation.mutate(pending.event.id)
                } else if (pending.mode === 'settle') {
                  settleMutation.mutate(pending.event.id)
                } else {
                  unsettleMutation.mutate(pending.event.id)
                }
              }}
            >
              {busy ? t('در حال انجام…') : confirmCopy.confirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function EventActions({
  event,
  isAdmin,
  busy,
  onClaim,
  onSettle,
  onUnsettle,
}: {
  event: BillingEvent
  isAdmin: boolean
  busy?: boolean
  onClaim: () => void
  onSettle: () => void
  onUnsettle: () => void
}) {
  const { t } = useI18n()

  const status = settlementStatus(event)
  if (isAdmin) {
    if (status === 'settled') {
      return (
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={onUnsettle}
        >
          {t('برگشت تسویه')}
        </Button>
      )
    }
    return (
      <Button size="sm" disabled={busy} onClick={onSettle}>
        {t('تایید تسویه')}
      </Button>
    )
  }
  if (status === 'outstanding') {
    return (
      <Button size="sm" variant="outline" disabled={busy} onClick={onClaim}>
        {t('پرداخت کردم')}
      </Button>
    )
  }
  return null
}
