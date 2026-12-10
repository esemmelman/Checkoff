import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { ItemLink } from '../types'

type Props = {
  links: ItemLink[]
  onBack: () => void
  onSave: (previous: ItemLink[], links: ItemLink[]) => Promise<string | undefined>
}

function webUrl(value: string) {
  try {
    const url = new URL(value.trim())
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.href
  } catch {
    return undefined
  }
}

export function ItemLinks({ links, onBack, onSave }: Props) {
  const [original] = useState(links)
  const [draft, setDraft] = useState(original)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => heading.current?.focus(), [])

  function changeLink(id: string, changes: Partial<Pick<ItemLink, 'name' | 'url'>>) {
    setDraft((current) => current.map((link) => link.id === id ? { ...link, ...changes } : link))
    setError('')
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const normalized: ItemLink[] = []
    for (const [index, link] of draft.entries()) {
      const url = webUrl(link.url)
      const name = link.name.trim()
      if (!name || !url) {
        setError(`Link ${index + 1} needs a friendly name and a valid http:// or https:// URL.`)
        return
      }
      normalized.push({ id: link.id, name, url })
    }

    setSaving(true)
    setError('')
    try {
      const saveError = await onSave(original, normalized)
      if (saveError) setError(saveError)
      else onBack()
    } catch {
      setError('Unable to save links. Try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={save} onKeyDown={(event) => {
      if (event.key === 'Escape' && !saving) onBack()
    }}>
      <div className="modal-heading">
        <h2 id="links-title" tabIndex={-1} ref={heading}>Links</h2>
      </div>
      {draft.length === 0 && <p>No links yet.</p>}
      <div className="item-links">
        {draft.map((link, index) => {
          const saved = original.find((entry) => entry.id === link.id)
          const url = webUrl(saved?.url ?? '')
          return (
            <fieldset className="item-link" key={link.id} disabled={saving}>
              <legend>Link {index + 1}</legend>
              <label>Friendly name
                <input value={link.name} required onChange={(event) => changeLink(link.id, { name: event.target.value })} />
              </label>
              <label>URL
                <input type="url" value={link.url} required placeholder="https://example.com" onChange={(event) => changeLink(link.id, { url: event.target.value })} />
              </label>
              <div className="link-actions">
                {url && <a href={url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${saved?.name} in a new tab`}>{saved?.name} ↗</a>}
                <button type="button" className="text-button" aria-label={`Remove link ${index + 1}`} onClick={() => {
                  setDraft((current) => current.filter((entry) => entry.id !== link.id))
                  setError('')
                }}>Remove</button>
              </div>
            </fieldset>
          )
        })}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="link-actions">
        <button type="button" className="secondary" disabled={saving} onClick={() => {
          setDraft((current) => [...current, { id: crypto.randomUUID(), name: '', url: '' }])
          setError('')
        }}>Add link</button>
        <button type="button" className="secondary" disabled={saving} onClick={onBack}>{draft === original ? 'Back to Properties' : 'Cancel'}</button>
        <button type="submit" className="primary" disabled={saving || draft === original}>{saving ? 'Saving…' : 'Save links'}</button>
      </div>
    </form>
  )
}
