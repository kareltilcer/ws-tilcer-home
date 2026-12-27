import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError } from '@/api/client'
import { qk } from '@/api/keys'
import * as api from '@/modules/events/api/endpoints'
import type { EventInput } from '@/modules/events/api/endpoints'
import type { ReminderLead } from '@/api/types'
import { ResponsiveModal } from '@/components/ui/modal'
import { Button, Input, Spinner, Textarea } from '@/components/ui/ui'
import { cn } from '@/lib/utils'
import { LinksEditor, type EditableLink } from './LinksEditor'
import { EMPTY_LINK_DRAFT, settleLinkDraft } from './linkDraft'
import { asLead, DEFAULT_LEAD, LEAD_OPTIONS } from './reminderLead'

type Recurrence = 'none' | 'weekly' | 'monthly' | 'yearly'

const RECURRENCE_OPTIONS: { value: Recurrence; label: string }[] = [
  { value: 'none', label: 'nikdy' },
  { value: 'weekly', label: 'týdně' },
  { value: 'monthly', label: 'měsíčně' },
  { value: 'yearly', label: 'ročně' },
]

const SERIES_WARNING =
  'Změny se uloží pro celou sérii — všechny výskyty. Jednotlivý výskyt nelze upravit ani přeskočit.'

function rruleToRecurrence(rrule: string | null): Recurrence {
  if (!rrule) return 'none'
  if (rrule.includes('WEEKLY')) return 'weekly'
  if (rrule.includes('MONTHLY')) return 'monthly'
  if (rrule.includes('YEARLY')) return 'yearly'
  return 'none'
}

function rruleUntil(rrule: string | null): string {
  const m = rrule?.match(/UNTIL=(\d{4})(\d{2})(\d{2})/)
  return m ? `${m[1]}-${m[2]}-${m[3]}` : ''
}

function buildRRule(rec: Recurrence, until: string): string {
  if (rec === 'none') return ''
  const freq = rec === 'weekly' ? 'WEEKLY' : rec === 'monthly' ? 'MONTHLY' : 'YEARLY'
  let s = `FREQ=${freq};INTERVAL=1`
  if (until) s += `;UNTIL=${until.replaceAll('-', '')}`
  return s
}

function newLink(url: string, title: string): EditableLink {
  return { id: `new-${crypto.randomUUID()}`, url, title: title || null }
}

