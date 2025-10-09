// =============================================
// components/ChatHero.tsx – Chat UI, jetzt mit Kenny-Agent (useAgent)
// - UI bleibt: Intro, Nudge, Ghost-Reveal, Reset
// - send(): ruft useAgent().run(prompt) statt /api/assistant
// - summary erscheint in der Bubble; Kommandos werden vom AgentProvider dispatcht
// =============================================
'use client'

import React, { useEffect, useRef, useState } from 'react'
import { useAgent } from '@/components/AgentProvider'

const APPEAR_DELAY = 150        // ms: sanftes Einblenden der Card
const FAKE_BUFFER_MS = 3000     // ms: Heartbeat-Buffer
const OPEN_TRANSITION_MS = 700  // ms: sanftes Öffnen

// Typing settings
const TYPE_SPEED_MS = 22        // ms pro Zeichen
const TYPE_START_DELAY = 600    // ms nach dem Öffnen, bevor Tippstart

// Nudge
const NUDGE_DELAY_MS = 8000     // ms: nach Inaktivität dezente Vorschläge

// Session keys
const INTRO_SEEN_KEY = 'cp_intro_shown_v1'
const SESSION_ID_KEY = 'cp_session_id_v2'
const CHAT_MEMORY_PREFIX = 'cp_chat_memory_v2' // neu benannt, um Altzustände zu entkoppeln

function TypingDots() {
  return (
    <div className="flex items-center gap-1">
      <span className="inline-block h-2 w-2 animate-bounce rounded-full bg-white/60 [animation-delay:-0.2s]" />
      <span className="inline-block h-2 w-2 animate-bounce rounded-full bg-white/70 [animation-delay:-0.1s]" />
      <span className="inline-block h-2 w-2 animate-bounce rounded-full bg-white" />
    </div>
  )
}

function Typewriter({
  text,
  speed = TYPE_SPEED_MS,
  startDelay = 0,
  className = '',
  onDone,
}: {
  text: string
  speed?: number
  startDelay?: number
  className?: string
  onDone?: () => void
}) {
  const [out, setOut] = useState('')
  useEffect(() => {
    let i = 0
    let interval: any
    const starter = setTimeout(() => {
      interval = setInterval(() => {
        i += 1
        setOut(text.slice(0, i))
        if (i >= text.length) {
          clearInterval(interval)
          onDone?.()
        }
      }, speed)
    }, startDelay)
    return () => { clearTimeout(starter); clearInterval(interval) }
  }, [text, speed, startDelay, onDone])
  return <div className={className + ' transition-all duration-300 ease-out'}>{out}</div>
}

export type Msg = { role: 'user' | 'assistant'; content: string }

