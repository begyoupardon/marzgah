import { UserAccessEditor } from '#/components/access/user-access-editor'
import { useI18n } from '#/components/locale-provider'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery } from '@tanstack/react-query'
import { cn } from 'cn'
import { useEffect, useMemo, useState } from 'react'
import { Controller, useForm, useWatch } from 'react-hook-form'

import { Button } from '#/components/ui/button'
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '#/components/ui/field'
import { Input } from '#/components/ui/input'
import { Switch } from '#/components/ui/switch'
import { Textarea } from '#/components/ui/textarea'
import {
  DataLimitField,
  DurationDaysField,
} from '#/components/vpn-users/plan-fields'
import { ResponsiveFormShell } from '#/components/vpn-users/responsive-form-shell'
import { SubscriptionShareDialog } from '#/components/vpn-users/subscription-share-dialog'
import { amountToman, billingGbFromBytes } from '#/lib/billing'
import { getErrorMessage } from '#/lib/errors'
import { statusColor, statusLabel } from '#/lib/format'
import { toastError, toastSuccess } from '#/lib/toast'
import {
  bytesToGb,
  DURATION_DAYS,
  durationLabel,
  editVpnUserFormSchema,
  gbToBytes,
  renewExpireAt,
  renewVpnUserFormSchema,
  UNLIMITED_DURATION,
} from '#/lib/vpn-plans'
import type {
  DurationChoice,
  EditVpnUserFormValues,
  RenewVpnUserFormValues,
} from '#/lib/vpn-plans'
import { orpc } from '#/orpc/client'

export type ManageVpnUser = {
  id: string
  marzbanUsername: string
  status: string
  dataLimitBytes: number | null
  usedTrafficBytes: number
  expireAt: string | null
  note: string | null
  subscriptionUrl: string | null
  resellerId?: string
}

type ManageMode = 'edit' | 'renew' | 'access'

const EDIT_FORM_ID = 'manage-vpn-edit-form'
const RENEW_FORM_ID = 'manage-vpn-renew-form'