// EventForm creates or edits an event (whole series). All-day date (no time
// field), recurrence with an optional end date, and a reminder lead. Both of the
// conditional blocks go through `Reserved` below: ALWAYS LAID OUT and merely
// hidden, so neither reveal jumps the layout and neither has a reserved height
// that could be guessed wrong. Editing a recurring event requires confirming the
// series-edit warning before saving.
export function EventForm({
  eventId,
  open,
  onOpenChange,
}: {
  eventId?: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const qc = useQueryClient()
  const editing = !!eventId
  const existing = useQuery({ queryKey: qk.event(eventId ?? ''), queryFn: () => api.getEvent(eventId!), enabled: open && editing })

  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [startsOn, setStartsOn] = useState('')
  const [recurrence, setRecurrence] = useState<Recurrence>('none')
  const [until, setUntil] = useState('')
  const [reminderEnabled, setReminderEnabled] = useState(false)
  const [reminderLead, setReminderLead] = useState<ReminderLead>(DEFAULT_LEAD)
  const [links, setLinks] = useState<EditableLink[]>([])
  const [linkDraft, setLinkDraft] = useState(EMPTY_LINK_DRAFT)
  const [error, setError] = useState('')
  const [confirming, setConfirming] = useState(false)
  // The event a „Vytvořit“ has already made, when one of its links then failed: the
  // form stays open, and pressing it again must finish that event, not make another.
  const [createdId, setCreatedId] = useState<string | null>(null)
  // What the last try sent, while the form is still open over it (see save).
  const lastSent = useRef<EventInput | null>(null)

  // ⚠ NOT IN THE PREFILL BELOW, which runs again on every refetch — and saving causes
  // one: the PATCH is echoed over the websocket while the links are still being sent.
  // Cleared there, a link that then failed was gone from the form, message and all.
  useEffect(() => {
    if (!open) return
    setLinkDraft(EMPTY_LINK_DRAFT)
    setError('')
    setCreatedId(null)
    lastSent.current = null
  }, [open, eventId])

  // Prefill from the existing event (or reset for create) when opened.
  useEffect(() => {
    if (!open) return
    const e = editing ? existing.data : undefined
    setTitle(e?.title ?? '')
    setDescription(e?.description ?? '')
    setStartsOn(e?.starts_on ?? '')
    setRecurrence(rruleToRecurrence(e?.rrule ?? null))
    setUntil(rruleUntil(e?.rrule ?? null))
    setReminderEnabled(e?.reminder_enabled ?? false)
    setReminderLead(asLead(e?.reminder_lead))
    setLinks(e?.links.map((l) => ({ id: l.id, url: l.url, title: l.title })) ?? [])
    setConfirming(false)
  }, [open, editing, existing.data])

  const wasRecurring = useMemo(() => !!existing.data?.rrule, [existing.data])

  // ⚠ NO FIELDS AND NO „Uložit“ UNTIL THE EVENT IS HERE. Empty fields would be shown
  // for an event that has values, and an unticked reminder is sent as "off".
  const missing = editing && !existing.data

  const save = useMutation({
    mutationFn: async () => {
      // The typed link is sent from the inputs and stays in them: moved into the list
      // first, it would be lost to a refetch before it is saved. attemptSave has
      // already refused one that is not an address.
      const typed = settleLinkDraft(linkDraft)
      const toSave = typed.ok && typed.link ? [...links, newLink(typed.link.url, typed.link.title)] : links
      const rrule = buildRRule(recurrence, until)
      const loaded = existing.data
      const body: EventInput = {
        title: title.trim(),
        // ⚠ undefined MEANS "UNCHANGED" AND '' MEANS "CLEAR IT", and both are needed.
        // JSON drops an undefined key, so an emptied description or a recurrence set to
        // „nikdy“ has to go as '' (null the PATCH reads as "unchanged" too). One nobody
        // touched has to be left out: this form can be filled from a cached event, and
        // its blank would clear what somebody else has written since. With no event
        // loaded there is nothing to compare with, and what is on screen is sent.
        // A field an earlier try sent is sent again: that try may have stored it, and
        // with no refetch since, `loaded` is older than that — put back to what it was,
        // the field would look untouched and the event would keep the other value.
        description:
          loaded && lastSent.current?.description === undefined && description === (loaded.description ?? '')
            ? undefined
            : description.trim(),
        starts_on: startsOn,
        rrule: loaded && lastSent.current?.rrule === undefined && rrule === (loaded.rrule ?? '') ? undefined : rrule,
        reminder_enabled: reminderEnabled,
        reminder_lead: reminderEnabled ? reminderLead : undefined,
      }
      lastSent.current = body
      const id = eventId ?? createdId
      const saved = id ? await api.updateEvent(id, body) : await api.createEvent(body)
      if (!id) setCreatedId(saved.id)
      await reconcileLinks(saved.id, loaded?.links ?? [], toSave, (added, stored) => {
        // A link that is stored stops being a new one, or a save that fails further on
        // would add it again on the next try.
        setLinks((ls) => ls.map((l) => (l.id === added.id ? { ...l, id: stored.id } : l)))
      })
      return saved
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['events'] })
      if (eventId) void qc.invalidateQueries({ queryKey: qk.event(eventId) })
      void qc.invalidateQueries({ queryKey: qk.dashboard })
      onOpenChange(false)
    },
    onError: (e: unknown) => setError(e instanceof Error ? e.message : 'Uložení se nezdařilo'),
  })

  function attemptSave() {
    setError('')
    if (!title.trim()) return setError('Zadejte název.')
    if (!startsOn) return setError('Zadejte datum.')
    // No "pick a lead" check: there is no state that needs one. reminderLead is a
    // non-nullable union, and asLead lands it on a real member for every stored
    // value there is — null for an event with no reminder, and any code this build
    // does not know. The check that used to stand here could not fire, and its
    // message could not be read.
    // A link still sitting in the inputs is part of what is being saved, so one that
    // is not an address holds the save and says so.
    const typed = settleLinkDraft(linkDraft)
    if (!typed.ok) return setLinkDraft(typed.draft)
    // Editing a recurring event affects the whole series — confirm first.
    if (editing && wasRecurring && !confirming) {
      setConfirming(true)
      return
    }
    save.mutate()
  }

  return (
    <ResponsiveModal
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? 'Upravit událost' : 'Nová událost'}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Zrušit
          </Button>
          <Button variant="primary" loading={save.isPending} disabled={missing} onClick={attemptSave}>
            {editing ? 'Uložit' : 'Vytvořit'}
          </Button>
        </>
      }
    >
      {missing ? (
        existing.isError ? (
          <div className="py-10 text-center">
            <p className="mb-3 text-sm text-danger">Událost se nepodařilo načíst.</p>
            <Button variant="secondary" size="sm" onClick={() => void existing.refetch()}>
              Zkusit znovu
            </Button>
          </div>
        ) : (
          <div className="grid place-items-center py-10">
            <Spinner />
          </div>
        )
      ) : (
        <div className="space-y-5">
          <Field label="Název">
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Např. Zaplatit plyn" autoFocus />
          </Field>

          <Field label="Popis">
            <Textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Markdown…" className="min-h-[90px]" />
          </Field>

          <Field label="Datum (celodenní)">
            <Input type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} className="max-w-[220px]" />
          </Field>

          <Field label="Opakování">
            <div className="flex flex-wrap gap-1.5">
              {RECURRENCE_OPTIONS.map((o) => (
                <Chip key={o.value} active={recurrence === o.value} onClick={() => setRecurrence(o.value)}>
                  {o.label}
                </Chip>
              ))}
            </div>
            {/* An end date only means anything for a repeating event; its space is
                held either way, so choosing a recurrence reveals it in place. */}
            <Reserved shown={recurrence !== 'none'} className="mt-2">
              <Field label="Konec opakování (nepovinné)">
                <Input type="date" value={until} onChange={(e) => setUntil(e.target.value)} className="max-w-[220px]" />
              </Field>
            </Reserved>
          </Field>

          <Field label="Připomínka">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={reminderEnabled} onChange={(e) => setReminderEnabled(e.target.checked)} className="h-4 w-4" />
              Připomenout
            </label>
            {/* A lead only means anything once the box is ticked; its space is held
                either way, so ticking it reveals the chips in place. */}
            <Reserved shown={reminderEnabled} className="mt-2 flex flex-wrap gap-1.5">
              {LEAD_OPTIONS.map((o) => (
                <Chip key={o.value} active={reminderLead === o.value} onClick={() => setReminderLead(o.value)}>
                  {o.label}
                </Chip>
              ))}
            </Reserved>
          </Field>

          <Field label="Odkazy">
            <LinksEditor
              links={links}
              draft={linkDraft}
              onDraftChange={setLinkDraft}
              onAdd={(url, t) => setLinks((ls) => [...ls, newLink(url, t)])}
              onRemove={(id) => setLinks((ls) => ls.filter((l) => l.id !== id))}
            />
          </Field>

          {editing && wasRecurring && (
            <p className="rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-[13px] text-fg">{SERIES_WARNING}</p>
          )}
          {error && <p className="text-[13px] text-danger">{error}</p>}
        </div>
      )}

      {/* Pre-save confirmation for a recurring series edit. */}
      <ResponsiveModal open={confirming} onOpenChange={setConfirming} title="Upravit celou sérii?"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirming(false)}>Zpět</Button>
            <Button variant="primary" onClick={() => { setConfirming(false); save.mutate() }}>Uložit sérii</Button>
          </>
        }
      >
        <p className="text-sm text-fg">{SERIES_WARNING}</p>
      </ResponsiveModal>
    </ResponsiveModal>
  )
}

