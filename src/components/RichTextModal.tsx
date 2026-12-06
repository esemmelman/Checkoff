import DOMPurify from 'dompurify'
import { useEffect, useRef, useState, type MouseEvent } from 'react'
import type { CheckoffItem } from '../types'

type ItemChanges = Partial<Pick<CheckoffItem, 'checkoff_name' | 'checkoff_rich_text_html'>>
type Props = { item: CheckoffItem; onClose: () => void; onSave: (changes: ItemChanges) => Promise<string | undefined> }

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

export function RichTextModal({ item, onClose, onSave }: Props) {
  const editor = useRef<HTMLDivElement>(null)
  const initialHtml = useRef('')
  const [name, setName] = useState(item.checkoff_name)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (editor.current) {
      editor.current.innerHTML = linkify(item.checkoff_rich_text_html)
      initialHtml.current = editor.current.innerHTML
    }
  }, [item])

  function format(command: string, value?: string) {
    editor.current?.focus()
    document.execCommand(command, false, value)
  }

  async function save() {
    const cleanName = name.trim()
    if (saving || !cleanName) return

    const changes: ItemChanges = {}
    const html = editor.current?.innerHTML ?? ''
    if (cleanName !== item.checkoff_name) changes.checkoff_name = cleanName
    if (html !== initialHtml.current) changes.checkoff_rich_text_html = linkify(html)
    if (Object.keys(changes).length === 0) {
      onClose()
      return
    }

    setSaving(true)
    setError('')
    const saveError = await onSave(changes)
    if (saveError) {
      setError(saveError)
      setSaving(false)
    }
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

  return (
    <div className="modal-backdrop" onMouseDown={(e) => !saving && e.target === e.currentTarget && onClose()}>
      <form className="modal" role="dialog" aria-modal="true" aria-labelledby="properties-title" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <div className="modal-heading">
          <h2 id="properties-title">Properties</h2>
          <button type="button" className="icon-button" onClick={onClose} disabled={saving} aria-label="Close">×</button>
        </div>
        <label className="property-name">Name
          <input value={name} maxLength={200} required disabled={saving} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="toolbar" aria-label="Text formatting">
          <button type="button" disabled={saving} onClick={() => format('bold')}><strong>B</strong></button>
          <button type="button" disabled={saving} onClick={() => format('italic')}><em>I</em></button>
          <button type="button" disabled={saving} onClick={() => format('underline')}><u>U</u></button>
          <button type="button" disabled={saving} onClick={() => format('insertUnorderedList')}>• List</button>
          <button type="button" disabled={saving} onClick={() => format('formatBlock', 'h3')}>Heading</button>
          <button type="button" disabled={saving} onClick={() => format('removeFormat')}>Clear style</button>
        </div>
        <div ref={editor} className="editor" role="textbox" aria-label="Notes" aria-multiline="true" contentEditable={!saving} suppressContentEditableWarning onBlur={linkifyEditor} onClick={openLink} data-placeholder="Add notes, links, details, or anything useful…" />
        {error && <p className="error" role="alert">{error}</p>}
        <div className="modal-actions"><button type="button" className="secondary" onClick={onClose} disabled={saving}>Cancel</button><button className="primary" disabled={saving || !name.trim()}>{saving ? 'Saving…' : 'Save'}</button></div>
      </form>
    </div>
  )
}