export function ManageVpnUserSheet({
  user,
  open,
  onOpenChange,
  pricePerGbToman,
  allowUnlimitedExpire = false,
  isAdmin: isAdminProp,
  onSuccess,
}: {
  user: ManageVpnUser | null
  open: boolean
  onOpenChange: (open: boolean) => void
  pricePerGbToman?: number | null
  allowUnlimitedExpire?: boolean
  isAdmin?: boolean
  onSuccess: () => void | Promise<unknown>
}) {
  const { t, formatBytes, formatDate, formatToman, numberLocale } = useI18n()
  const me = useQuery({
    ...orpc.me.queryOptions(),
    enabled: isAdminProp === undefined && open,
  })
  const isAdmin = isAdminProp ?? me.data?.user.role === 'admin'

  const [mode, setMode] = useState<ManageMode>('renew')
  const [shareOpen, setShareOpen] = useState(false)

  const editForm = useForm<EditVpnUserFormValues>({
    resolver: zodResolver(editVpnUserFormSchema),
    defaultValues: { dataLimitGb: 25, note: '', password: '' },
    mode: 'onTouched',
  })

  const renewForm = useForm<RenewVpnUserFormValues>({
    resolver: zodResolver(renewVpnUserFormSchema),
    defaultValues: {
      durationDays: 30,
      additionalDataLimitGb: 25,
      reactivate: true,
    },
    mode: 'onTouched',
  })

  useEffect(() => {
    if (!open || !user) return
    setMode('renew')
    editForm.clearErrors()
    renewForm.clearErrors()
    const gb = bytesToGb(user.dataLimitBytes) ?? 25
    editForm.reset({ dataLimitGb: gb, note: user.note ?? '', password: '' })
    renewForm.reset({
      durationDays: 30,
      additionalDataLimitGb: gb,
      reactivate: true,
    })
  }, [open, user, editForm, renewForm])

  const editMutation = useMutation({
    ...orpc.vpnUsers.update.mutationOptions(),
    onSuccess: async (_data, vars) => {
      onOpenChange(false)
      await onSuccess()
      toastSuccess(t('کاربر ویرایش شد'), vars.username)
    },
    onError: (err) => {
      editForm.setError('root', { message: t(getErrorMessage(err)) })
      toastError(t('ویرایش کاربر انجام نشد'), err)
    },
  })

  const renewMutation = useMutation({
    ...orpc.vpnUsers.renew.mutationOptions(),
    onSuccess: async (_data, vars) => {
      onOpenChange(false)
      await onSuccess()
      toastSuccess(t('کاربر تمدید شد'), vars.username)
    },
    onError: (err) => {
      renewForm.setError('root', { message: t(getErrorMessage(err)) })
      toastError(t('تمدید کاربر انجام نشد'), err)
    },
  })

  const renewDuration = useWatch({
    control: renewForm.control,
    name: 'durationDays',
  })
  const renewGb = useWatch({
    control: renewForm.control,
    name: 'additionalDataLimitGb',
  })

  const durationOptions: DurationChoice[] = allowUnlimitedExpire
    ? [...DURATION_DAYS, UNLIMITED_DURATION]
    : [...DURATION_DAYS]

  const renewPreview = useMemo(
    () => (open ? renewExpireAt(user?.expireAt, renewDuration ?? 30) : null),
    [open, user?.expireAt, renewDuration],
  )

  const renewPrice =
    pricePerGbToman != null &&
    typeof renewGb === 'number' &&
    Number.isFinite(renewGb)
      ? amountToman(billingGbFromBytes(gbToBytes(renewGb)), pricePerGbToman)
      : null

  const pending = editMutation.isPending || renewMutation.isPending
  const activeFormId = mode === 'edit' ? EDIT_FORM_ID : RENEW_FORM_ID

  function onEditSubmit(values: EditVpnUserFormValues) {
    if (!user) return
    editForm.clearErrors('root')
    const password = values.password?.trim()
    editMutation.mutate({
      username: user.marzbanUsername,
      dataLimitBytes: gbToBytes(values.dataLimitGb),
      note: values.note?.trim() || null,
      ...(password ? { password } : {}),
    })
  }

  function onRenewSubmit(values: RenewVpnUserFormValues) {
    if (!user) return
    renewForm.clearErrors('root')
    renewMutation.mutate({
      username: user.marzbanUsername,
      durationDays: values.durationDays,
      additionalDataLimitBytes: gbToBytes(values.additionalDataLimitGb),
      reactivate: values.reactivate,
    })
  }

  return (
    <>
      <ResponsiveFormShell
        open={open}
        onOpenChange={onOpenChange}
        title={t('مدیریت کاربر')}
        description={t('ویرایش حجم یا تمدید اشتراک')}
        footer={
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              className="h-11 sm:h-8"
              onClick={() => onOpenChange(false)}
            >
              {t('انصراف')}
            </Button>
            {mode !== 'access' && (
              <Button
                type="submit"
                form={activeFormId}
                className="h-11 sm:h-8"
                disabled={
                  pending ||
                  !user ||
                  (mode === 'renew' && user.dataLimitBytes == null)
                }
              >
                {pending
                  ? mode === 'edit'
                    ? t('در حال ذخیره…')
                    : t('در حال تمدید…')
                  : mode === 'edit'
                    ? t('ذخیره تغییرات')
                    : t('تأیید تمدید')}
              </Button>
            )}
          </div>
        }
      >
        {user ? (
          <div className="space-y-4">
            <div className="rounded-xl border bg-muted/40 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-mono text-sm font-medium" dir="ltr">
                  {user.marzbanUsername}
                </p>
                <span
                  className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${statusColor(user.status)}`}
                >
                  {t(statusLabel(user.status))}
                </span>
              </div>
              <div className="mt-2 grid grid-cols-1 gap-1.5 text-xs text-muted-foreground sm:grid-cols-2">
                <p>
                  {t('مصرف:')} {formatBytes(user.usedTrafficBytes)} /{' '}
                  {formatBytes(
                    user.dataLimitBytes === 0 ? null : user.dataLimitBytes,
                  )}
                </p>
                <p>
                  {t('انقضا:')}{' '}
                  {user.expireAt ? formatDate(user.expireAt) : t('نامحدود')}
                </p>
              </div>
              {user.subscriptionUrl ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-3 h-10 w-full sm:h-8"
                  onClick={() => setShareOpen(true)}
                >
                  {t('QR / اشتراک‌گذاری')}
                </Button>
              ) : null}
            </div>

            <div
              role="tablist"
              aria-label={t('نوع عملیات')}
              className={`grid gap-1 rounded-xl border bg-muted/40 p-1 ${isAdmin ? 'grid-cols-3' : 'grid-cols-2'}`}
            >
              {(
                [
                  { id: 'renew', label: t('تمدید') },
                  { id: 'edit', label: t('ویرایش') },
                  { id: 'access', label: t('دسترسی اتصال') },
                ] as const
              )
                .filter((tab) => tab.id !== 'access' || isAdmin)
                .map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    id={`manage-tab-${tab.id}`}
                    aria-controls={`manage-panel-${tab.id}`}
                    aria-selected={mode === tab.id}
                    tabIndex={mode === tab.id ? 0 : -1}
                    onKeyDown={(event) => {
                      const tabs: ManageMode[] = isAdmin
                        ? ['renew', 'edit', 'access']
                        : ['renew', 'edit']
                      const index = tabs.indexOf(mode)
                      const rtl =
                        event.currentTarget
                          .closest('[dir]')
                          ?.getAttribute('dir') === 'rtl' ||
                        document.documentElement.dir === 'rtl'
                      let next: ManageMode | undefined
                      if (event.key === 'Home') next = tabs[0]
                      if (event.key === 'End') next = tabs[tabs.length - 1]
                      if (event.key === 'ArrowRight')
                        next =
                          tabs[
                            (index + (rtl ? tabs.length - 1 : 1)) % tabs.length
                          ]
                      if (event.key === 'ArrowLeft')
                        next =
                          tabs[
                            (index + (rtl ? 1 : tabs.length - 1)) % tabs.length
                          ]
                      if (next) {
                        event.preventDefault()
                        setMode(next)
                        document.getElementById(`manage-tab-${next}`)?.focus()
                      }
                    }}
                    className={cn(
                      'h-11 rounded-lg text-sm font-medium transition-colors sm:h-10',
                      mode === tab.id
                        ? 'bg-background text-foreground shadow-sm'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                    onClick={() => {
                      setMode(tab.id)
                      editForm.clearErrors('root')
                      renewForm.clearErrors('root')
                    }}
                  >
                    {t(tab.label)}
                  </button>
                ))}
            </div>

            <div
              role="tabpanel"
              id={`manage-panel-${mode}`}
              aria-labelledby={`manage-tab-${mode}`}
            >
              {mode === 'access' && isAdmin ? (
                <UserAccessEditor
                  key={user.marzbanUsername}
                  username={user.marzbanUsername}
                  resellerId={user.resellerId}
                />
              ) : mode === 'edit' ? (
                <form
                  id={EDIT_FORM_ID}
                  onSubmit={editForm.handleSubmit(onEditSubmit)}
                  noValidate
                >
                  <FieldGroup>
                    <DataLimitField
                      control={editForm.control}
                      name="dataLimitGb"
                      id={`${EDIT_FORM_ID}-data-limit`}
                    />
                    <Controller
                      control={editForm.control}
                      name="note"
                      render={({ field, fieldState }) => (
                        <Field data-invalid={fieldState.invalid}>
                          <FieldLabel htmlFor={`${EDIT_FORM_ID}-note`}>
                            {t('یادداشت')}
                          </FieldLabel>
                          <Textarea
                            {...field}
                            id={`${EDIT_FORM_ID}-note`}
                            rows={2}
                            value={field.value ?? ''}
                            aria-invalid={fieldState.invalid}
                          />
                          {fieldState.invalid ? (
                            <FieldError errors={[fieldState.error]} />
                          ) : null}
                        </Field>
                      )}
                    />
                    <Controller
                      control={editForm.control}
                      name="password"
                      render={({ field, fieldState }) => (
                        <Field data-invalid={fieldState.invalid}>
                          <FieldLabel htmlFor={`${EDIT_FORM_ID}-password`}>
                            {t('رمز عبور جدید')}
                          </FieldLabel>
                          <Input
                            {...field}
                            id={`${EDIT_FORM_ID}-password`}
                            type="text"
                            dir="ltr"
                            className="h-11 sm:h-8"
                            autoComplete="off"
                            placeholder={t('مثلاً 1234 — خالی = بدون تغییر')}
                            value={field.value ?? ''}
                            aria-invalid={fieldState.invalid}
                          />
                          <FieldDescription>
                            {t(
                              'بدون محدودیت طول یا پیچیدگی. فقط برای پروتکل‌های Trojan / Shadowsocks اعمال می‌شود.',
                            )}
                          </FieldDescription>
                          {fieldState.invalid ? (
                            <FieldError errors={[fieldState.error]} />
                          ) : null}
                        </Field>
                      )}
                    />
                    {editForm.formState.errors.root ? (
                      <FieldError>
                        {editForm.formState.errors.root.message}
                      </FieldError>
                    ) : null}
                  </FieldGroup>
                </form>
              ) : (
                <form
                  id={RENEW_FORM_ID}
                  onSubmit={renewForm.handleSubmit(onRenewSubmit)}
                  noValidate
                >
                  <FieldGroup>
                    <DurationDaysField
                      control={renewForm.control}
                      name="durationDays"
                      options={durationOptions}
                      label={t('مدت تمدید')}
                      description={
                        allowUnlimitedExpire
                          ? t(
                              'تمدید از امروز آغاز می‌شود؛ نامحدود انقضا را حذف می‌کند',
                            )
                          : t(
                              'تمدید از امروز آغاز می‌شود؛ زمان باقی‌مانده حذف خواهد شد',
                            )
                      }
                    />

                    <div className="rounded-xl border bg-muted/40 p-3 text-sm">
                      <p>
                        {t('انقضای فعلی:')}{' '}
                        {user?.expireAt
                          ? formatDate(user.expireAt)
                          : t('بدون انقضا')}
                      </p>
                      <p>
                        {t('انقضای جدید:')}{' '}
                        {renewPreview
                          ? formatDate(renewPreview.toISOString())
                          : t('بدون انقضا')}
                      </p>
                      {user?.dataLimitBytes != null &&
                      typeof renewGb === 'number' &&
                      Number.isFinite(renewGb) ? (
                        <p>
                          {t('سقف جدید:')}{' '}
                          {t('{0} گیگابایت', {
                            '0': renewGb.toLocaleString(numberLocale),
                          })}
                        </p>
                      ) : null}
                      <p className="text-muted-foreground">
                        {t(
                          'مصرف صفر می‌شود و حجم انتخابی جایگزین سقف فعلی می‌شود؛ حجم باقی‌مانده منتقل نمی‌شود.',
                        )}
                      </p>
                    </div>
                    {user?.dataLimitBytes == null ? (
                      <p
                        role="alert"
                        className="rounded-lg border border-destructive/40 p-3 text-sm text-destructive"
                      >
                        {t(
                          'برای حجم نامحدود امکان افزودن حجم از این مسیر وجود ندارد.',
                        )}
                      </p>
                    ) : null}

                    <DataLimitField
                      control={renewForm.control}
                      name="additionalDataLimitGb"
                      id={`${RENEW_FORM_ID}-data-limit`}
                      label="حجم جدید (گیگابایت)"
                      description="این مقدار سقف جدید می‌شود و فقط همین مقدار صورتحساب می‌شود. حداقل ۰٫۱ گیگابایت."
                    />

                    <Controller
                      control={renewForm.control}
                      name="reactivate"
                      render={({ field, fieldState }) => (
                        <Field
                          orientation="horizontal"
                          data-invalid={fieldState.invalid}
                          className="rounded-xl border p-3"
                        >
                          <FieldContent>
                            <FieldLabel htmlFor={`${RENEW_FORM_ID}-reactivate`}>
                              {t('فعال‌سازی مجدد')}
                            </FieldLabel>
                            <FieldDescription>
                              {t('در صورت غیرفعال/منقضی بودن')}
                            </FieldDescription>
                          </FieldContent>
                          <Switch
                            id={`${RENEW_FORM_ID}-reactivate`}
                            checked={field.value}
                            onCheckedChange={field.onChange}
                            aria-invalid={fieldState.invalid}
                          />
                        </Field>
                      )}
                    />

                    <div className="rounded-xl border bg-muted/40 px-3 py-2.5 text-sm">
                      <p className="font-medium">{t('خلاصه تمدید')}</p>
                      <p className="mt-1 text-muted-foreground">
                        {typeof renewGb === 'number' && !Number.isNaN(renewGb)
                          ? t('{0} گیگابایت', { '0': renewGb })
                          : '—'}{' '}
                        · {t(durationLabel(renewDuration))} {t('· انقضای جدید')}{' '}
                        {renewPreview
                          ? formatDate(renewPreview.toISOString())
                          : t('نامحدود')}
                      </p>
                      {renewPrice != null ? (
                        <p className="mt-1 text-muted-foreground">
                          {t('برآورد قیمت:')}{' '}
                          <span className="font-medium text-foreground">
                            {formatToman(renewPrice)}
                          </span>
                        </p>
                      ) : null}
                    </div>

                    {renewForm.formState.errors.root ? (
                      <FieldError>
                        {renewForm.formState.errors.root.message}
                      </FieldError>
                    ) : null}
                  </FieldGroup>
                </form>
              )}
            </div>
          </div>
        ) : null}
      </ResponsiveFormShell>

      {user?.subscriptionUrl != null ? (
        <SubscriptionShareDialog
          target={{
            username: user.marzbanUsername,
            subscriptionUrl: user.subscriptionUrl,
          }}
          open={shareOpen}
          onOpenChange={setShareOpen}
        />
      ) : null}
    </>
  )
}
