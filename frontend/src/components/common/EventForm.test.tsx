import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiError } from '@/api/client'
import { qk } from '@/api/keys'
import { EventForm } from './EventForm'
import { LEAD_LABELS } from './reminderLead'

// ⚠ THE LEAD SELECTOR IS LAID OUT WHETHER OR NOT THE BOX IS TICKED. It used to be
// unmounted behind a min-height reserve that held one row of chips while the phone
// drew two, so ticking the box shoved the rest of the form down. The assertion
// below is on the DOM rather than on pixels, because that is the part jsdom can
// actually see: the chips exist unticked, and they are hidden rather than unmounted.
//
// ⚠ AND JSDOM SEES ONLY HALF OF THE HIDING. vitest.config.ts sets `css: false`, so
// Tailwind's `invisible` is a bare class name here with no computed style behind
// it — naming the class is the most this environment can say about it. The
// queryByRole assertion below therefore rests on the `aria-hidden` beside that
// class, not on visibility: in a browser both apply, in jsdom only one of them
// exists, and that is why the component carries both.

// getEvent only runs in edit mode, and the two link calls only when a test leaves
// reconcileLinks something to do.
const { createEvent, updateEvent, getEvent, addEventLink, deleteEventLink } = vi.hoisted(() => ({
  createEvent: vi.fn(),
  updateEvent: vi.fn(),
  getEvent: vi.fn(),
  addEventLink: vi.fn(),
  deleteEventLink: vi.fn(),
}))
vi.mock('@/modules/events/api/endpoints', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  createEvent,
  updateEvent,
  getEvent,
  addEventLink,
  deleteEventLink,
}))

// Reset, not clear: a rejection one test sets up must not reach the next.
beforeEach(() => vi.resetAllMocks())

function renderForm(eventId?: string, onOpenChange: (open: boolean) => void = () => {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <EventForm eventId={eventId} open onOpenChange={onOpenChange} />
    </QueryClientProvider>,
  )
  return qc
}

describe('EventForm reminder lead', () => {
  it('lays the lead chips out while the box is unticked, hidden rather than unmounted', () => {
    renderForm()
    const sameDay = screen.getByRole('button', { name: LEAD_LABELS['0d'].chip, hidden: true })
    expect(sameDay.parentElement).toHaveClass('invisible')
    // Laid out, and at the same time genuinely hidden: the chips are not in the
    // accessibility tree (and so, in a browser, not in the tab order) until the box
    // is ticked — what unmounting used to buy and opacity would not have.
    expect(screen.queryByRole('button', { name: LEAD_LABELS['0d'].chip })).toBeNull()
  })

  // The OTHER Reserved, and the only call site that hides a FOCUSABLE control: the
  // recurrence end date. That is the case Reserved's doc names — an input a screen
  // reader would still announce for an event that does not repeat — and it is the
  // half of the pairing jsdom can see, so it is asserted here and the class beside
  // it by name, exactly as the chips above are.
  it('lays the recurrence end date out while the event does not repeat, hidden rather than unmounted', async () => {
    const user = userEvent.setup()
    renderForm()
    const untilInput = () => document.querySelectorAll('input[type="date"]')[1]
    expect(document.querySelectorAll('input[type="date"]')).toHaveLength(2)

    expect(untilInput().closest('div[aria-hidden="true"]')).toHaveClass('invisible')

    await user.click(screen.getByRole('button', { name: 'týdně' }))
    expect(untilInput().closest('div[aria-hidden="true"]')).toBeNull()
  })

  // Every lead, worded as the CHIPS word them — deliberately not as the detail view
  // does. The form and the detail view share one table and read different columns of
  // it (see reminderLead.ts); reminderLead.test.ts is what holds those two apart.
  it('offers every lead in the shared table, worded as its chips are worded', async () => {
    const user = userEvent.setup()
    renderForm()
    await user.click(screen.getByLabelText('Připomenout'))
    for (const label of Object.values(LEAD_LABELS).map((l) => l.chip)) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument()
    }
  })

  it('sends reminder_lead 0d when the same-day chip is chosen', async () => {
    const user = userEvent.setup()
    createEvent.mockResolvedValue({ id: 'e1' })
    renderForm()

    await user.type(screen.getByPlaceholderText('Např. Zaplatit plyn'), 'Vynést koš')
    // Two date inputs are laid out now (the end-of-recurrence one is hidden, not
    // unmounted); the first is the event's own date. userEvent cannot type into a
    // jsdom date field, so the value is set the way the browser would deliver it.
    const date = document.querySelectorAll('input[type="date"]')[0] as HTMLInputElement
    fireEvent.change(date, { target: { value: '2026-07-15' } })
    await user.click(screen.getByLabelText('Připomenout'))
    await user.click(screen.getByRole('button', { name: LEAD_LABELS['0d'].chip }))
    await user.click(screen.getByRole('button', { name: 'Vytvořit' }))

    await waitFor(() => expect(createEvent).toHaveBeenCalled())
    expect(createEvent.mock.calls[0][0]).toMatchObject({
      title: 'Vynést koš',
      starts_on: '2026-07-15',
      reminder_enabled: true,
      reminder_lead: '0d',
    })
  })

  it('marks the chosen lead pressed, which is the only thing that carries the selection', async () => {
    const user = userEvent.setup()
    renderForm()
    await user.click(screen.getByLabelText('Připomenout'))
    await user.click(screen.getByRole('button', { name: LEAD_LABELS['2w'].chip }))
    expect(screen.getByRole('button', { name: LEAD_LABELS['2w'].chip })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: LEAD_LABELS['0d'].chip })).toHaveAttribute('aria-pressed', 'false')
  })
})