// Reserved lays a block out whether or not it applies and merely HIDES it when it
// does not, so the space it holds is its own. That is what a min-height reserve
// could not be: a min-height is a guess at the height of what it hides, and both of
// this form's guesses were wrong — 44px under the reminder checkbox held one row of
// chips where the phone drew two, and revealing them pushed everything below down,
// which is the jump a reserve exists to prevent. A block that reserves its own
// height cannot be wrong about it, and stays right when a label grows or a lead is
// added to the table.
//
// ⚠ THE HIDING IS TWO HALVES AND THEY MUST NOT BE SEPARATED, which is why this is
// one component and not the same two attributes typed at each call site.
// `invisible` (visibility:hidden) is the half that reserves the space and takes the
// controls out of the tab order — inherited, so it reaches every descendant, which
// opacity would not and unmounting used to do for free. `aria-hidden` is the half
// that keeps them out of the accessibility tree, and it is also the ONLY half a
// jsdom test can see: vitest runs with css:false, so the class is a bare name there
// with no computed style behind it. Half of the pair is a focusable control a
// screen reader still announces, or a reserve no test can assert on.
function Reserved({ shown, className, children }: { shown: boolean; className?: string; children: React.ReactNode }) {
  return (
    <div className={cn(className, !shown && 'invisible')} aria-hidden={!shown || undefined}>
      {children}
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-subtle">{label}</div>
      {children}
    </div>
  )
}

// Chip is one option in a single-select row. aria-pressed is what carries the
// selection: the active state is otherwise a colour, which a screen reader has no
// way to read, and the lead a member has chosen would be knowable only by saving
// and reopening the event.
function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={
        'rounded-md border px-3 py-1.5 text-sm font-semibold ' +
        (active ? 'border-accent bg-accent-soft text-fg' : 'border-border bg-s2 text-muted hover:text-fg')
      }
    >
      {children}
    </button>
  )
}

// reconcileLinks adds newly-added links and deletes removed ones. It stops at the first
// request that fails, so onStored reports each added link as soon as it is saved.
async function reconcileLinks(
  eventId: string,
  before: { id: string; url: string; title: string | null }[],
  after: EditableLink[],
  onStored: (added: EditableLink, stored: { id: string }) => void,
) {
  const afterIds = new Set(after.filter((l) => !l.id.startsWith('new-')).map((l) => l.id))
  for (const b of before) {
    if (afterIds.has(b.id)) continue
    try {
      await api.deleteEventLink(b.id)
    } catch (e) {
      // Already gone is what was asked for. A save that failed further on starts over
      // from here, and would otherwise stop at this link every time.
      if (!(e instanceof ApiError && e.status === 404)) throw e
    }
  }
  for (const a of after) {
    if (a.id.startsWith('new-')) onStored(a, await api.addEventLink(eventId, { url: a.url, title: a.title ?? undefined }))
  }
}
