import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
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
const { createEvent, updateEvent, getEvent, addEventLink } = vi.hoisted(() => ({
  createEvent: vi.fn(),
  updateEvent: vi.fn(),
  getEvent: vi.fn(),
  addEventLink: vi.fn(),
}))
vi.mock('@/modules/events/api/endpoints', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  createEvent,
  updateEvent,
  getEvent,
  addEventLink,
}))

beforeEach(() => vi.clearAllMocks())

function renderForm(eventId?: string, onOpenChange: (open: boolean) => void = () => {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <EventForm eventId={eventId} open onOpenChange={onOpenChange} />
    </QueryClientProvider>,
  )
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

  async function fillNew(user: ReturnType<typeof userEvent.setup>) {
    await user.type(screen.getByPlaceholderText('Např. Zaplatit plyn'), 'Zaplatit plyn')
    const date = document.querySelectorAll('input[type="date"]')[0] as HTMLInputElement
    fireEvent.change(date, { target: { value: '2026-07-15' } })
  }

  it('saves a link that was typed and never added with „Přidat“', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    createEvent.mockResolvedValue({ id: 'e1' })
    renderForm(undefined, onOpenChange)
    await fillNew(user)
    await user.type(screen.getByLabelText('Adresa odkazu'), ' https://example.com/plyn ')
    await user.type(screen.getByLabelText('Popisek odkazu'), 'Portál')
    await user.click(screen.getByRole('button', { name: 'Vytvořit' }))

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(addEventLink.mock.calls).toEqual([['e1', { url: 'https://example.com/plyn', title: 'Portál' }]])
  })

  it('holds the save, and says why, when what was typed is not an address', async () => {
    const user = userEvent.setup()
    renderForm()
    await fillNew(user)
    await user.type(screen.getByLabelText('Adresa odkazu'), 'example.com')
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
    await user.type(screen.getByLabelText('Adresa odkazu'), 'https://example.com/new')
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
})
