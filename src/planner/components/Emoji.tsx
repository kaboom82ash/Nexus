import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ALL_EMOJI, EMOJI_GROUPS } from '../emojiData'
import { store } from '../store'
import type { Workstream } from '../types'

/**
 * Emoji everywhere:
 *  - a 😊 button appears at the edge of any text box you are typing in, and
 *    drops the emoji you pick at the cursor (EmojiAssist, mounted once);
 *  - workstreams can carry an emoji icon (WsIcon / WsIconButton).
 */

const RECENT_KEY = 'nexus.emoji.recent'
function recents(): string[] {
  try {
    return (JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as string[]).slice(0, 16)
  } catch {
    return []
  }
}
function remember(e: string) {
  const next = [e, ...recents().filter((x) => x !== e)].slice(0, 16)
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next))
  } catch {
    /* ignore */
  }
}

/**
 * The picker grid. `keepFocus` makes every control in it leave the keyboard
 * focus where it was (so typing into a text box is not interrupted); it then
 * has no search box, since typing there would steal the focus.
 */
export function EmojiGrid({
  onPick,
  keepFocus = false,
  extra,
}: {
  onPick: (emoji: string) => void
  keepFocus?: boolean
  extra?: React.ReactNode
}) {
  const recent = recents()
  const [tab, setTab] = useState<string>(recent.length ? 'recent' : EMOJI_GROUPS[0].key)
  const [q, setQ] = useState('')
  const hold = keepFocus ? (e: React.MouseEvent) => e.preventDefault() : undefined
  const words = q.trim().toLowerCase()
  const items: [string, string][] = words
    ? ALL_EMOJI.filter(([, k]) => words.split(/\s+/).every((w) => k.includes(w)))
    : tab === 'recent'
      ? recent.map((e) => [e, ''])
      : EMOJI_GROUPS.find((g) => g.key === tab)?.items ?? []
  return (
    <div className="emoji" onMouseDown={hold} role="dialog" aria-label="Pick an emoji">
      {!keepFocus && (
        <input
          className="emoji__search"
          placeholder="Search emoji (e.g. money, rocket, done)"
          aria-label="Search emoji"
          value={q}
          autoFocus
          onChange={(e) => setQ(e.target.value)}
        />
      )}
      {!words && (
        <div className="emoji__tabs" role="tablist">
          {recent.length > 0 && (
            <button type="button" role="tab" aria-selected={tab === 'recent'} className={`emoji__tab ${tab === 'recent' ? 'is-on' : ''}`} title="Recent" onMouseDown={hold} onClick={() => setTab('recent')}>
              🕘
            </button>
          )}
          {EMOJI_GROUPS.map((g) => (
            <button
              type="button"
              role="tab"
              key={g.key}
              aria-selected={tab === g.key}
              className={`emoji__tab ${tab === g.key ? 'is-on' : ''}`}
              title={g.label}
              aria-label={g.label}
              onMouseDown={hold}
              onClick={() => setTab(g.key)}
            >
              {g.icon}
            </button>
          ))}
        </div>
      )}
      <div className="emoji__grid">
        {items.map(([e, k]) => (
          <button
            type="button"
            key={e}
            className="emoji__btn"
            title={k || e}
            aria-label={k ? `${e} ${k.split(' ')[0]}` : e}
            onMouseDown={hold}
            onClick={() => {
              remember(e)
              onPick(e)
            }}
          >
            {e}
          </button>
        ))}
        {!items.length && <span className="emoji__none">No match. Your device’s emoji keyboard has every emoji.</span>}
      </div>
      {extra}
    </div>
  )
}

/** A floating layer next to an element. Closes on outside click or Escape. */
function Popover({ anchor, onClose, children }: { anchor: DOMRect; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: anchor.left, top: anchor.bottom + 6 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const w = el.offsetWidth
    const h = el.offsetHeight
    let left = Math.min(anchor.left, window.innerWidth - w - 8)
    left = Math.max(8, left)
    let top = anchor.bottom + 6
    if (top + h > window.innerHeight - 8) top = Math.max(8, anchor.top - h - 6)
    setPos({ left, top })
  }, [anchor])
  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    // Wait a tick so the click that opened it does not close it.
    const t = setTimeout(() => document.addEventListener('mousedown', down), 0)
    document.addEventListener('keydown', key, true)
    return () => {
      clearTimeout(t)
      document.removeEventListener('mousedown', down)
      document.removeEventListener('keydown', key, true)
    }
  }, [onClose])
  return createPortal(
    <div ref={ref} className="emoji-pop" style={{ left: pos.left, top: pos.top }}>
      {children}
    </div>,
    document.body,
  )
}

// ---- workstream icons --------------------------------------------------------

/** A workstream's emoji, if it has one. */
export function WsIcon({ ws, className = '' }: { ws?: Pick<Workstream, 'icon'> | null; className?: string }) {
  if (!ws?.icon) return null
  return (
    <span className={`wsicon ${className}`} aria-hidden>
      {ws.icon}
    </span>
  )
}

/** "Icon Name" for plain-text places (menus, options, titles). */
export function wsTitle(ws: Pick<Workstream, 'icon' | 'name'>): string {
  return ws.icon ? `${ws.icon} ${ws.name}` : ws.name
}

