import { ExternalLink, Plus, Trash2 } from 'lucide-react'
import { Button, Input } from '@/components/ui/ui'
import { EMPTY_LINK_DRAFT, LINK_URL_ERROR, settleLinkDraft, type LinkDraft } from './linkDraft'

export interface EditableLink {
  id: string
  url: string
  title: string | null
}

// LinksEditor is the shared link list+editor for cards AND events (identical
// {url, title?} shape). Enforces the http/https scheme allowlist client-side,
// mirroring the API's 422.
//
// ⚠ `draft` IS THE CALLER'S AND IT IS REQUIRED. What is typed here and not yet added
// has to be visible to whatever saves or closes around this editor — see linkDraft.ts
// for what was lost while it was private.
export function LinksEditor({
  links,
  draft,
  onDraftChange,
  onAdd,
  onRemove,
  readOnly,
}: {
  links: EditableLink[]
  draft: LinkDraft
  onDraftChange: (draft: LinkDraft) => void
  onAdd: (url: string, title: string) => void
  onRemove: (id: string) => void
  readOnly?: boolean
}) {
  const submit = () => {
    const settled = settleLinkDraft(draft)
    if (!settled.ok) return onDraftChange(settled.draft)
    // Nothing typed is fine for a save and not for „Přidat“, which was asked for a link.
    if (!settled.link) return onDraftChange({ ...draft, error: LINK_URL_ERROR })
    onAdd(settled.link.url, settled.link.title)
    onDraftChange(EMPTY_LINK_DRAFT)
  }

  return (
    <div className="space-y-2">
      {links.length === 0 && <p className="text-sm text-subtle">Žádné odkazy.</p>}
      <ul className="space-y-1.5">
        {links.map((l) => (
          <li key={l.id} className="flex items-center gap-2 rounded-md border border-border bg-s2 px-3 py-2">
            <ExternalLink size={15} className="flex-none text-muted" aria-hidden />
            <a
              href={l.url}
              target="_blank"
              rel="noopener noreferrer"
              className="min-w-0 flex-1 truncate text-sm text-accent hover:underline"
            >
              {l.title || l.url}
            </a>
            {!readOnly && (
              <button
                type="button"
                onClick={() => onRemove(l.id)}
                className="flex-none text-subtle hover:text-danger"
                aria-label="Odebrat odkaz"
              >
                <Trash2 size={15} aria-hidden />
              </button>
            )}
          </li>
        ))}
      </ul>
      {!readOnly && (
        <div className="space-y-1.5 pt-1">
          <div className="flex flex-col gap-1.5 sm:flex-row">
            <Input
              value={draft.url}
              onChange={(e) => onDraftChange({ ...draft, url: e.target.value, error: '' })}
              placeholder="https://…"
              aria-label="Adresa odkazu"
            />
            <Input
              value={draft.title}
              onChange={(e) => onDraftChange({ ...draft, title: e.target.value, error: '' })}
              placeholder="Popisek (nepovinné)"
              aria-label="Popisek odkazu"
              className="sm:max-w-[40%]"
            />
            <Button size="sm" variant="secondary" onClick={submit} className="flex-none">
              <Plus size={14} aria-hidden /> Přidat
            </Button>
          </div>
          {draft.error && <p className="text-[13px] text-danger">{draft.error}</p>}
        </div>
      )}
    </div>
  )
}
