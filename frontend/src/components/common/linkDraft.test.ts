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

  // From 'https:///x' on, each passes a bare /^https?:\/\/.+/ and is a 422 from the server
  // — which, on a new event, arrives after the event itself has already been created.
  // Named by JSON.stringify: a '%' in a title is a format directive to it.each.
  for (const url of [
    'a.cz',
    'ftp://a.cz',
    'https:a.cz',
    'https://',
    'https:///x',
    'https://a b',
    'https://?q',
    'https://a.cz\\x',
    'https://a.cz/100%-sleva',
    'https://a.cz/#50%',
    'https://a.cz/#a?b%',
    'https://a.cz/x\ty',
  ]) {
    it(`refuses ${JSON.stringify(url)} and keeps what was typed`, () => {
      expect(settleLinkDraft(typed(url))).toEqual({ ok: false, draft: { ...typed(url), error: LINK_URL_ERROR } })
    })
  }

  // The server takes all of these, so refusing one would lock out a link that works.
  for (const url of [
    'HTTPS://A.cz',
    'https://a.cz:8080/x?y=1#z',
    'https://a.cz/?q=50%',
    'https://a.cz/100%25',
    'https://a.cz/a b',
    'https://řízek.cz/žluťoučký',
  ]) {
    it(`takes ${JSON.stringify(url)}`, () => {
      expect(settleLinkDraft(typed(url))).toEqual({ ok: true, link: { url, title: '' } })
    })
  }

  it('refuses a label with no address rather than dropping it', () => {
    expect(settleLinkDraft(typed('', 'Portál')).ok).toBe(false)
  })
})
