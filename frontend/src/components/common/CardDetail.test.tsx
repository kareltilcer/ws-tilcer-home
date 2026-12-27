import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useState } from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { CardDetail } from './CardDetail'

const { getCard, listLabels, addCardLink, toastError } = vi.hoisted(() => ({
  getCard: vi.fn(),
  listLabels: vi.fn(),
  addCardLink: vi.fn(),
  toastError: vi.fn(),
}))
vi.mock('@/modules/todo/api/endpoints', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  getCard,
  listLabels,
  addCardLink,
}))
vi.mock('sonner', () => ({ toast: { error: toastError } }))

beforeEach(() => {
  vi.clearAllMocks()
  getCard.mockResolvedValue({ id: 'c1', title: 'Karta', notes: '', checklist: [], labels: [], links: [] })
  listLabels.mockResolvedValue([])
  addCardLink.mockResolvedValue({ id: 'l1' })
})

// Both call sites unmount the dialog when it closes, so the harness does too: the
// link is saved by a component that is already gone.
function Harness() {
  const [open, setOpen] = useState(true)
  return open ? <CardDetail cardId="c1" boardId="b1" open onOpenChange={setOpen} /> : <p>zavřeno</p>
}

async function openWith(url: string) {
  const user = userEvent.setup()
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const invalidated = vi.spyOn(qc, 'invalidateQueries')
  render(
    <QueryClientProvider client={qc}>
      <Harness />
    </QueryClientProvider>,
  )
  const input = await screen.findByLabelText('Adresa odkazu')
  if (url) {
    await user.click(input)
    await user.paste(url)
  }
  await user.click(screen.getByRole('button', { name: 'Zavřít' }))
  expect(screen.getByText('zavřeno')).toBeInTheDocument()
  return { invalidated }
}

// The card has no „Uložit“: everything in it saves itself, except — until this — a
// link typed and not added, which closing the dialog threw away.
describe('CardDetail closing with a link still typed', () => {
  it('saves it, and refreshes the card it was saved to', async () => {
    const { invalidated } = await openWith('https://example.com/x')
    await waitFor(() => expect(invalidated).toHaveBeenCalledWith({ queryKey: ['card', 'c1'] }))
    expect(addCardLink.mock.calls).toEqual([['c1', { url: 'https://example.com/x', title: undefined }]])
  })

  it('says so when it is not an address, and still closes', async () => {
    await openWith('example.com')
    expect(addCardLink).not.toHaveBeenCalled()
    expect(toastError).toHaveBeenCalledWith('Odkaz se neuložil', { description: 'Zadejte platnou http(s) adresu.' })
  })

  it('says so when the save fails after the dialog is gone', async () => {
    addCardLink.mockRejectedValue(new Error('offline'))
    await openWith('https://example.com/x')
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Odkaz se nepodařilo uložit'))
  })

  it('does nothing when nothing was typed', async () => {
    await openWith('')
    expect(addCardLink).not.toHaveBeenCalled()
    expect(toastError).not.toHaveBeenCalled()
  })
})