// ⚠ A SAVE THAT CLOSES THE FORM HAS CLAIMED TO SAVE WHAT THE FORM SHOWED. Each of
// these was on screen when „Uložit“ was pressed, was dropped without a word, and came
// to light only in the event's detail on Nástěnka.
describe('EventForm saves everything on screen', () => {
  const recurring = {
    id: 'e1',
    title: 'Servis kotle',
    description: 'Zavolat předem',
    starts_on: '2026-07-15',
    rrule: 'FREQ=WEEKLY;INTERVAL=1',
    timezone: 'Europe/Prague',
    reminder_enabled: false,
    reminder_lead: null,
    archived: false,
    created_by: null,
    created_at: '',
    updated_at: '',
    links: [{ id: 'l1', event_id: 'e1', url: 'https://example.com/old', title: null, position: 'a' }],
  }

  // Pasted, not typed: key by key these ran past the 5 s timeout on a busy machine, and
  // a test that timed out goes on typing into the next one's inputs.
  async function enter(user: ReturnType<typeof userEvent.setup>, field: HTMLElement, text: string) {
    await user.click(field)
    await user.paste(text)
  }

  async function fillNew(user: ReturnType<typeof userEvent.setup>) {
    await enter(user, screen.getByPlaceholderText('Např. Zaplatit plyn'), 'Zaplatit plyn')
    const date = document.querySelectorAll('input[type="date"]')[0] as HTMLInputElement
    fireEvent.change(date, { target: { value: '2026-07-15' } })
  }

  it('saves a link that was typed and never added with „Přidat“', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    createEvent.mockResolvedValue({ id: 'e1' })
    renderForm(undefined, onOpenChange)
    await fillNew(user)
    await enter(user, screen.getByLabelText('Adresa odkazu'), ' https://example.com/plyn ')
    await enter(user, screen.getByLabelText('Popisek odkazu'), 'Portál')
    await user.click(screen.getByRole('button', { name: 'Vytvořit' }))

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(addEventLink.mock.calls).toEqual([['e1', { url: 'https://example.com/plyn', title: 'Portál' }]])
  })

  it('holds the save, and says why, when what was typed is not an address', async () => {
    const user = userEvent.setup()
    renderForm()
    await fillNew(user)
    await enter(user, screen.getByLabelText('Adresa odkazu'), 'example.com')
    await user.click(screen.getByRole('button', { name: 'Vytvořit' }))

    expect(screen.getByText('Zadejte platnou http(s) adresu.')).toBeInTheDocument()
    expect(createEvent).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Adresa odkazu')).toHaveValue('example.com')
  })

  // The series confirmation sits between „Uložit“ and the save, so the typed link has
  // to survive a second dialog — and must not be added once by each of them.
  it('carries a typed link through the series confirmation, once', async () => {
    const user = userEvent.setup()
    getEvent.mockResolvedValue(recurring)
    updateEvent.mockResolvedValue({ id: 'e1' })
    const onOpenChange = vi.fn()
    renderForm('e1', onOpenChange)
    await screen.findByDisplayValue('Servis kotle')
    await enter(user, screen.getByLabelText('Adresa odkazu'), 'https://example.com/new')
    await user.click(screen.getByRole('button', { name: 'Uložit' }))
    await user.click(await screen.findByRole('button', { name: 'Uložit sérii' }))

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(addEventLink.mock.calls).toEqual([['e1', { url: 'https://example.com/new', title: undefined }]])
  })

  // toEqual/toMatchObject treat a missing key and an undefined one alike, and the
  // difference between those and '' is the whole bug — hence the values by name.
  it('sends an emptied description and a removed recurrence as clears', async () => {
    const user = userEvent.setup()
    getEvent.mockResolvedValue(recurring)
    updateEvent.mockResolvedValue({ id: 'e1' })
    renderForm('e1')
    await user.clear(await screen.findByDisplayValue('Zavolat předem'))
    await user.click(screen.getByRole('button', { name: 'nikdy' }))
    await user.click(screen.getByRole('button', { name: 'Uložit' }))
    await user.click(await screen.findByRole('button', { name: 'Uložit sérii' }))

    await waitFor(() => expect(updateEvent).toHaveBeenCalled())
    const body = updateEvent.mock.calls[0][1]
    expect(body.description).toBe('')
    expect(body.rrule).toBe('')
  })

  // The other half of the clear above. The form can be filled from a cached event, so a
  // blank nobody touched is not known to be blank on the server.
  it('does not send a blank description or recurrence nobody touched', async () => {
    const user = userEvent.setup()
    getEvent.mockResolvedValue({ ...recurring, description: null, rrule: null })
    updateEvent.mockResolvedValue({ id: 'e1' })
    renderForm('e1')
    await enter(user, await screen.findByDisplayValue('Servis kotle'), ' a komína')
    await user.click(screen.getByRole('button', { name: 'Uložit' }))

    await waitFor(() => expect(updateEvent).toHaveBeenCalled())
    const body = updateEvent.mock.calls[0][1]
    expect(body.title).toBe('Servis kotle a komína')
    expect(body.description).toBeUndefined()
    expect(body.rrule).toBeUndefined()
  })

  // Every change to an event reaches this form as a refetch, the echo of its own PATCH
  // included, and a refetch fills the form again.
  it('keeps a typed link when the event is refetched under the form', async () => {
    const user = userEvent.setup()
    getEvent.mockResolvedValueOnce(recurring).mockResolvedValue({ ...recurring, title: 'Revize kotle' })
    const qc = renderForm('e1')
    await screen.findByDisplayValue('Servis kotle')
    await enter(user, screen.getByLabelText('Adresa odkazu'), 'https://example.com/new')
    await act(() => qc.invalidateQueries({ queryKey: qk.event('e1') }))

    await screen.findByDisplayValue('Revize kotle')
    expect(screen.getByLabelText('Adresa odkazu')).toHaveValue('https://example.com/new')
  })

  it('still has the typed link to save when its request failed the first time', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    const once = { ...recurring, rrule: null }
    getEvent.mockResolvedValueOnce(once).mockResolvedValue({ ...once, updated_at: 'later' })
    const qc = renderForm('e1', onOpenChange)
    updateEvent.mockResolvedValue({ id: 'e1' })
    // The echo of the PATCH lands while the link is still on its way.
    addEventLink.mockImplementationOnce(async () => {
      await qc.invalidateQueries({ queryKey: qk.event('e1') })
      throw new Error('offline')
    })
    await screen.findByDisplayValue('Servis kotle')
    await enter(user, screen.getByLabelText('Adresa odkazu'), 'https://example.com/new')
    await user.click(screen.getByRole('button', { name: 'Uložit' }))
    await screen.findByText('offline')
    expect(onOpenChange).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Uložit' }))
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(addEventLink).toHaveBeenCalledTimes(2)
    expect(addEventLink.mock.calls[1]).toEqual(['e1', { url: 'https://example.com/new', title: undefined }])
  })

  // With no refetch in between — the connection that failed the request carries the echo
  // too — nothing but the form itself knows that the first link is already stored.
  it('does not add a link again when a later one failed', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    getEvent.mockResolvedValue({ ...recurring, rrule: null })
    updateEvent.mockResolvedValue({ id: 'e1' })
    addEventLink.mockResolvedValueOnce({ id: 'l2' }).mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ id: 'l3' })
    renderForm('e1', onOpenChange)
    await screen.findByDisplayValue('Servis kotle')
    await enter(user, screen.getByLabelText('Adresa odkazu'), 'https://example.com/a')
    await user.click(screen.getByRole('button', { name: 'Přidat' }))
    await enter(user, screen.getByLabelText('Adresa odkazu'), 'https://example.com/b')
    await user.click(screen.getByRole('button', { name: 'Uložit' }))
    await screen.findByText('offline')

    await user.click(screen.getByRole('button', { name: 'Uložit' }))
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(addEventLink.mock.calls.map((c) => c[1].url)).toEqual([
      'https://example.com/a',
      'https://example.com/b',
      'https://example.com/b',
    ])
    expect(deleteEventLink).not.toHaveBeenCalled()
  })

  // „loaded“ is still the event from before the first try when no refetch came, and the
  // first try has already stored the other value: put back, it has to be sent again.
  it('sends a description and a recurrence put back to what they were after a link failed', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    getEvent.mockResolvedValue(recurring)
    updateEvent.mockResolvedValue({ id: 'e1' })
    addEventLink.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ id: 'l2' })
    renderForm('e1', onOpenChange)
    const save = async () => {
      await user.click(screen.getByRole('button', { name: 'Uložit' }))
      await user.click(await screen.findByRole('button', { name: 'Uložit sérii' }))
    }
    await user.clear(await screen.findByDisplayValue('Zavolat předem'))
    await user.click(screen.getByRole('button', { name: 'nikdy' }))
    await enter(user, screen.getByLabelText('Adresa odkazu'), 'https://example.com/new')
    await save()
    await screen.findByText('offline')

    await enter(user, screen.getByPlaceholderText('Markdown…'), 'Zavolat předem')
    await user.click(screen.getByRole('button', { name: 'týdně' }))
    await save()
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(updateEvent.mock.calls.map((c) => [c[1].description, c[1].rrule])).toEqual([
      ['', ''],
      ['Zavolat předem', 'FREQ=WEEKLY;INTERVAL=1'],
    ])
  })

  // The event is created before its links are, so the form can be left open over an event
  // that already exists.
  it('finishes the event it created when a link failed, instead of creating another', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    createEvent.mockResolvedValue({ id: 'e9' })
    updateEvent.mockResolvedValue({ id: 'e9' })
    addEventLink.mockResolvedValueOnce({ id: 'l1' }).mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ id: 'l2' })
    renderForm(undefined, onOpenChange)
    await fillNew(user)
    await enter(user, screen.getByPlaceholderText('Markdown…'), 'Zavolat předem')
    await enter(user, screen.getByLabelText('Adresa odkazu'), 'https://example.com/a')
    await user.click(screen.getByRole('button', { name: 'Přidat' }))
    await enter(user, screen.getByLabelText('Adresa odkazu'), 'https://example.com/b')
    await user.click(screen.getByRole('button', { name: 'Vytvořit' }))
    await screen.findByText('offline')

    // Emptied between the two tries: the event already has it, so it must go as a clear.
    await user.clear(screen.getByPlaceholderText('Markdown…'))
    await user.click(screen.getByRole('button', { name: 'Vytvořit' }))
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(createEvent).toHaveBeenCalledTimes(1)
    expect(updateEvent).toHaveBeenCalledTimes(1)
    expect(updateEvent.mock.calls[0][0]).toBe('e9')
    expect(updateEvent.mock.calls[0][1].description).toBe('')
    expect(addEventLink.mock.calls.map((c) => [c[0], c[1].url])).toEqual([
      ['e9', 'https://example.com/a'],
      ['e9', 'https://example.com/b'],
      ['e9', 'https://example.com/b'],
    ])
  })

  it('gets past a removed link that is already gone, to the ones it still has to add', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    getEvent.mockResolvedValue({ ...recurring, rrule: null })
    updateEvent.mockResolvedValue({ id: 'e1' })
    deleteEventLink.mockRejectedValue(new ApiError(404, 'not_found'))
    renderForm('e1', onOpenChange)
    await user.click(await screen.findByRole('button', { name: 'Odebrat odkaz' }))
    await enter(user, screen.getByLabelText('Adresa odkazu'), 'https://example.com/new')
    await user.click(screen.getByRole('button', { name: 'Uložit' }))

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(deleteEventLink).toHaveBeenCalledWith('l1')
    expect(addEventLink).toHaveBeenCalledTimes(1)
  })
})

// ⚠ AN EDIT FORM WITH NO EVENT IN IT IS NOT AN EMPTY EVENT. Saving one that never
// loaded would switch off the reminder of the event it failed to show.
describe('EventForm before the event is there', () => {
  it('has nothing to fill in or save while the event loads', () => {
    getEvent.mockReturnValue(new Promise(() => {}))
    renderForm('e1')
    expect(screen.queryByPlaceholderText('Např. Zaplatit plyn')).toBeNull()
    expect(screen.getByRole('button', { name: 'Uložit' })).toBeDisabled()
  })

  it('says so when the event does not load, and loads it on another try', async () => {
    const user = userEvent.setup()
    getEvent.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ id: 'e1', title: 'Servis kotle', starts_on: '2026-07-15', links: [] })
    renderForm('e1')
    await screen.findByText('Událost se nepodařilo načíst.')
    expect(screen.getByRole('button', { name: 'Uložit' })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Zkusit znovu' }))
    expect(await screen.findByDisplayValue('Servis kotle')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Uložit' })).toBeEnabled()
  })
})
