// The link a member has TYPED but not yet added with „Přidat“.
//
// ⚠ IT BELONGS TO WHOEVER SAVES, NOT TO THE INPUTS. LinksEditor used to hold it in
// its own state, where the event form's „Uložit“ could not see it: a URL typed and
// then saved without „Přidat“ was dropped, the form closed as if it had worked, and
// the event's detail on Nástěnka said „Žádné odkazy.“

export interface LinkDraft {
  url: string
  title: string
  error: string
}

export const EMPTY_LINK_DRAFT: LinkDraft = { url: '', title: '', error: '' }

export const LINK_URL_ERROR = 'Zadejte platnou http(s) adresu.'

// isLinkUrl mirrors the API's 422 (events/todo validateURL): an http(s) scheme AND a
// host. The host is spelled out because `new URL` is more forgiving than the server —
// it reads "https:///x" as the host "x".
function isLinkUrl(url: string): boolean {
  if (!/^https?:\/\/[^\s/?#]/i.test(url)) return false
  try {
    return new URL(url).hostname !== ''
  } catch {
    return false
  }
}

/**
 * settleLinkDraft answers what a save has to do about the draft: nothing was typed
 * (`link: null`), here is the link, or it cannot be saved — in which case the
 * returned draft carries the message, for the editor to show beside the inputs.
 */
export function settleLinkDraft(
  draft: LinkDraft,
): { ok: true; link: { url: string; title: string } | null } | { ok: false; draft: LinkDraft } {
  const url = draft.url.trim()
  const title = draft.title.trim()
  if (!url && !title) return { ok: true, link: null }
  if (!isLinkUrl(url)) return { ok: false, draft: { ...draft, error: LINK_URL_ERROR } }
  return { ok: true, link: { url, title } }
}