export default function ChatHero() {
  const { run } = useAgent()

  const rootRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const messagesEndRef = useRef<HTMLDivElement | null>(null)
  const typewriterTimerRef = useRef<number | null>(null)
  const typewriterTargetRef = useRef<string>('') // fix: track current typewriter target
  const typewriterIndexRef = useRef(0)

  const [mounted, setMounted] = useState(false)
  const [loading, setLoading] = useState(true)
  const [typed1Done, setTyped1Done] = useState(false)

  // conversation state (UI zeigt nur letzte Assistant-Antwort)
  const [history, setHistory] = useState<Msg[]>([])
  const [pendingUser, setPendingUser] = useState<string>('')
  const [assistantStream, setAssistantStream] = useState<string>('') // hier kein echtes Streaming mehr
  const [isStreaming, setIsStreaming] = useState(false)

  // reveal-on-hover
  const [ghostAnswer, setGhostAnswer] = useState<string>('')
  const [displayedAnswer, setDisplayedAnswer] = useState<string>('') // fix: typed output
  const [isTypingAnswer, setIsTypingAnswer] = useState(false)

  // nudge timer
  const [nudgeVisible, setNudgeVisible] = useState(false)
  const nudgeTimer = useRef<any>(null)
  const queueNudge = () => {
    if (nudgeTimer.current) clearTimeout(nudgeTimer.current)
    nudgeTimer.current = setTimeout(() => setNudgeVisible(true), NUDGE_DELAY_MS)
  }
  const cancelNudge = () => {
    if (nudgeTimer.current) clearTimeout(nudgeTimer.current)
    setNudgeVisible(false)
  }

  // Intro-Visibility wird nach Memory-Load entschieden (SSR-safe)
  const [introVisible, setIntroVisible] = useState(false)

  // ----- sessionId + persistente letzte Antwort laden + Intro-Entscheidung -----
  const [sessionId, setSessionId] = useState<string>('')
  useEffect(() => {
    let cancelled = false
    try {
      let id = sessionStorage.getItem(SESSION_ID_KEY)
      if (!id) {
        id = self.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2)
        sessionStorage.setItem(SESSION_ID_KEY, id)
      }
      if (!cancelled) setSessionId(id)

      // Memory laden
      let hasMem = false
      const raw = sessionStorage.getItem(CHAT_MEMORY_PREFIX + id)
      if (raw) {
        const saved = JSON.parse(raw) as { lastAssistant?: string; lastUser?: string }
        if (saved.lastAssistant && !cancelled) {
          setHistory([{ role: 'assistant', content: saved.lastAssistant }])
          setDisplayedAnswer(saved.lastAssistant)
          hasMem = true
        }
      }

      // Intro nur zeigen, wenn keine gespeicherte Antwort vorhanden und noch nicht gesehen
      if (!hasMem) {
        const seen = sessionStorage.getItem(INTRO_SEEN_KEY)
        if (!seen) {
          if (!cancelled) setIntroVisible(true)
          sessionStorage.setItem(INTRO_SEEN_KEY, '1')
        }
      }
    } catch (error) {
      console.warn('[ChatHero] Session setup failed:', error)
    }
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    const t1 = setTimeout(() => setMounted(true), APPEAR_DELAY)
    const t2 = setTimeout(() => setLoading(false), FAKE_BUFFER_MS)
    return () => { clearTimeout(t1); clearTimeout(t2) }
  }, [])

  useEffect(() => {
    return () => {
      stopTypewriter()
    }
  }, [])

  // Nudge scheduling
  useEffect(() => {
    if (!loading && !isStreaming && !introVisible && !pendingUser) {
      queueNudge()
    } else {
      cancelNudge()
    }
    return cancelNudge
  }, [loading, isStreaming, introVisible, pendingUser, history])

  useEffect(() => {
    if (isTypingAnswer) return
    if (!history.length) {
      setDisplayedAnswer('')
      return
    }
    const latest = history[history.length - 1].content
    setDisplayedAnswer(prev => (prev || latest))
  }, [history, isTypingAnswer])

  useEffect(() => {
    if (pendingUser || isStreaming || assistantStream) {
      scrollToEnd()
    }
  }, [pendingUser, isStreaming, assistantStream])

  useEffect(() => {
    if (history.length) {
      scrollToEnd()
    }
  }, [history.length])

  const intro =
    "Hi, ich bin Kenny. Lade eine CSV/XLSX hoch – ich helfe beim Mapping, ABC & EOQ und zeige dir schnelle Hebel für Service & Kapital."

  // persist letzte Antwort in sessionStorage
  function persistLastAnswer(lastAssistant: string, lastUser?: string) {
    try {
      if (!sessionId) return
      const payload = { lastAssistant, lastUser }
      sessionStorage.setItem(CHAT_MEMORY_PREFIX + sessionId, JSON.stringify(payload))
    } catch (error) {
      console.warn('[ChatHero] Persist failed:', error)
    }
  }

  const stopTypewriter = () => {
    if (typewriterTimerRef.current != null) {
      window.clearTimeout(typewriterTimerRef.current)
      typewriterTimerRef.current = null
    }
    typewriterTargetRef.current = ''
    typewriterIndexRef.current = 0
  }

  const animateAnswer = (text: string) => {
    if (text.length <= 160) {
      stopTypewriter()
      setDisplayedAnswer(text)
      setIsTypingAnswer(false)
      return
    }

    stopTypewriter()
    typewriterTargetRef.current = text
    typewriterIndexRef.current = 0
    setDisplayedAnswer('')
    setIsTypingAnswer(true)

    const tick = () => {
      const target = typewriterTargetRef.current
      if (!target) {
        setIsTypingAnswer(false)
        return
      }
      typewriterIndexRef.current = Math.min(target.length, typewriterIndexRef.current + 3)
      const slice = target.slice(0, typewriterIndexRef.current)
      setDisplayedAnswer(slice)
      if (slice.length >= target.length) {
        stopTypewriter()
        setIsTypingAnswer(false)
        return
      }
      typewriterTimerRef.current = window.setTimeout(tick, 18)
    }

    typewriterTimerRef.current = window.setTimeout(tick, 18)
  }

  const scrollToEnd = () => {
    requestAnimationFrame(() => {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
    })
  }

  async function send() {
    if (!inputRef.current) return
    const text = inputRef.current.value.trim()
    if (!text || isStreaming) return
    cancelNudge()
    stopTypewriter()
    setPendingUser(text)
    inputRef.current.value = ''

    // previous assistant answer for ghost
    const lastAssistant = [...history].reverse().find((m) => m.role === 'assistant')?.content || ''

    try {
      setIsStreaming(true)
      setAssistantStream('')

      // 👉 neuer Weg: Agent aufrufen (kontextreich); Commands werden automatisch gebridged
      const res = await run(text, { sessionId })
      const summary = res?.summary?.trim()
      const reply = summary && summary.length > 0
        ? summary
        : 'Okay – ich habe deine Anfrage ausgeführt bzw. vorbereitet.'

      // Single-Answer-Mode: nur letzte Antwort behalten
      setGhostAnswer(lastAssistant)
      setHistory([{ role: 'assistant', content: reply }])
      setAssistantStream('')
      persistLastAnswer(reply, text)
      animateAnswer(reply)
      scrollToEnd()
    } catch (error) { // fix: log and handle gracefully
      const msg = 'Sorry — Kenny ist gerade nicht erreichbar.'
      setAssistantStream(msg)
      setHistory([{ role: 'assistant', content: msg }])
      persistLastAnswer(msg)
      setDisplayedAnswer(msg)
      console.warn('[ChatHero] send failed:', error)
    } finally {
      setIsStreaming(false)
      setPendingUser('')
      queueNudge()
      scrollToEnd()
    }
  }

  const applySuggestion = (text: string) => {
    if (!inputRef.current || isStreaming) return
    inputRef.current.value = text
    send()
  }

  // Reset chat
  const resetChat = () => {
    try {
      sessionStorage.removeItem(INTRO_SEEN_KEY)
      if (sessionId) sessionStorage.removeItem(CHAT_MEMORY_PREFIX + sessionId)
      const newId = self.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2)
      sessionStorage.setItem(SESSION_ID_KEY, newId)
      setSessionId(newId)
    } catch {}
    setHistory([])
    setAssistantStream('')
    stopTypewriter()
    setDisplayedAnswer('')
    setPendingUser('')
    setGhostAnswer('')
    setTyped1Done(false)
    setIntroVisible(true)
    cancelNudge()
    requestAnimationFrame(() => {
      rootRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }

  return (
    <div
      ref={rootRef}
      className={[
        'w-full max-w-3xl rounded-3xl',
        'border border-white/10 bg-white/[0.06] backdrop-blur-xl',
        'shadow-[0_20px_60px_rgba(0,0,0,0.45)] transition-all duration-700 ease-out',
        mounted ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2',
      ].join(' ')}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-3 px-5 pt-5">
        <div className="flex items-center gap-3">
          <div className="relative h-7 w-7">
            <span className="absolute inset-0 rounded-full bg-[#8B5CF6]/30 blur-md" />
            <span className="relative block h-7 w-7 rounded-full bg-gradient-to-br from-[#8B5CF6] to-[#7C3AED]" />
          </div>
          <div>
            <div className="text-sm font-medium">ChainPilot Assistant</div>
            <div className="text-xs text-white/50">Kenny</div>
          </div>
        </div>
        {/* Reset bleibt funktional identisch (nur Style) */}
        <button
          type="button"
          onClick={resetChat}
          className="rounded-xl border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs text-white/70 hover:text-white hover:border-[#8B5CF6]/40 hover:bg-white/[0.08] transition"
          title="Reset chat"
        >
          Reset
        </button>
      </div>

      {/* Messages Container (fixe Höhe bleibt) */}
      <div className="px-5 pb-4 pt-4">
        <div className="relative h-[420px] overflow-hidden rounded-2xl bg-black/40 ring-1 ring-white/10">
          {/* Loader-Layer (Heartbeat) */}
          <div
            className={[
              'absolute inset-0 flex flex-col items-center justify-center transition-all ease-out',
              `duration-[${OPEN_TRANSITION_MS}ms]`,
              loading ? 'opacity-100 scale-100' : 'opacity-0 scale-95 pointer-events-none',
            ].join(' ')}
          >
            <div className="relative h-16 w-16">
              <div className="absolute -inset-8 rounded-full bg-[#8B5CF6]/12 blur-2xl" />
              <div className="absolute inset-0 rounded-full bg-[#8B5CF6]/25 animate-ping [animation-duration:1800ms]" />
              <div className="absolute inset-2 rounded-full ring-2 ring-[#8B5CF6]/40 animate-pulse [animation-duration:1200ms]" />
              <div className="absolute left-1/2 top-1/2 h-6 w-6 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#8B5CF6] shadow-[0_0_50px_rgba(139,92,246,0.9)]" />
            </div>
            <div className="mt-4 text-sm text-white/70">Connecting<span className="ml-1 animate-pulse">…</span></div>
          </div>

          {/* Chat-Layer */}
          <div
            className={[
              'absolute inset-0 transition-all ease-out',
              `duration-[${OPEN_TRANSITION_MS}ms]`,
              loading ? 'opacity-0 translate-y-2 scale-[0.98] blur-[1px]' : 'opacity-100 translate-y-0 scale-100 blur-0',
            ].join(' ')}
          >
            {/* Ghost answer – nur auf Hover sichtbar */}
            {ghostAnswer ? (
              <div className="pointer-events-none absolute inset-0 p-4 opacity-0 transition-opacity duration-300 ease-out group-hover:opacity-30">
                <div className="max-w-[85%] rounded-2xl bg-white/5 p-4 text-[15px] text-white/60">
                  {ghostAnswer}
                </div>
              </div>
            ) : null}

            <div className="relative p-4 space-y-3 group">
              {/* Initial assistant intro (typewriter) – nur 1x pro Session */}
              {introVisible && (
                <div className="max-w-[85%] rounded-2xl bg-gradient-to-br from-[#8B5CF6]/25 to-[#7C3AED]/15 p-4 text-[15px] leading-relaxed text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]">
                  {!typed1Done && (
                    <div className="mb-1 text-white/70">
                      <TypingDots />
                    </div>
                  )}
                  <Typewriter
                    text={intro}
                    startDelay={TYPE_START_DELAY}
                    speed={TYPE_SPEED_MS}
                    onDone={() => { setTyped1Done(true); setHistory([{ role: 'assistant', content: intro }]); setIntroVisible(false) }}
                  />
                </div>
              )}

              {/* User message (live) */}
              {pendingUser ? (
                <div className="ml-auto max-w-[75%] rounded-2xl bg-white/[0.06] p-4 text-[15px] text-white/90 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]">
                  {pendingUser}
                </div>
              ) : null}

              {/* „Streaming“ Bubble – zeigt aktuell den Summary-Text, falls gesetzt */}
              {isStreaming || assistantStream ? (
                <div className="max-w-[85%] rounded-2xl bg-gradient-to-br from-[#8B5CF6]/25 to-[#7C3AED]/15 p-4 text-[15px] leading-relaxed text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]">
                  {assistantStream || <TypingDots />}
                </div>
              ) : null}

              {/* Nur letzte Assistant-Antwort anzeigen */}
              {history.length > 0 ? (
                <div className="max-w-[85%] rounded-2xl bg-white/5 p-4 text-[15px] text-white/90 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]">
                  {isTypingAnswer ? displayedAnswer : (displayedAnswer || history[history.length - 1].content)}
                </div>
              ) : null}
              <div ref={messagesEndRef} />
            </div>
          </div>
        </div>
      </div>

      {/* Input Row */}
      <div
        className={[
          'flex items-center gap-3 px-5 pb-3 transition-opacity ease-out',
          `duration-[${OPEN_TRANSITION_MS}ms]`,
          loading ? 'opacity-0 pointer-events-none' : 'opacity-100',
        ].join(' ')}
      >
        <div className="flex-1">
          <input
            ref={inputRef}
            type="text"
            placeholder={loading ? 'Connecting…' : 'Ask anything…'}
            disabled={loading || isStreaming}
            onChange={cancelNudge}
            className={[
              'w-full rounded-2xl bg-black px-4 py-3 text-[15px] text-white outline-none',
              'ring-1 ring-white/10 focus:ring-2 focus:ring-[#8B5CF6]/40 placeholder-white/30',
              (loading || isStreaming) ? 'opacity-70 cursor-not-allowed' : '',
            ].join(' ')}
            onKeyDown={(e) => { if (e.key === 'Enter') send() }}
          />
        </div>
        <button
          type="button"
          onClick={send}
          disabled={loading || isStreaming}
          className={[
            'rounded-2xl px-5 py-3 text-sm font-medium text-white transition active:scale-[0.98]',
            (loading || isStreaming)
              ? 'bg-white/10 cursor-not-allowed'
              : 'bg-gradient-to-br from-[#8B5CF6] to-[#7C3AED] shadow-[0_8px_30px_rgba(139,92,246,0.4)]',
          ].join(' ')}
        >
          {isStreaming ? '···' : 'Send'}
        </button>
      </div>

      {/* Nudge: dezente Vorschläge nach Inaktivität */}
      {nudgeVisible && !loading && !isStreaming && !pendingUser ? (
        <div className="px-5 pb-3">
          <div className="flex flex-wrap items-center gap-2 text-[12px] text-white/50">
            <span className="mr-1">Suggestions:</span>
            <button onClick={() => applySuggestion('Zeig mir die 5 Artikel mit der größten Bestandsreichweite')} className="rounded-xl bg-white/5 px-3 py-1.5 text-white/80 hover:bg-white/10 hover:text-white transition">Excess stock</button>
            <button onClick={() => applySuggestion('Berechne EOQ und ROP für A-Artikel und zeige Bestellvorschläge')} className="rounded-xl bg-white/5 px-3 py-1.5 text-white/80 hover:bg-white/10 hover:text-white transition">EOQ & ROP</button>
            <button onClick={() => applySuggestion('Finde SKUs mit niedriger Coverage und hohem ACV-Anteil')} className="rounded-xl bg-white/5 px-3 py-1.5 text-white/80 hover:bg-white/10 hover:text-white transition">Low coverage</button>
          </div>
        </div>
      ) : null}

      {/* Reset (Position unverändert funktionsgleich) */}
      <div className="px-5 pb-6 flex justify-end">
        <button
          type="button"
          onClick={resetChat}
          className="rounded-xl border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs text-white/70 hover:text-white hover:border-[#8B5CF6]/40 hover:bg-white/[0.08] transition"
          title="Reset chat"
        >
          Reset chat
        </button>
      </div>
    </div>
  )
}