/** Any emoji icon with a picker: shows the icon (or a faint face) and calls onPick (null = remove). */
export function EmojiIconButton({ value, onPick, label, size = 'md' }: { value: string | null | undefined; onPick: (emoji: string | null) => void; label: string; size?: 'sm' | 'md' | 'lg' }) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null)
  const set = (e: string | null) => {
    onPick(e)
    setAnchor(null)
  }
  return (
    <>
      <button
        type="button"
        className={`wsiconbtn wsiconbtn--${size} ${value ? '' : 'is-empty'}`}
        title={value ? 'Change the icon' : 'Add an icon'}
        aria-label={value ? `Change icon of ${label}` : `Add an icon to ${label}`}
        onClick={(e) => {
          e.stopPropagation()
          setAnchor(anchor ? null : e.currentTarget.getBoundingClientRect())
        }}
      >
        {value || '☺︎'}
      </button>
      {anchor && (
        <Popover anchor={anchor} onClose={() => setAnchor(null)}>
          <EmojiGrid
            onPick={(e) => set(e)}
            extra={
              value ? (
                <button type="button" className="emoji__clear" onClick={() => set(null)}>
                  Remove icon
                </button>
              ) : null
            }
          />
        </Popover>
      )}
    </>
  )
}

/** Button that shows the icon (or ＋) and opens the picker to change it. */
export function WsIconButton({ ws, size = 'md' }: { ws: Workstream; size?: 'sm' | 'md' | 'lg' }) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null)
  const set = (icon: string | null) => {
    store.patch('workstreams', ws.id, { icon }, icon ? 'Set workstream icon' : 'Removed workstream icon')
    setAnchor(null)
  }
  return (
    <>
      <button
        type="button"
        className={`wsiconbtn wsiconbtn--${size} ${ws.icon ? '' : 'is-empty'}`}
        title={ws.icon ? 'Change the icon' : 'Add an icon'}
        aria-label={ws.icon ? `Change icon of ${ws.name}` : `Add an icon to ${ws.name}`}
        onClick={(e) => {
          e.stopPropagation()
          setAnchor(anchor ? null : e.currentTarget.getBoundingClientRect())
        }}
      >
        {ws.icon || '☺︎'}
      </button>
      {anchor && (
        <Popover anchor={anchor} onClose={() => setAnchor(null)}>
          <EmojiGrid
            onPick={(e) => set(e)}
            extra={
              ws.icon ? (
                <button type="button" className="emoji__clear" onClick={() => set(null)}>
                  Remove icon
                </button>
              ) : null
            }
          />
        </Popover>
      )}
    </>
  )
}

// ---- emoji in any text box ---------------------------------------------------

const TEXT_TYPES = new Set(['text', 'search', ''])
function isTextField(el: Element | null): el is HTMLInputElement | HTMLTextAreaElement {
  if (!el) return false
  if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled
  if (el instanceof HTMLInputElement) return TEXT_TYPES.has(el.type) && !el.readOnly && !el.disabled && !el.closest('.emoji')
  return false
}

/** Put text at the cursor in a React-controlled field, as if typed. */
export function insertAtCursor(el: HTMLInputElement | HTMLTextAreaElement, text: string) {
  const start = el.selectionStart ?? el.value.length
  const end = el.selectionEnd ?? el.value.length
  const next = el.value.slice(0, start) + text + el.value.slice(end)
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, next)
  el.dispatchEvent(new Event('input', { bubbles: true }))
  const caret = start + text.length
  try {
    el.setSelectionRange(caret, caret)
  } catch {
    /* some inputs refuse a selection */
  }
}

/**
 * While a text box has the focus, a small 😊 sits at its right edge; it opens
 * the picker and drops the emoji at the cursor. The focus never leaves the
 * box, so nothing you are editing is closed or saved early.
 */
export function EmojiAssist() {
  const [field, setField] = useState<HTMLInputElement | HTMLTextAreaElement | null>(null)
  const [rect, setRect] = useState<DOMRect | null>(null)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const onIn = (e: FocusEvent) => {
      const t = e.target as Element
      if (isTextField(t) && t.offsetWidth >= 90) {
        setField(t)
        setRect(t.getBoundingClientRect())
      }
    }
    const onOut = () => {
      // Let a click inside the picker keep things open (it keeps the focus).
      setTimeout(() => {
        const a = document.activeElement
        if (!isTextField(a) || (a as HTMLElement).offsetWidth < 90) {
          setField(null)
          setOpen(false)
        }
      }, 0)
    }
    document.addEventListener('focusin', onIn)
    document.addEventListener('focusout', onOut)
    return () => {
      document.removeEventListener('focusin', onIn)
      document.removeEventListener('focusout', onOut)
    }
  }, [])

  // Follow the box as the page scrolls or resizes.
  useEffect(() => {
    if (!field) return
    const move = () => {
      if (!field.isConnected) {
        setField(null)
        setOpen(false)
        return
      }
      setRect(field.getBoundingClientRect())
    }
    window.addEventListener('scroll', move, true)
    window.addEventListener('resize', move)
    const t = setInterval(move, 400)
    return () => {
      window.removeEventListener('scroll', move, true)
      window.removeEventListener('resize', move)
      clearInterval(t)
    }
  }, [field])

  if (!field || !rect || rect.width === 0) return null
  const isArea = field instanceof HTMLTextAreaElement
  const size = 22
  const left = rect.right - size - 6
  const top = isArea ? rect.top + 6 : rect.top + (rect.height - size) / 2
  return createPortal(
    <>
      <button
        type="button"
        className={`emoji-assist ${open ? 'is-on' : ''}`}
        style={{ left, top, width: size, height: size }}
        aria-label="Insert an emoji"
        title="Insert an emoji"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen((o) => !o)}
      >
        😊
      </button>
      {open && (
        <Popover anchor={new DOMRect(Math.max(8, rect.right - 300), rect.top, 0, rect.height)} onClose={() => setOpen(false)}>
          <EmojiGrid
            keepFocus
            onPick={(e) => {
              if (field.isConnected) insertAtCursor(field, e)
            }}
          />
        </Popover>
      )}
    </>,
    document.body,
  )
}
