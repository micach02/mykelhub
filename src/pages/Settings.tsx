import { useRef, useState } from 'react'
import { Check, Database, Download, RefreshCw, Trash2, Upload } from 'lucide-react'
import { PageHeader } from '../components/ui/PageHeader'
import { localName } from '../components/layout/nav'
import { Card, CardBody, CardHeader } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { Field, NumberInput, Select, TextInput } from '../components/ui/Field'
import { ConfirmDialog } from '../components/ui/Modal'
import { toast } from '../components/ui/Toast'
import { useStore } from '../store/useStore'
import { normalisePaymentMethod } from '../lib/labels'
import { DataFileCard } from '../components/settings/DataFileCard'
import { CloudCard } from '../components/settings/CloudCard'
import { BrandMark } from '../components/layout/BrandMark'
import { cn } from '../lib/utils'
import type { ThemePreference } from '../types'

const CURRENCIES = ['PHP', 'USD', 'SGD', 'AED', 'HKD']

/** The page's sections, for the index beside them. */
const SECTIONS = [
  ['store', 'Your store'],
  ['defaults', 'Defaults'],
  ['appearance', 'Appearance'],
  ['sync', 'Sync and data file'],
  ['backup', 'Backup'],
  ['start-over', 'Start over'],
] as const

/**
 * Each theme drawn as a tiny store front in its own colours. Fixed values,
 * not the live ones, since a preview shows the theme that is not on.
 */
const LOOKS = {
  light: { plane: '#f5eddc', card: '#fffbf3', line: '#e6d6b8', ink: '#2b1c10', sign: '#f8c537', awning: '#c8461f', cream: '#fff4de' },
  dark: { plane: '#18120d', card: '#231b14', line: '#3a2e22', ink: '#f6ecdc', sign: '#f0bd36', awning: '#b9432a', cream: '#e8d9bf' },
}

function MiniStore({ look }: { look: (typeof LOOKS)['light'] }) {
  return (
    <span className="flex h-full w-full flex-col p-2.5" style={{ background: look.plane }} aria-hidden>
      <span
        className="block h-2.5 w-full rounded-t-md"
        style={{
          background: `repeating-linear-gradient(90deg, ${look.awning} 0 8px, ${look.cream} 0 16px)`,
        }}
      />
      <span
        className="flex flex-1 flex-col justify-between rounded-b-md border px-2 py-1.5"
        style={{ background: look.card, borderColor: look.line }}
      >
        <span className="block h-1.5 w-3/4 rounded-full" style={{ background: look.ink, opacity: 0.8 }} />
        <span className="block h-1.5 w-1/2 rounded-full" style={{ background: look.ink, opacity: 0.35 }} />
        <span className="block h-3 w-10 rounded-full" style={{ background: look.sign }} />
      </span>
    </span>
  )
}

