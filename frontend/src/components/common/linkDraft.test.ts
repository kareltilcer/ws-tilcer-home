import { describe, expect, it } from 'vitest'
import { EMPTY_LINK_DRAFT, LINK_URL_ERROR, settleLinkDraft } from './linkDraft'

const typed = (url: string, title = '') => ({ url, title, error: '' })

describe('settleLinkDraft', () => {
  it('has nothing to save when nothing, or only whitespace, was typed', () => {
    expect(settleLinkDraft(EMPTY_LINK_DRAFT)).toEqual({ ok: true, link: null })
    expect(settleLinkDraft(typed('  ', ' '))).toEqual({ ok: true, link: null })
  })

  it('trims the link it hands back', () => {
    expect(settleLinkDraft(typed(' https://a.cz/x ', ' Portál '))).toEqual({
      ok: true,
      link: { url: 'https://a.cz/x', title: 'Portál' },
    })
  })

  // The last three pass a bare /^https?:\/\/.+/ and are a 422 from the server — which,
  // on a new event, arrives after the event itself has already been created.
  it.each(['a.cz', 'ftp://a.cz', 'https:a.cz', 'https://', 'https:///x', 'https://a b', 'https://?q'])(
    'refuses %s and keeps what was typed',
    (url) => {
      expect(settleLinkDraft(typed(url))).toEqual({ ok: false, draft: { ...typed(url), error: LINK_URL_ERROR } })
    },
  )

  it('refuses a label with no address rather than dropping it', () => {
    expect(settleLinkDraft(typed('', 'Portál')).ok).toBe(false)
  })
})
