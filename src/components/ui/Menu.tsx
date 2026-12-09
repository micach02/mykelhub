import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, MoreHorizontal } from 'lucide-react'
import { cn } from '../../lib/utils'
import { Button } from './Button'

export interface MenuItem {
  label: string
  icon?: ReactNode
  onSelect: () => void
  disabled?: boolean
  /** Deleting, voiding: shown in red, and kept last. */
  danger?: boolean
}

/**
 * The actions that are not the main one, tucked behind a button. A page keeps
 * its main action in plain sight and puts exports and documents here; a row
 * keeps its everyday action and puts edit and delete here.
 *
 * The list is fixed to the viewport rather than to the row, so a table that
 * scrolls sideways never clips it.
 */
export function Menu({
  items,
  label = 'More actions',
  variant = 'icon',
  buttonText = 'More',
}: {
  items: Array<MenuItem | false | null | undefined>
  /** What a screen reader hears for the button. */
  label?: string
  /** A round icon button for rows; a labelled button for page headers. */
  variant?: 'icon' | 'button'
  buttonText?: string
}) {
  const [open, setOpen] = useState(false)
  const [place, setPlace] = useState<{ top?: number; bottom?: number; right: number } | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const list = items.filter(Boolean) as MenuItem[]

  // Under the button, or above it when there is no room below.
  useLayoutEffect(() => {
    if (!open || !trigger.current) return
    const rect = trigger.current.getBoundingClientRect()
    const right = Math.max(8, window.innerWidth - rect.right)
    const roomBelow = window.innerHeight - rect.bottom
    const needed = list.length * 42 + 16
    setPlace(
      roomBelow < needed && rect.top > roomBelow
        ? { bottom: window.innerHeight - rect.top + 6, right }
        : { top: rect.bottom + 6, right },
    )
  }, [open, list.length])

  useEffect(() => {
    if (!open) return
    const close = () => setOpen(false)
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Node
      if (panel.current?.contains(target) || trigger.current?.contains(target)) return
      close()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close()
        trigger.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', close, true)
    panel.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [open])

  if (list.length === 0) return null

  return (
    // Rows open on click; a click in here is for the menu, not the row.
    <span className="inline-flex" onClick={(e) => e.stopPropagation()}>
      {variant === 'icon' ? (
        <Button
          ref={trigger}
          variant="ghost"
          size="icon"
          aria-label={label}
          title={label}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          <MoreHorizontal size={17} />
        </Button>
      ) : (
        <Button
          ref={trigger}
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {buttonText}
          <ChevronDown size={15} aria-hidden className={cn('transition-transform', open && 'rotate-180')} />
        </Button>
      )}

      {open && place
        ? createPortal(
            <div
              ref={panel}
              role="menu"
              aria-label={label}
              style={{ top: place.top, bottom: place.bottom, right: place.right }}
              className="animate-fade-up fixed z-[55] min-w-52 overflow-hidden rounded-2xl border border-(--edge) bg-surface-pop p-1.5 shadow-(--shadow-pop)"
              onClick={(e) => e.stopPropagation()}
            >
              {list.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  role="menuitem"
                  disabled={item.disabled}
                  onClick={() => {
                    setOpen(false)
                    item.onSelect()
                  }}
                  className={cn(
                    'flex h-10 w-full items-center gap-2.5 rounded-xl px-3 text-left text-[13.5px] font-medium transition-colors',
                    'disabled:pointer-events-none disabled:opacity-45',
                    item.danger
                      ? 'text-critical hover:bg-[color-mix(in_srgb,var(--status-critical)_10%,transparent)]'
                      : 'text-ink hover:bg-surface-2',
                  )}
                >
                  <span className={cn('grid w-4 shrink-0 place-items-center', !item.danger && 'text-ink-2')}>
                    {item.icon}
                  </span>
                  {item.label}
                </button>
              ))}
            </div>,
            document.body,
          )
        : null}
    </span>
  )
}
