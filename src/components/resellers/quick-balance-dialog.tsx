import { useI18n } from '#/components/locale-provider'
import { QueryErrorState } from '#/components/query-error-state'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { WalletIcon } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Badge } from '#/components/ui/badge'
import { Button } from '#/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#/components/ui/dialog'
import { Input } from '#/components/ui/input'
import { Label } from '#/components/ui/label'

import { parseNonNegativeInt } from '#/lib/format'
import { toastError, toastSuccess } from '#/lib/toast'
import { orpc } from '#/orpc/client'
import type { ResellerRow } from './columns'

const PRESET_AMOUNTS = [50_000, 100_000, 200_000, 500_000, 1_000_000, 2_000_000]

export type QuickBalanceDialogProps = {
  reseller: ResellerRow | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function QuickBalanceDialog({
  reseller,
  open,
  onOpenChange,
}: QuickBalanceDialogProps) {
  const { t, formatToman } = useI18n()

  const queryClient = useQueryClient()
  const [tab, setTab] = useState<'credit' | 'absolute'>('credit')
  const [amount, setAmount] = useState('')
  const [absoluteBalance, setAbsoluteBalance] = useState('')
  const [reason, setReason] = useState('')

  useEffect(() => {
    setTab('credit')
    setAmount('')
    setAbsoluteBalance('')
    setReason('')
  }, [open, reseller?.id])

  const walletQuery = useQuery({
    ...orpc.wallet.forReseller.queryOptions({
      input: { resellerId: reseller?.id ?? '' },
    }),
    enabled: Boolean(open && reseller?.id),
  })

  const currentBalance =
    walletQuery.data?.balanceToman ?? reseller?.balanceToman ?? 0
  const outstanding = walletQuery.data?.outstandingToman ?? 0

  const parsedCredit = parseNonNegativeInt(amount)
  const parsedTarget = parseNonNegativeInt(absoluteBalance)
  const trimmedReason = reason.trim()
  const hasShortReason = trimmedReason.length > 0 && trimmedReason.length < 3
  const targetDiff =
    parsedTarget != null ? parsedTarget + outstanding - currentBalance : null

  const refreshAll = () =>
    Promise.all([
      queryClient.invalidateQueries({
        queryKey: orpc.admin.listResellers.key(),
      }),
      queryClient.invalidateQueries({
        queryKey: orpc.wallet.forReseller.key(),
      }),
      queryClient.invalidateQueries({
        queryKey: orpc.billing.adminSummary.key(),
      }),
      queryClient.invalidateQueries({
        queryKey: orpc.billing.list.key(),
      }),
      queryClient.invalidateQueries({
        queryKey: orpc.audit.list.key(),
      }),
    ])

  const creditMutation = useMutation({
    mutationFn: (amountToman: number) =>
      orpc.wallet.adjust.call({
        resellerId: reseller!.id,
        type: 'credit',
        amountToman,
        reason: trimmedReason || t('شارژ سریع توسط مدیر'),
      }),
    onSuccess: async () => {
      await refreshAll()
      toastSuccess(t('شارژ با موفقیت انجام شد'))
      setAmount('')
      setReason('')
      onOpenChange(false)
    },
    onError: (err) => toastError(t('شارژ انجام نشد'), err),
  })

  const setBalanceMutation = useMutation({
    mutationFn: (targetBalanceToman: number) =>
      orpc.wallet.setBalance.call({
        resellerId: reseller!.id,
        targetBalanceToman,
        reason: trimmedReason || undefined,
      }),
    onSuccess: async () => {
      await refreshAll()
      toastSuccess(t('موجودی کیف پول تنظیم شد'))
      setAbsoluteBalance('')
      setReason('')
      onOpenChange(false)
    },
    onError: (err) => toastError(t('تنظیم موجودی انجام نشد'), err),
  })

  const isPending = creditMutation.isPending || setBalanceMutation.isPending

  if (!reseller) return null

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && isPending) return
        onOpenChange(next)
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <div className="flex items-center gap-2 pe-8">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600">
              <WalletIcon className="size-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <DialogTitle className="truncate">
                {t('تنظیم موجودی:')} {reseller.name}
              </DialogTitle>
              <DialogDescription
                className="truncate font-mono text-xs rtl:text-right"
                dir="ltr"
              >
                {reseller.email}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="space-y-4 pt-2">
          {walletQuery.error ? (
            <QueryErrorState
              error={walletQuery.error}
              onRetry={() => void walletQuery.refetch()}
              compact
            />
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-muted/40 p-3 text-sm">
            <div className="space-y-0.5">
              <p className="text-xs text-muted-foreground">
                {t('موجودی فعلی:')}
              </p>
              <p className="font-semibold text-emerald-600 tabular-nums dark:text-emerald-400">
                {formatToman(currentBalance)}
              </p>
            </div>
            {outstanding > 0 ? (
              <div className="space-y-0.5 text-end">
                <p className="text-xs text-muted-foreground">
                  {t('بدهی باز:')}
                </p>
                <Badge
                  variant="outline"
                  className="border-destructive/30 text-destructive tabular-nums"
                >
                  {formatToman(outstanding)}
                </Badge>
              </div>
            ) : null}
          </div>

          <div
            role="tablist"
            aria-label={t('نوع تغییر موجودی')}
            className="flex rounded-lg bg-muted p-1 text-xs"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'credit'}
              className={`flex-1 rounded-md py-1.5 font-medium transition cursor-pointer ${
                tab === 'credit'
                  ? 'bg-background shadow-xs text-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
              onClick={() => setTab('credit')}
            >
              {t('افزایش سریع (شارژ)')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'absolute'}
              className={`flex-1 rounded-md py-1.5 font-medium transition cursor-pointer ${
                tab === 'absolute'
                  ? 'bg-background shadow-xs text-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
              onClick={() => setTab('absolute')}
            >
              {t('تنظیم موجودی نهایی')}
            </button>
          </div>

          {tab === 'credit' ? (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-muted-foreground">
                  {t('مبالغ آماده (۱ کلیک):')}
                </p>
                <div className="grid grid-cols-3 gap-1.5">
                  {PRESET_AMOUNTS.map((val) => (
                    <Button
                      key={val}
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs font-medium cursor-pointer tabular-nums"
                      disabled={isPending || hasShortReason}
                      onClick={() => creditMutation.mutate(val)}
                    >
                      +{formatToman(val)}
                    </Button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="quick-credit-amount" className="text-xs">
                  {t('یا وارد کردن مبلغ دلخواه (تومان):')}
                </Label>
                <Input
                  id="quick-credit-amount"
                  dir="ltr"
                  inputMode="numeric"
                  placeholder="500000"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
                {amount.trim() !== '' &&
                (parsedCredit == null || parsedCredit <= 0) ? (
                  <p className="text-[11px] text-destructive">
                    {t('مبلغ معتبر بزرگ‌تر از صفر وارد کنید')}
                  </p>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor="quick-target-balance" className="text-xs">
                {t('موجودی نهایی جدید (تومان):')}
              </Label>
              <Input
                id="quick-target-balance"
                dir="ltr"
                inputMode="numeric"
                placeholder={String(currentBalance)}
                value={absoluteBalance}
                onChange={(e) => setAbsoluteBalance(e.target.value)}
              />
              {absoluteBalance.trim() !== '' && parsedTarget == null ? (
                <p className="text-[11px] text-destructive">
                  {t('مقدار عددی معتبر وارد کنید')}
                </p>
              ) : null}
              {outstanding > 0 ? (
                <p className="text-[11px] text-amber-700 dark:text-amber-300">
                  {t(
                    'تنظیم موجودی نهایی ابتدا {0} بدهی باز را نیز تسویه می‌کند.',
                    { '0': formatToman(outstanding) },
                  )}
                </p>
              ) : null}
              {targetDiff != null ? (
                <p className="text-[11px] text-muted-foreground tabular-nums">
                  {targetDiff >= 0
                    ? t('افزایش ثبتی: {0}', { '0': formatToman(targetDiff) })
                    : t('کسر ثبتی: {0}', {
                        '0': formatToman(Math.abs(targetDiff)),
                      })}
                </p>
              ) : (
                <p className="text-[11px] text-muted-foreground">
                  {t('تفاضل به‌صورت خودکار محاسبه و در گردش حساب ثبت می‌شود.')}
                </p>
              )}
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="quick-balance-reason" className="text-xs">
              {t('توضیح یا بابت (اختیاری):')}
            </Label>
            <Input
              id="quick-balance-reason"
              placeholder={t('مثلاً: شارژ نقدی حضوری / هدیه')}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            {hasShortReason ? (
              <p className="text-[11px] text-destructive">
                {t('توضیح باید حداقل ۳ کاراکتر باشد یا خالی بماند')}
              </p>
            ) : null}
          </div>
        </div>

        <DialogFooter className="mt-2 sm:justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={isPending}
            onClick={() => onOpenChange(false)}
          >
            {t('انصراف')}
          </Button>
          {tab === 'credit' ? (
            <Button
              type="button"
              disabled={
                parsedCredit == null ||
                parsedCredit <= 0 ||
                hasShortReason ||
                isPending
              }
              onClick={() => {
                if (parsedCredit && parsedCredit > 0) {
                  creditMutation.mutate(parsedCredit)
                }
              }}
            >
              {creditMutation.isPending
                ? t('در حال انجام…')
                : t('افزایش موجودی')}
            </Button>
          ) : (
            <Button
              type="button"
              disabled={parsedTarget == null || hasShortReason || isPending}
              onClick={() => {
                if (parsedTarget != null) {
                  setBalanceMutation.mutate(parsedTarget)
                }
              }}
            >
              {setBalanceMutation.isPending
                ? t('در حال انجام…')
                : t('ثبت موجودی جدید')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
