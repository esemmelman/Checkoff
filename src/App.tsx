import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { RichTextModal } from './components/RichTextModal'
import { CHECKOFF_TABLE, supabase } from './supabase'
import type { CheckoffItem, Filter } from './types'
import { version } from '../package.json'

type SpeechRecognitionEvent = {
  resultIndex: number
  results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>
}

type SpeechRecognitionInstance = {
  continuous: boolean
  interimResults: boolean
  lang: string
  onstart: (() => void) | null
  onresult: ((event: SpeechRecognitionEvent) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionConstructor
    webkitSpeechRecognition?: SpeechRecognitionConstructor
  }
}

export default function App() {
  const [items, setItems] = useState<CheckoffItem[]>([])
  const [name, setName] = useState('')
  const [filter, setFilter] = useState<Filter>('unchecked')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingName, setEditingName] = useState('')
  const [notesItem, setNotesItem] = useState<CheckoffItem | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [listening, setListening] = useState(false)
  const [dragId, setDragId] = useState<string | null>(null)
  const [drop, setDrop] = useState<{ id: string; after: boolean } | null>(null)
  const [moving, setMoving] = useState(false)
  const [moveStatus, setMoveStatus] = useState('')
  const loadSequence = useRef(0)
  const speechRecognition = useRef<SpeechRecognitionInstance | null>(null)
  const voiceSilenceTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const voiceStartedAt = useRef(0)
  const voiceCancelled = useRef(false)

  useEffect(() => () => {
    speechRecognition.current?.stop()
    if (voiceSilenceTimer.current) clearTimeout(voiceSilenceTimer.current)
  }, [])

  const loadItems = useCallback(async () => {
    const sequence = ++loadSequence.current
    const { data, error: loadError } = await supabase.from(CHECKOFF_TABLE).select('*').order('checkoff_position').order('checkoff_id')
    if (sequence !== loadSequence.current) return
    if (loadError) setError(loadError.message)
    else {
      setItems((data ?? []) as CheckoffItem[])
      setError('')
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    setLoading(true)
    loadItems()
    const channel = supabase.channel('checkoff_items_sync_shared_v1')
      .on('postgres_changes', { event: '*', schema: 'public', table: CHECKOFF_TABLE }, loadItems)
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [loadItems])

  const counts = useMemo(() => ({
    unchecked: items.filter((item) => !item.checkoff_check_yn).length,
    checked: items.filter((item) => item.checkoff_check_yn).length,
  }), [items])

  const shown = items.filter((item) => filter === 'all' || item.checkoff_check_yn === (filter === 'checked'))

  async function moveItem(id: string, targetId: string, after: boolean) {
    if (moving || id === targetId) return
    const item = items.find((row) => row.checkoff_id === id)
    if (!item || !items.some((row) => row.checkoff_id === targetId)) return
    setMoving(true)
    ++loadSequence.current
    const reordered = items.filter((row) => row.checkoff_id !== id)
    const index = reordered.findIndex((row) => row.checkoff_id === targetId)
    reordered.splice(index + (after ? 1 : 0), 0, item)
    setItems(reordered)
    const { error: moveError } = await supabase.rpc('checkoff_move_item_v1', {
      item_id: id, target_id: targetId, place_after: after,
    })
    await loadItems()
    if (moveError) setError(moveError.message)
    else setMoveStatus(`${item.checkoff_name} moved.`)
    setMoving(false)
  }

  async function addItem(event: FormEvent) {
    event.preventDefault()
    if (voiceSilenceTimer.current) {
      clearTimeout(voiceSilenceTimer.current)
      voiceSilenceTimer.current = null
    }
    speechRecognition.current?.stop()
    await saveNewItem(name)
  }

  async function saveNewItem(itemName: string) {
    const cleanName = itemName.trim()
    if (!cleanName) return
    const { error: addError } = await supabase.from(CHECKOFF_TABLE).insert({ checkoff_name: cleanName, checkoff_user_id: null })
    if (addError) setError(addError.code === '23505' ? 'That name is already on your list.' : addError.message)
    else { setName(''); await loadItems() }
  }

  function startVoiceInput() {
    if (!/Android/i.test(navigator.userAgent)) return

    if (speechRecognition.current) {
      if (Date.now() - voiceStartedAt.current <= 3000) {
        voiceCancelled.current = true
        if (voiceSilenceTimer.current) {
          clearTimeout(voiceSilenceTimer.current)
          voiceSilenceTimer.current = null
        }
        speechRecognition.current.abort()
        setListening(false)
        setName('')
      }
      return
    }

    if (name.trim()) return

    const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition
    if (!Recognition) return

    const recognition = new Recognition()
    speechRecognition.current = recognition
    voiceStartedAt.current = Date.now()
    voiceCancelled.current = false
    recognition.continuous = false
    recognition.interimResults = true
    recognition.lang = navigator.language || 'en-US'

    let finalTranscript = ''
    recognition.onstart = () => setListening(true)
    recognition.onresult = (event) => {
      if (voiceCancelled.current) return
      let interimTranscript = ''
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const transcript = event.results[index][0].transcript
        if (event.results[index].isFinal) finalTranscript += transcript
        else interimTranscript += transcript
      }
      const transcript = `${finalTranscript}${interimTranscript}`.trimStart()
      setName(transcript)

      if (voiceSilenceTimer.current) clearTimeout(voiceSilenceTimer.current)
      if (transcript.trim()) {
        voiceSilenceTimer.current = setTimeout(async () => {
          voiceSilenceTimer.current = null
          recognition.stop()
          await saveNewItem(transcript)
        }, 3000)
      }
    }
    recognition.onerror = (event) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setError('Microphone access was denied. Allow microphone access for this site, or type the item instead.')
      }
    }
    recognition.onend = () => {
      setListening(false)
      speechRecognition.current = null
      voiceStartedAt.current = 0
    }

    try {
      recognition.start()
    } catch {
      speechRecognition.current = null
      setListening(false)
    }
  }

  async function update(id: string, changes: Partial<CheckoffItem>) {
    setItems((current) => current.map((item) => item.checkoff_id === id ? { ...item, ...changes } : item))
    const { error: updateError } = await supabase.from(CHECKOFF_TABLE).update(changes).eq('checkoff_id', id)
    if (updateError) { setError(updateError.message); await loadItems() }
  }

  async function saveName(id: string) {
    const cleanName = editingName.trim()
    if (!cleanName) return
    await update(id, { checkoff_name: cleanName })
    setEditingId(null)
  }

  async function remove(item: CheckoffItem) {
    if (!window.confirm(`Delete “${item.checkoff_name}”?`)) return
    setItems((current) => current.filter((row) => row.checkoff_id !== item.checkoff_id))
    const { error: deleteError } = await supabase.from(CHECKOFF_TABLE).delete().eq('checkoff_id', item.checkoff_id)
    if (deleteError) { setError(deleteError.message); await loadItems() }
  }

  async function clearChecks() {
    const checked = items.filter((item) => item.checkoff_check_yn)
    if (!checked.length) return
    setItems((current) => current.map((item) => ({ ...item, checkoff_check_yn: false })))
    const { error: clearError } = await supabase.from(CHECKOFF_TABLE).update({ checkoff_check_yn: false }).eq('checkoff_check_yn', true)
    if (clearError) { setError(clearError.message); await loadItems() }
  }

  return (
    <main className="app-shell">
      <section className="list-card">
        <div className="controls">
          <div className="filters" role="group" aria-label="Filter list">
            <button className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>All <span>{items.length}</span></button>
            <button className={filter === 'unchecked' ? 'active' : ''} onClick={() => setFilter('unchecked')}>Unchecked <span>{counts.unchecked}</span></button>
            <button className={filter === 'checked' ? 'active' : ''} onClick={() => setFilter('checked')}>Checked <span>{counts.checked}</span></button>
          </div>
          <button className="clear-button" onClick={clearChecks} disabled={!counts.checked}>↺ Clear</button>
        </div>

        <div className="add-row">
          <form className="add-form" onSubmit={addItem}>
            <input className={listening ? 'listening' : ''} value={name} onChange={(e) => setName(e.target.value)} onClick={startVoiceInput} maxLength={200} enterKeyHint="go" placeholder={listening ? 'Listening…' : 'Add a new item…'} aria-label="New item name" aria-describedby={listening ? 'voice-status' : undefined} />
            {listening && <span id="voice-status" className="voice-status" role="status">Listening…</span>}
            <button className="primary add-button" disabled={!name.trim()}><span>＋</span> Add item</button>
          </form>
        </div>

        {error && <div className="error" role="alert">{error}<button onClick={() => setError('')}>×</button></div>}
        {loading ? <p className="empty">Loading your list…</p> : shown.length === 0 ? (
          <div className="empty"><span>✓</span><h3>{filter === 'checked' ? 'Nothing checked yet' : 'You’re all caught up'}</h3><p>{filter === 'checked' ? 'Completed items will appear here.' : 'Add an item above when something comes to mind.'}</p></div>
        ) : (
          <ul className="items">
            {shown.map((item, index) => (
              <li key={item.checkoff_id} data-item-id={item.checkoff_id} className={[
                item.checkoff_check_yn ? 'done' : '',
                dragId === item.checkoff_id ? 'dragging' : '',
                drop?.id === item.checkoff_id ? (drop.after ? 'drop-after' : 'drop-before') : '',
              ].join(' ')}>
                <input className="check" type="checkbox" checked={item.checkoff_check_yn} onChange={() => update(item.checkoff_id, { checkoff_check_yn: !item.checkoff_check_yn })} aria-label={`Mark ${item.checkoff_name} ${item.checkoff_check_yn ? 'unchecked' : 'checked'}`} />
                <div className="item-main">
                  {editingId === item.checkoff_id ? (
                    <form className="edit-form" onSubmit={(e) => { e.preventDefault(); saveName(item.checkoff_id) }}>
                      <input autoFocus value={editingName} maxLength={200} onChange={(e) => setEditingName(e.target.value)} onBlur={() => saveName(item.checkoff_id)} />
                    </form>
                  ) : <button className="item-name" onClick={() => setNotesItem(item)}>{item.checkoff_name}</button>}
                  {item.checkoff_rich_text_html && <span className="notes-dot" title="Has notes">Notes</span>}
                </div>
                <button className="drag-handle" disabled={moving}
                  aria-label={`Reorder ${item.checkoff_name}`}
                  title="Drag to reorder, or use Up and Down arrow keys"
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') { setDragId(null); setDrop(null); return }
                    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
                    event.preventDefault()
                    const after = event.key === 'ArrowDown'
                    const target = shown[index + (after ? 1 : -1)]
                    if (target) void moveItem(item.checkoff_id, target.checkoff_id, after)
                  }}
                  onPointerDown={(event) => {
                    if (event.button !== 0) return
                    event.currentTarget.setPointerCapture(event.pointerId)
                    setDragId(item.checkoff_id)
                    setDrop(null)
                  }}
                  onPointerMove={(event) => {
                    if (dragId !== item.checkoff_id) return
                    if (event.clientY < 60) window.scrollBy(0, -16)
                    else if (event.clientY > window.innerHeight - 60) window.scrollBy(0, 16)
                    const row = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-item-id]')
                    if (!row || row.dataset.itemId === item.checkoff_id) { setDrop(null); return }
                    const bounds = row.getBoundingClientRect()
                    setDrop({ id: row.dataset.itemId!, after: event.clientY > bounds.top + bounds.height / 2 })
                  }}
                  onPointerUp={() => {
                    if (dragId === item.checkoff_id && drop) void moveItem(item.checkoff_id, drop.id, drop.after)
                    setDragId(null)
                    setDrop(null)
                  }}
                  onPointerCancel={() => { setDragId(null); setDrop(null) }}
                  onLostPointerCapture={() => { setDragId(null); setDrop(null) }}
                >⠿</button>
                <div className="item-actions">
                  <button onClick={() => setNotesItem(item)} title="Open rich-text notes" aria-label={`Notes for ${item.checkoff_name}`}>▤</button>
                  <button onClick={() => { setEditingId(item.checkoff_id); setEditingName(item.checkoff_name) }} title="Edit name" aria-label={`Edit ${item.checkoff_name}`}>✎</button>
                  <button className="delete" onClick={() => remove(item)} title="Delete" aria-label={`Delete ${item.checkoff_name}`}>⌫</button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      <span className="sr-only" role="status">{moveStatus}</span>
      <footer><span className="sync-dot" /> Changes sync automatically across your devices <span className="version">v{version}</span></footer>
      {notesItem && <RichTextModal item={notesItem} onClose={() => setNotesItem(null)} onSave={async (html) => { await update(notesItem.checkoff_id, { checkoff_rich_text_html: html }); setNotesItem(null) }} />}
    </main>
  )
}
