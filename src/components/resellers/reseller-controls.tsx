import { useI18n } from '#/components/locale-provider'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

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
import { Input } from '#/components/ui/input'
import { Label } from '#/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select'
import { toast } from '#/components/ui/toast'
import { parseNonNegativeInt } from '#/lib/format'
import { toastError, toastSuccess } from '#/lib/toast'
import { orpc } from '#/orpc/client'

function parseLimit(value: string): { ok: true; value: number | null } | { ok: false } {
  if (value.trim() === '') return { ok: true, value: null }
  const parsed = parseNonNegativeInt(value)
  if (parsed == null) return { ok: false }
  return { ok: true, value: parsed }
}

/** Per-seller caps plus suspend / resume (disables or restores all their users). */
export function ResellerControls() {
  const { t, numberLocale } = useI18n()

  const queryClient = useQueryClient()
  const resellers = useQuery(orpc.admin.listResellers.queryOptions())
  const [resellerId, setResellerId] = useState('')
  const [maxUsers, setMaxUsers] = useState<string | null>(null)
  const [maxGb, setMaxGb] = useState<string | null>(null)
  const [confirmSuspend, setConfirmSuspend] = useState(false)
  const [pendingRetry, setPendingRetry] = useState<{
    resellerId: string
    suspend: boolean
    failed: string[]
  } | null>(null)
  const current = resellers.data?.find((r) => r.id === resellerId)

  const parsedUsers = parseLimit(maxUsers ?? String(current?.maxUsers ?? ''))
  const parsedGb = parseLimit(maxGb ?? String(current?.maxTotalGb ?? ''))
  const limitsDirty = maxUsers !== null || maxGb !== null
  const limitsValid = parsedUsers.ok && parsedGb.ok

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: orpc.admin.listResellers.key() })

  const saveLimits = useMutation({
    mutationFn: () => {
      if (!parsedUsers.ok || !parsedGb.ok) {
        throw new Error('مقدار عددی معتبر وارد کنید')
      }
      return orpc.tools.setResellerLimits.call({
        resellerId,
        maxUsers: parsedUsers.value,
        maxTotalGb: parsedGb.value,
      })
    },
    onSuccess: async () => {
      await refresh()
      setMaxUsers(null)
      setMaxGb(null)
      toastSuccess(t('سقف‌ها ذخیره شد'))
    },
    onError: (err) => toastError(t('ذخیره سقف‌ها انجام نشد'), err),
  })

  const toggle = useMutation({
    mutationFn: (suspend: boolean) =>
      suspend
        ? orpc.tools.suspendReseller.call({ resellerId })
        : orpc.tools.resumeReseller.call({ resellerId }),
    onSuccess: async (result, suspend) => {
      await Promise.all([
        refresh(),
        queryClient.invalidateQueries({ queryKey: orpc.vpnUsers.list.key() }),
      ])
      setConfirmSuspend(false)
      if (result.failed.length > 0) {
        setPendingRetry({
          resellerId,
          suspend,
          failed: result.failed.map((f) => f.username),
        })
        toast.add({
          type: 'error',
          title: t('{0} کاربر تغییر کرد، {1} ناموفق', {
            '0': result.changed.toLocaleString(numberLocale),
            '1': result.failed.length.toLocaleString(numberLocale),
          }),
          description: t('دوباره تلاش کنید؛ فقط کاربران باقی‌مانده پردازش می‌شوند'),
        })
      } else {
        setPendingRetry(null)
        toastSuccess(
          suspend ? t('نماینده تعلیق شد') : t('نماینده فعال شد'),
          t('{0} کاربر', { '0': result.changed.toLocaleString(numberLocale) }),
        )
      }
    },
    onError: (err) => toastError(t('عملیات انجام نشد'), err),
  })

  const suspended = current?.status === 'disabled'
  const activeRetry =
    pendingRetry && pendingRetry.resellerId === resellerId ? pendingRetry : null

  return (
    <Card>
      <CardHeader className="border-b">
        <CardTitle>{t('سقف‌ها و تعلیق')}</CardTitle>
        <CardDescription>
          {t('محدودیت تعداد و حجم کل، یا تعلیق موقت نماینده با همه کاربرانش')}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 pt-4">
        <Select
          items={(resellers.data ?? []).map((r) => ({
            value: r.id,
            label: r.name,
          }))}
          value={resellerId || null}
          onValueChange={(v) => {
            setResellerId(v ?? '')
            setMaxUsers(null)
            setMaxGb(null)
            setPendingRetry(null)
          }}
        >
          <SelectTrigger
            aria-label={t('انتخاب نماینده')}
            className="w-full sm:w-72"
          >
            <SelectValue placeholder={t('انتخاب نماینده')} />
          </SelectTrigger>
          <SelectContent>
            {(resellers.data ?? []).map((r) => (
              <SelectItem
                key={r.id}
                value={r.id}
                label={r.name}
                description={r.email}
              >
                {r.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {current ? (
          <div className="grid gap-6 md:grid-cols-2">
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label htmlFor="max-users">
                    {t('حداکثر کاربر (خالی = نامحدود)')}
                  </Label>
                  <Input
                    id="max-users"
                    dir="ltr"
                    inputMode="numeric"
                    aria-invalid={!parsedUsers.ok}
                    value={maxUsers ?? String(current.maxUsers ?? '')}
                    onChange={(e) => setMaxUsers(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="max-gb">{t('حداکثر حجم کل (گیگ)')}</Label>
                  <Input
                    id="max-gb"
                    dir="ltr"
                    inputMode="numeric"
                    aria-invalid={!parsedGb.ok}
                    value={maxGb ?? String(current.maxTotalGb ?? '')}
                    onChange={(e) => setMaxGb(e.target.value)}
                  />
                </div>
              </div>
              {!limitsValid ? (
                <p className="text-xs text-destructive">
                  {t('مقدار عددی معتبر وارد کنید')}
                </p>
              ) : null}
              <Button
                variant="outline"
                disabled={saveLimits.isPending || !limitsDirty || !limitsValid}
                onClick={() => saveLimits.mutate()}
              >
                {saveLimits.isPending ? t('در حال ذخیره…') : t('ذخیره سقف‌ها')}
              </Button>
            </div>
            <div className="space-y-3">
              <Badge variant={suspended ? 'destructive' : 'outline'}>
                {suspended ? t('تعلیق / غیرفعال') : t('فعال')}
              </Badge>
              <p className="text-sm text-muted-foreground">
                {t(
                  'تعلیق، همه کاربران فعال این نماینده را غیرفعال می‌کند. با فعال‌سازی دوباره، فقط همان کاربران برمی‌گردند؛ کاربرانی که خودش غیرفعال کرده بود دست نمی‌خورند.',
                )}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant={suspended ? 'default' : 'destructive'}
                  disabled={toggle.isPending}
                  onClick={() => {
                    if (!suspended) {
                      setConfirmSuspend(true)
                    } else {
                      toggle.mutate(false)
                    }
                  }}
                >
                  {suspended ? t('فعال‌سازی نماینده') : t('تعلیق نماینده')}
                </Button>
                {activeRetry ? (
                  <Button
                    variant="outline"
                    disabled={toggle.isPending}
                    onClick={() => toggle.mutate(activeRetry.suspend)}
                  >
                    {t('تلاش مجدد ({0} ناموفق)', {
                      '0': activeRetry.failed.length.toLocaleString(numberLocale),
                    })}
                  </Button>
                ) : null}
              </div>
              {activeRetry ? (
                <p className="text-xs text-destructive">
                  {t('کاربران ناموفق:')}{' '}
                  <span dir="ltr" className="font-mono">
                    {activeRetry.failed.slice(0, 5).join(', ')}
                    {activeRetry.failed.length > 5 ? '…' : ''}
                  </span>
                </p>
              ) : null}
            </div>
          </div>
        ) : null}
      </CardContent>

      <AlertDialog
        open={confirmSuspend}
        onOpenChange={(next) => {
          if (!next && toggle.isPending) return
          setConfirmSuspend(next)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('تعلیق نماینده')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t(
                'با تعلیق، تمام کاربران فعال این نماینده در سرور VPN غیرفعال می‌شوند. آیا مطمئن هستید؟',
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={toggle.isPending}>
              {t('انصراف')}
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={toggle.isPending}
              onClick={(e) => {
                e.preventDefault()
                toggle.mutate(true)
              }}
            >
              {toggle.isPending ? t('در حال انجام…') : t('تعلیق نماینده')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  )
}
