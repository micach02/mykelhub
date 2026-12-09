import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react'
import { cn } from '../../lib/utils'

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'subtle'
type Size = 'sm' | 'md' | 'lg' | 'icon'

// The primary action is painted like the signboard, sunny yellow with dark
// ink, so it is never hard to find and never mistaken for the red of danger.
// Every button has a little lip at the bottom and sinks a pixel when pressed.
const VARIANTS: Record<Variant, string> = {
  primary:
    '[background:var(--primary-fill)] font-semibold text-(--primary-ink) shadow-(--shadow-primary) hover:brightness-105 active:translate-y-px active:brightness-95',
  secondary:
    'bg-surface text-ink shadow-(--shadow-control) hover:bg-surface-2 hover:text-brand active:translate-y-px active:shadow-(--shadow-inset-sm)',
  ghost: 'text-ink-2 hover:bg-surface-2 hover:text-ink active:shadow-(--shadow-inset-sm)',
  danger:
    'bg-critical font-semibold text-white shadow-[inset_0_-2px_0_rgb(0_0_0/0.18),0_6px_14px_-8px_var(--status-critical)] hover:brightness-110 active:translate-y-px',
  subtle: 'bg-surface-2 text-ink shadow-(--shadow-inset-sm) hover:text-brand',
}

const SIZES: Record<Size, string> = {
  sm: 'h-8 gap-1.5 rounded-xl px-3.5 text-[13px]',
  md: 'h-10 gap-2 rounded-xl px-4.5 text-sm',
  lg: 'h-12 gap-2 rounded-2xl px-6 text-[15px]',
  icon: 'h-9 w-9 justify-center rounded-full',
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  size?: Size
  children?: ReactNode
  /** React 19 passes refs as an ordinary prop; menus anchor to the button. */
  ref?: Ref<HTMLButtonElement>
}

export function Button({
  variant = 'secondary',
  size = 'md',
  className,
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      className={cn(
        'inline-flex items-center font-medium whitespace-nowrap transition-[background,color,filter,box-shadow,transform] duration-150',
        'disabled:pointer-events-none disabled:opacity-45',
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  )
}