/** Brings a section into view below the sticky top bar. */
function scrollToSection(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

const LOCALES = [
  ['en-PH', 'English (Philippines)'],
  ['fil-PH', 'Filipino (Philippines)'],
  ['en-US', 'English (United States)'],
]

export function Settings() {
  const settings = useStore((s) => s.settings)
  const updateSettings = useStore((s) => s.updateSettings)
  const loadDemoData = useStore((s) => s.loadDemoData)
  const clearAllData = useStore((s) => s.clearAllData)
  const importData = useStore((s) => s.importData)

  // Selected one at a time: a selector returning a fresh object would change
  // identity on every render.
  const counts = {
    products: useStore((s) => s.products.length),
    customers: useStore((s) => s.customers.length),
    sales: useStore((s) => s.sales.length),
    payments: useStore((s) => s.payments.length),
    parkers: useStore((s) => s.customers.filter((c) => c.parkingRate).length),
    movements: useStore((s) => s.movements.length),
    vault: useStore((s) => s.vault.length),
  }

  const fileInput = useRef<HTMLInputElement>(null)
  const [confirmDemo, setConfirmDemo] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)

  function exportBackup() {
    const state = useStore.getState()
    const payload = {
      exportedAt: new Date().toISOString(),
      version: 7,
      products: state.products,
      customers: state.customers,
      sales: state.sales,
      payments: state.payments,
      movements: state.movements,
      vault: state.vault,
      settings: state.settings,
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `mykelhub-backup-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
    toast.success('Backup downloaded.')
  }

  async function importBackup(file: File) {
    try {
      const parsed = JSON.parse(await file.text())
      if (!Array.isArray(parsed.products) || !Array.isArray(parsed.customers)) {
        throw new Error('missing products or customers')
      }
      importData({
        products: parsed.products,
        customers: parsed.customers,
        // A backup may predate a rename, and restoring bypasses the store
        // migration, so stored values are brought up to date here.
        sales: (parsed.sales ?? []).map((s: { settlement: string }) =>
          s.settlement === 'gcash' ? { ...s, settlement: 'maya' } : s,
        ),
        payments: (parsed.payments ?? []).map((p: { method: string }) => ({
          ...p,
          method: normalisePaymentMethod(p.method),
        })),
        movements: parsed.movements ?? [],
        vault: parsed.vault ?? [],
      })
      if (parsed.settings) updateSettings(parsed.settings)
      toast.success(
        `Restored ${parsed.products.length} products and ${parsed.customers.length} customers.`,
      )
    } catch {
      toast.error('That file is not a valid MykelHub backup.')
    }
  }

  const themes: Array<{ value: ThemePreference; label: string; note: string }> = [
    { value: 'light', label: 'Light', note: 'Daytime at the counter' },
    { value: 'dark', label: 'Dark', note: 'The store at night' },
    { value: 'system', label: 'System', note: 'Follow this device' },
  ]

  return (
    <>
      <PageHeader
        eyebrow={localName('/settings')}
        title="Settings"
        subtitle="Your store, the defaults, and the data. Every change saves as you make it."
      />

      {/* The sections, as chips on a phone and an index beside them on a desktop. */}
      <nav aria-label="Settings sections" className="no-scrollbar -mx-4 mb-4 flex gap-2 overflow-x-auto px-4 lg:hidden">
        {SECTIONS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => scrollToSection(id)}
            className="h-8 shrink-0 rounded-full bg-surface px-3.5 text-[12.5px] font-medium whitespace-nowrap text-ink-2 shadow-(--shadow-control) hover:text-ink"
          >
            {label}
          </button>
        ))}
      </nav>

      <div className="lg:grid lg:grid-cols-[12rem_minmax(0,1fr)] lg:gap-8">
        <nav aria-label="Settings sections" className="max-lg:hidden">
          <ul className="sticky top-24 flex flex-col gap-0.5">
            {SECTIONS.map(([id, label]) => (
              <li key={id}>
                <button
                  type="button"
                  onClick={() => scrollToSection(id)}
                  className={cn(
                    'w-full rounded-xl px-3 py-2 text-left text-[13px] font-medium transition-colors',
                    id === 'start-over'
                      ? 'text-critical hover:bg-[color-mix(in_srgb,var(--status-critical)_8%,transparent)]'
                      : 'text-ink-2 hover:bg-surface-2 hover:text-ink',
                  )}
                >
                  {label}
                </button>
              </li>
            ))}
          </ul>
        </nav>

        <div className="flex min-w-0 flex-col gap-4">
          <section id="store" className="scroll-mt-20">
            <Card>
              <CardHeader title="Your store" subtitle="The name goes on the signboard, the documents, and every receipt." />
              <CardBody className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_17rem]">
                <div className="flex flex-col gap-4">
                  <Field label="Store name">
                    {(id) => (
                      <TextInput
                        id={id}
                        value={settings.storeName}
                        onChange={(e) => updateSettings({ storeName: e.target.value })}
                      />
                    )}
                  </Field>
                  <Field label="Owner" hint="Signs the statements and receipts.">
                    {(id) => (
                      <TextInput
                        id={id}
                        value={settings.ownerName}
                        onChange={(e) => updateSettings({ ownerName: e.target.value })}
                      />
                    )}
                  </Field>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Field label="Currency">
                      {(id) => (
                        <Select
                          id={id}
                          value={settings.currency}
                          onChange={(e) => updateSettings({ currency: e.target.value })}
                        >
                          {CURRENCIES.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </Select>
                      )}
                    </Field>
                    <Field label="Number and date format">
                      {(id) => (
                        <Select
                          id={id}
                          value={settings.locale}
                          onChange={(e) => updateSettings({ locale: e.target.value })}
                        >
                          {LOCALES.map(([value, label]) => (
                            <option key={value} value={value}>
                              {label}
                            </option>
                          ))}
                        </Select>
                      )}
                    </Field>
                  </div>
                </div>

                {/* The sign as it will hang, changing as the name is typed. */}
                <figure className="self-start overflow-hidden rounded-2xl border border-(--edge) bg-surface-2">
                  <div className="awning" aria-hidden />
                  <div className="px-4 pt-2 pb-4">
                    <div className="signboard flex items-center gap-2.5 rounded-xl px-3 py-2.5">
                      <BrandMark size="sm" />
                      <span className="sign-lettering line-clamp-2 text-[17px] wrap-anywhere">
                        {settings.storeName.trim() || 'Your store'}
                      </span>
                    </div>
                    <figcaption className="mt-3 text-center text-[11.5px] text-muted">
                      How your signboard looks
                    </figcaption>
                  </div>
                </figure>
              </CardBody>
            </Card>
          </section>

          <section id="defaults" className="scroll-mt-20">
            <Card>
              <CardHeader title="Defaults" subtitle="Filled in for you on new products, credit, and parking." />
              <CardBody className="grid grid-cols-1 gap-x-5 gap-y-4 sm:grid-cols-2">
                <Field
                  label="Reorder level"
                  hint="A new product counts as running low at or below this."
                >
                  {(id) => (
                    <NumberInput
                      id={id}
                      min={0}
                      step="1"
                      value={settings.defaultReorderLevel}
                      onChange={(e) =>
                        updateSettings({ defaultReorderLevel: Number(e.target.value) || 0 })
                      }
                    />
                  )}
                </Field>
                <Field
                  label="Overdue after (days)"
                  hint="Balances older than this are flagged red on the credit page."
                >
                  {(id) => (
                    <NumberInput
                      id={id}
                      min={1}
                      step="1"
                      value={settings.overdueAfterDays}
                      onChange={(e) =>
                        updateSettings({ overdueAfterDays: Math.max(1, Number(e.target.value) || 30) })
                      }
                    />
                  )}
                </Field>
                <Field
                  label="Collection day"
                  hint="Day of the month money is due. Each month's parking fee falls due on it, and statements and receipts show it."
                >
                  {(id) => (
                    <NumberInput
                      id={id}
                      min={1}
                      max={28}
                      step="1"
                      value={settings.collectionDay}
                      onChange={(e) =>
                        updateSettings({
                          collectionDay: Math.min(28, Math.max(1, Number(e.target.value) || 15)),
                        })
                      }
                    />
                  )}
                </Field>
                <Field label="Parking rate" hint="The monthly fee filled in when you add a parker.">
                  {(id) => (
                    <NumberInput
                      id={id}
                      min={0}
                      step="50"
                      value={settings.defaultParkingRate}
                      onChange={(e) =>
                        updateSettings({ defaultParkingRate: Math.max(0, Number(e.target.value) || 0) })
                      }
                    />
                  )}
                </Field>
              </CardBody>
            </Card>
          </section>

          <section id="appearance" className="scroll-mt-20">
            <Card>
              <CardHeader title="Appearance" subtitle="The store by day or by night." />
              <CardBody>
                <div role="radiogroup" aria-label="Theme" className="grid grid-cols-3 gap-3">
                  {themes.map((theme) => {
                    const chosen = settings.theme === theme.value
                    return (
                      <button
                        key={theme.value}
                        type="button"
                        role="radio"
                        aria-checked={chosen}
                        onClick={() => updateSettings({ theme: theme.value })}
                        className={cn(
                          'group relative flex flex-col overflow-hidden rounded-2xl bg-surface text-left transition-shadow',
                          chosen
                            ? 'shadow-[0_0_0_2px_var(--primary-edge)]'
                            : 'shadow-(--shadow-control) hover:shadow-[0_0_0_1.5px_var(--border-strong)]',
                        )}
                      >
                        <span className="flex h-20 w-full sm:h-24">
                          {theme.value === 'system' ? (
                            <>
                              <span className="w-1/2 overflow-hidden">
                                <MiniStore look={LOOKS.light} />
                              </span>
                              <span className="w-1/2 overflow-hidden">
                                <MiniStore look={LOOKS.dark} />
                              </span>
                            </>
                          ) : (
                            <MiniStore look={LOOKS[theme.value]} />
                          )}
                        </span>
                        <span className="flex items-center justify-between gap-2 px-3 py-2.5">
                          <span className="min-w-0">
                            <span className="block text-[13px] font-semibold text-ink">{theme.label}</span>
                            <span className="block truncate text-[11px] text-muted max-sm:hidden">
                              {theme.note}
                            </span>
                          </span>
                          {chosen ? (
                            <span className="grid size-5 shrink-0 place-items-center rounded-full bg-sign text-[#2b1c10]">
                              <Check size={12} strokeWidth={3} aria-hidden />
                            </span>
                          ) : null}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </CardBody>
            </Card>
          </section>

          <section id="sync" className="flex scroll-mt-20 flex-col gap-4">
            <CloudCard />
            <DataFileCard />
          </section>

          <section id="backup" className="scroll-mt-20">
            <Card>
              <CardHeader
                title="Backup"
                subtitle="A copy of everything in one file. Keep one somewhere safe now and then."
              />
              <CardBody>
                <dl className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
                  {[
                    ['Products', counts.products],
                    ['Customers', counts.customers],
                    ['On parking', counts.parkers],
                    ['Sales', counts.sales],
                    ['Payments', counts.payments],
                    ['Stock movements', counts.movements],
                    ['Vault entries', counts.vault],
                  ].map(([label, count]) => (
                    <div key={label} className="rounded-2xl bg-surface-2 px-3.5 py-3 shadow-(--shadow-inset-sm)">
                      <dt className="truncate text-[12px] text-ink-2">{label}</dt>
                      <dd className="font-display tnum mt-0.5 text-[19px] font-bold text-ink">{count}</dd>
                    </div>
                  ))}
                </dl>

                <div className="flex flex-wrap gap-2">
                  <Button variant="primary" onClick={exportBackup}>
                    <Download size={15} aria-hidden />
                    Download a backup
                  </Button>
                  <Button onClick={() => fileInput.current?.click()}>
                    <Upload size={15} aria-hidden />
                    Restore from a backup
                  </Button>
                  <input
                    ref={fileInput}
                    type="file"
                    accept="application/json"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      if (file) void importBackup(file)
                      e.target.value = ''
                    }}
                  />
                </div>

                <p className="mt-4 flex items-start gap-2 text-[12.5px] leading-relaxed text-muted">
                  <Database size={14} className="mt-0.5 shrink-0" aria-hidden />
                  Without cloud sync or a data file, the store lives only in this browser, and
                  clearing the browser's site data for this address deletes it.
                </p>
              </CardBody>
            </Card>
          </section>

          {/* Kept apart and edged in red: these replace or erase the store. */}
          <section
            id="start-over"
            className="scroll-mt-20 rounded-3xl border border-[color-mix(in_srgb,var(--status-critical)_35%,transparent)] bg-surface shadow-(--shadow-card)"
          >
            <header className="border-b border-line px-5 py-4">
              <h2 className="text-[16px] leading-tight font-bold text-critical">Start over</h2>
              <p className="mt-1 text-[13px] text-muted">Both replace what is here now. Download a backup first.</p>
            </header>
            <ul className="divide-y divide-line">
              <li className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-[13.5px] font-semibold text-ink">Load the demo store</p>
                  <p className="mt-0.5 text-[12.5px] text-ink-2">
                    A sample sari-sari store to try things on. It replaces your data.
                  </p>
                </div>
                <Button onClick={() => setConfirmDemo(true)} className="shrink-0">
                  <RefreshCw size={15} aria-hidden />
                  Load demo data
                </Button>
              </li>
              <li className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-[13.5px] font-semibold text-ink">Clear everything</p>
                  <p className="mt-0.5 text-[12.5px] text-ink-2">
                    Every product, customer, balance, payment, and sale. It cannot be undone.
                  </p>
                </div>
                <Button variant="danger" onClick={() => setConfirmClear(true)} className="shrink-0">
                  <Trash2 size={15} aria-hidden />
                  Clear all data
                </Button>
              </li>
            </ul>
          </section>
        </div>
      </div>

      <ConfirmDialog
        open={confirmDemo}
        onClose={() => setConfirmDemo(false)}
        onConfirm={() => {
          loadDemoData()
          toast.success('Demo sari-sari store loaded.')
        }}
        title="Load demo data?"
        message="A sample store: 33 products, 8 customers, and two months of sales and credit. It replaces whatever is in the workspace now."
        confirmLabel="Load demo data"
        destructive
      />

      <ConfirmDialog
        open={confirmClear}
        onClose={() => setConfirmClear(false)}
        onConfirm={() => {
          clearAllData()
          toast.info('Everything cleared. Start by adding products.')
        }}
        title="Clear all data?"
        message="Every product, customer, credit balance, payment, and sale will be deleted. This cannot be undone, so export a backup first if you might want it back."
        confirmLabel="Delete everything"
        destructive
      />
    </>
  )
}
