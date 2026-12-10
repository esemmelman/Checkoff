import DOMPurify from 'dompurify'
import { useEffect, useRef, useState, type MouseEvent } from 'react'
import type { CheckoffItem } from '../types'
import { ItemLinks } from './ItemLinks'

type ItemChanges = Partial<Pick<CheckoffItem, 'checkoff_name' | 'checkoff_rich_text_html'>>
type Props = {
  item: CheckoffItem
  onClose: () => void
  onSave: (id: string, changes: ItemChanges) => Promise<string | undefined>
  onSaveLinks: (id: string, previous: CheckoffItem['checkoff_links'], links: CheckoffItem['checkoff_links']) => Promise<string | undefined>
}

const URL_PATTERN = /\b(?:https?:\/\/|www\.)[^\s<>]+/gi
const TRAILING_PUNCTUATION = /[.,!?;:)}\]]+$/

function linkify(html: string) {
  const document = new DOMParser().parseFromString(DOMPurify.sanitize(html), 'text/html')
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  const textNodes: Text[] = []

  while (walker.nextNode()) {
    const node = walker.currentNode as Text
    if (!node.parentElement?.closest('a')) textNodes.push(node)
  }

  for (const node of textNodes) {
    const text = node.data
    const fragment = document.createDocumentFragment()
    let lastIndex = 0
    let foundUrl = false

    for (const match of text.matchAll(URL_PATTERN)) {
      const matchedText = match[0]
      const url = matchedText.replace(TRAILING_PUNCTUATION, '')
      if (!url) continue

      foundUrl = true
      const index = match.index ?? 0
      fragment.append(text.slice(lastIndex, index))

      const anchor = document.createElement('a')
      anchor.href = url.startsWith('www.') ? `https://${url}` : url
      anchor.textContent = url
      anchor.target = '_blank'
      anchor.rel = 'noopener noreferrer'
      fragment.append(anchor, matchedText.slice(url.length))
      lastIndex = index + matchedText.length
    }

    if (foundUrl) {
      fragment.append(text.slice(lastIndex))
      node.replaceWith(fragment)
    }
  }

  return DOMPurify.sanitize(document.body.innerHTML, { ADD_ATTR: ['target'] })
}

export function RichTextModal({ item, onClose, onSave, onSaveLinks }: Props) {
  const editor = useRef<HTMLDivElement>(null)
  const linksButton = useRef<HTMLButtonElement>(null)
  const [showLinks, setShowLinks] = useState(false)
  const [initialHtml] = useState(() => linkify(item.checkoff_rich_text_html))
  const saved = useRef({ name: item.checkoff_name, html: initialHtml })
  const [name, setName] = useState(item.checkoff_name)
  const [html, setHtml] = useState(initialHtml)
  const [saving, setSaving] = useState(false)
  const [closing, setClosing] = useState(false)
  const [error, setError] = useState('')
  const cleanName = name.trim()
  const dirty = cleanName !== saved.current.name || html !== saved.current.html

  useEffect(() => {
    if (editor.current) editor.current.innerHTML = initialHtml
  }, [initialHtml])

  useEffect(() => {
    if (saving || error || !cleanName) return
    if (!dirty) {
      if (closing) onClose()
      return
    }

    async function saveDraft() {
      const changes: ItemChanges = {}
      if (cleanName !== saved.current.name) changes.checkoff_name = cleanName
      if (html !== saved.current.html) changes.checkoff_rich_text_html = linkify(html)
      setSaving(true)
      try {
        const saveError = await onSave(item.checkoff_id, changes)
        if (saveError) throw new Error(saveError)
        saved.current = { name: cleanName, html }
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : 'Unable to save changes.')
        setClosing(false)
      } finally {
        setSaving(false)
      }
    }

    const timer = window.setTimeout(saveDraft, closing ? 0 : 600)
    return () => window.clearTimeout(timer)
  }, [cleanName, html, dirty, saving, closing, error, item.checkoff_id, onClose, onSave])

  function trackNotes() {
    setHtml(editor.current?.innerHTML ?? '')
    setError('')
  }

  function format(command: string, value?: string) {
    editor.current?.focus()
    document.execCommand(command, false, value)
    trackNotes()
  }

  function requestClose() {
    if (!cleanName) {
      setError('Enter an item name before closing.')
      return
    }
    setError('')
    setClosing(true)
  }

  function linkifyEditor() {
    if (editor.current) editor.current.innerHTML = linkify(editor.current.innerHTML)
  }

  function openLink(event: MouseEvent<HTMLDivElement>) {
    const anchor = (event.target as HTMLElement).closest('a')
    if (!anchor) return

    event.preventDefault()
    window.open(anchor.href, '_blank', 'noopener,noreferrer')
  }

  function closeLinks() {
    setShowLinks(false)
    requestAnimationFrame(() => linksButton.current?.focus())
  }

  return (
    <div className="modal-backdrop" onClick={(e) => !showLinks && e.target === e.currentTarget && requestClose()}>
      <section className="modal" role="dialog" aria-modal="true" aria-labelledby={showLinks ? 'links-title' : 'properties-title'} onKeyDown={(e) => { if (e.key === 'Escape' && !showLinks) requestClose() }}>
        {showLinks && <ItemLinks
          links={item.checkoff_links}
          onBack={closeLinks}
          onSave={(previous, links) => onSaveLinks(item.checkoff_id, previous, links)}
        />}
        <div hidden={showLinks}>
          <div className="modal-heading">
            <h2 id="properties-title">Properties</h2>
            <button type="button" className="icon-button" onClick={requestClose} aria-label="Close">×</button>
          </div>
          <label className="property-name">Name
            <input value={name} maxLength={200} required onChange={(e) => { setName(e.target.value); setError('') }} />
          </label>
          <div className="toolbar" aria-label="Text formatting">
            <button type="button" onClick={() => format('bold')}><strong>B</strong></button>
            <button type="button" onClick={() => format('italic')}><em>I</em></button>
            <button type="button" onClick={() => format('underline')}><u>U</u></button>
            <button type="button" onClick={() => format('insertUnorderedList')}>• List</button>
            <button type="button" onClick={() => format('formatBlock', 'h3')}>Heading</button>
            <button type="button" onClick={() => format('removeFormat')}>Clear style</button>
            <button type="button" ref={linksButton} disabled={closing} onClick={() => setShowLinks(true)}>Links</button>
          </div>
          <div ref={editor} className="editor" role="textbox" aria-label="Notes" aria-multiline="true" contentEditable suppressContentEditableWarning onInput={trackNotes} onBlur={linkifyEditor} onClick={openLink} data-placeholder="Add notes, links, details, or anything useful…" />
          {error && <p className="error" role="alert">{error}</p>}
          <p className="save-status" role="status">{saving ? 'Saving…' : 'Changes save automatically'}</p>
        </div>
      </section>
    </div>
  )
}
