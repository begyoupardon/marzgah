import { useI18n } from '#/components/locale-provider'
import { cn } from 'cn'
import type { ReactNode } from 'react'

import {
  Card,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '#/components/ui/card'
import { Skeleton } from '#/components/ui/skeleton'

export type StatCardTone = 'danger' | 'good' | 'warning'

export function StatCard({
  title,
  value,
  hint,
  icon,
  tone,
  loading,
  footer,
  className,
  active,
  onClick,
}: {
  title: string
  value: string
  hint?: string
  icon: ReactNode
  tone?: StatCardTone
  loading?: boolean
  footer?: ReactNode
  className?: string
  active?: boolean
  onClick?: () => void
}) {
  const { t } = useI18n()

  const iconToneClass =
    tone === 'danger'
      ? 'bg-destructive/10 text-destructive'
      : tone === 'good'
        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
        : tone === 'warning'
          ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
          : 'bg-muted text-muted-foreground'

  const card = (
    <Card
      size="sm"
      className={cn(
        onClick &&
          'transition-colors hover:bg-muted/40 group-focus-visible/stat-btn:ring-2 group-focus-visible/stat-btn:ring-ring',
        active && 'ring-2 ring-primary/60',
        className,
      )}
    >
      <CardHeader className={cn(footer ? 'border-b' : undefined)}>
        <CardDescription className="flex items-center justify-between gap-2">
          <span>{t(title)}</span>
          <span
            aria-hidden="true"
            className={cn(
              'flex size-7 shrink-0 items-center justify-center rounded-lg',
              iconToneClass,
            )}
          >
            {icon}
          </span>
        </CardDescription>
        {loading ? (
          <Skeleton className="h-7 w-32" />
        ) : (
          <CardTitle
            className={cn(
              'text-xl tabular-nums',
              tone === 'danger' && 'text-destructive',
              tone === 'good' && 'text-emerald-600 dark:text-emerald-400',
              tone === 'warning' && 'text-amber-600 dark:text-amber-400',
            )}
          >
            {value}
          </CardTitle>
        )}
        {hint ? <CardDescription>{t(hint)}</CardDescription> : null}
      </CardHeader>
      {footer ? (
        <CardFooter className="text-xs text-muted-foreground">
          {footer}
        </CardFooter>
      ) : null}
    </Card>
  )

  if (!onClick) return card

  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className="group/stat-btn block w-full rounded-xl text-start outline-none"
    >
      {card}
    </button>
  )
}
