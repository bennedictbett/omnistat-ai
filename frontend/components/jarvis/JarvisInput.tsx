'use client'

import { useEffect, useRef, useState } from 'react'
import {
  Brain, Send, Loader2, Mic, Square, User, Paperclip, Database, Sparkles, FileUp, ArrowUpRight, Plus, X, FolderOpen, FileSpreadsheet,
} from 'lucide-react'
import RAnalysisPanel from '@/components/jarvis/RAnalysisPanel'
import { formatNumber, loadUploadedData, RApiError, RTestCatalog, fetchRTests, UploadedData } from '@/lib/rApi'
import { ApiError, UploadResult } from '@/lib/api'
import {
  ChatTurn, chatWithJarvis, DescriptiveRow, JarvisAction, runDescriptives, setShareColumns, shareColumnsEnabled,
} from '@/lib/jarvisChat'
import { matchCommands, suggestStarters, TOOLS, ToolId, uploadAndAudit } from '@/lib/workspace'
import { formatClock, joinText, MAX_SECONDS } from '@/lib/voiceInput'
import { useVoiceInput } from './useVoiceInput'

type Card =
  | { kind: 'analysis'; test: string; mapping: Record<string, string>; autoReview: boolean; key: number }
  | { kind: 'descriptive'; columns: string[]; key: number }
  | { kind: 'upload'; fileName: string; rows: number; columns: number; missingColumns: number | null; key: number }

interface Message extends ChatTurn {
  action?: JarvisAction | null
  problem?: string | null
  /** Why the proposed action could not be opened, e.g. an unsupported test */
  cardError?: string
  error?: boolean
  /** Shown in the conversation but not sent to Jarvis (uploads, opened tools, local errors). */
  local?: boolean
  /** File name sent together with this message */
  attachment?: string
  card?: Card
}

interface Props {
  /** Active dataset, used for the dataset chip and starter suggestions */
  dataset?: UploadResult | null
  source?: string | null
  onOpenTool?: (tool: ToolId) => void
  /** Makes an uploaded file the active dataset; throws if browser storage rejects it */
  onDatasetLoaded?: (data: UploadResult, fileName: string) => void
}

const ACCEPT = '.csv,.xlsx,.xls,.sav,.zsav,.dta'

function formatBytes(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : bytes < 1024 ** 2 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`
}

const errorText = (e: unknown, fallback: string) =>
  e instanceof ApiError || e instanceof RApiError ? e.message : fallback

function greeting(): string {
  const hour = new Date().getHours()
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
}

export default function JarvisInput({ dataset = null, source = null, onOpenTool, onDatasetLoaded }: Props) {
  const [query, setQuery] = useState('')
  const [messages, setMessages] = useState<Message[]>([])
  const [loading, setLoading] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [attachment, setAttachment] = useState<File | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [shareColumns, setShare] = useState(true)
  const [catalog, setCatalog] = useState<RTestCatalog | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const endRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const keyRef = useRef(0)
  const busy = loading || uploading
  const commands = onOpenTool ? matchCommands(query) : []

  useEffect(() => { setShare(shareColumnsEnabled()) }, [])
  useEffect(() => {
    if (!menuOpen) return
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !menuRef.current?.contains(e.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', close)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close) }
  }, [menuOpen])
  useEffect(() => { endRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'end' }) }, [messages.length, loading])

  // Dictation fills the box; the person reads it and presses Send themselves.
  const voice = useVoiceInput((text) => {
    setQuery((q) => joinText(q, text))
    inputRef.current?.focus()
  })
  const recording = voice.state === 'recording'
  const transcribing = voice.state === 'transcribing'

  const addLocal = (message: Omit<Message, 'role' | 'local'>) =>
    setMessages((m) => [...m, { role: 'assistant', local: true, ...message }])

  const openTool = (tool: ToolId) => {
    if (!onOpenTool) return
    onOpenTool(tool)
    setQuery('')
  }

  const analysisCard = async (test: string, mapping: Record<string, string>, autoReview: boolean): Promise<Card | string> => {
    try {
      const tests = catalog ?? await fetchRTests()
      setCatalog(tests)
      if (!tests[test]) return `"${test}" is not available in the uploaded-data workflow yet. Use the Test Wizard. No analysis was run.`
      return { kind: 'analysis', test, mapping, autoReview, key: ++keyRef.current }
    } catch (e) {
      return errorText(e, 'Could not load available analyses. Check the API connection. No analysis was run.')
    }
  }

  const cardFor = async (action: JarvisAction | null): Promise<Card | string | null> => {
    if (!action || action.type === 'choose_test') return null
    if (action.type === 'open_tool') {
      if (!onOpenTool) return 'Tools can only be opened from the full workspace.'
      onOpenTool(action.tool)
      return null
    }
    if (action.type === 'descriptive') return { kind: 'descriptive', columns: action.columns, key: ++keyRef.current }
    return analysisCard(action.test, action.variables, Object.keys(action.variables).length > 0)
  }

  const chooseTest = async (test: string, title: string) => {
    const card = await analysisCard(test, {}, false)
    if (typeof card === 'string') addLocal({ content: card, error: true })
    else addLocal({ content: `Opened ${title}. Choose the columns, then review and run it.`, card })
  }

  /** Uploads a file and makes it the active dataset; returns false (after showing why) if it failed. */
  const loadFile = async (file: File): Promise<boolean> => {
    try {
      const data = await uploadAndAudit(file)
      try {
        onDatasetLoaded?.(data, file.name)
      } catch {
        throw new ApiError('The file was read, but this browser could not store it (storage may be full). Your previous dataset remains active.')
      }
      const missingColumns = data.audit ? data.audit.columns.filter((c) => c.missing_count > 0).length : null
      addLocal({
        content: `Loaded ${file.name}.`,
        card: { kind: 'upload', fileName: file.name, rows: data.rows, columns: data.columns.length, missingColumns, key: ++keyRef.current },
      })
      return true
    } catch (e) {
      addLocal({ content: errorText(e, 'Could not upload this file. Check it is a CSV, Excel, SPSS or Stata file and try again.'), error: true })
      return false
    }
  }

  const askJarvis = async (history: Message[]) => {
    let data: UploadedData | null = null
    try {
      data = loadUploadedData()
    } catch (e) {
      addLocal({ content: errorText(e, 'Could not read the uploaded data. Upload your file again.'), error: true })
    }
    setLoading(true)
    try {
      const reply = await chatWithJarvis(
        history.filter((m) => !m.error && !m.local).map(({ role, content }) => ({ role, content })), data, shareColumns,
      )
      const card = await cardFor(reply.action)
      setMessages((m) => [...m, {
        role: 'assistant', content: reply.reply, action: reply.action,
        problem: reply.action_problem,
        cardError: typeof card === 'string' ? card : undefined,
        card: card && typeof card !== 'string' ? card : undefined,
      }])
    } catch (e) {
      setMessages((m) => [...m, { role: 'assistant', content: errorText(e, 'Jarvis could not answer. Please try again.'), error: true }])
    } finally {
      setLoading(false)
    }
  }

  /** Sends the typed message and any attached file together, like ChatGPT: the file loads first, then Jarvis answers. */
  const send = async (raw: string) => {
    const text = raw.trim()
    const file = attachment
    if ((!text && !file) || busy) return
    if (!file && onOpenTool && text.startsWith('/')) {
      const [first] = matchCommands(text)
      if (first) runCommand(first.id)
      return
    }
    const userMessage: Message = { role: 'user', content: text, attachment: file?.name, local: !text }
    const history = [...messages, userMessage]
    setMessages(history)
    setQuery('')
    setAttachment(null)
    if (file) {
      setUploading(true)
      const loaded = await loadFile(file)
      setUploading(false)
      if (!loaded) {
        // The question was about this file, so don't ask Jarvis without it; give the text back to edit or resend.
        setMessages((m) => m.map((x) => (x === userMessage ? { ...x, local: true } : x)))
        if (text) setQuery(text)
        inputRef.current?.focus()
        return
      }
    }
    if (text) await askJarvis(history)
    inputRef.current?.focus()
  }

  const attach = (file: File | undefined) => {
    if (!file || !onDatasetLoaded) return
    setAttachment(file)
    setMenuOpen(false)
    inputRef.current?.focus()
  }

  const runCommand = (tool: ToolId) => {
    setQuery('')
    if (tool === 'upload' && onDatasetLoaded) fileRef.current?.click()
    else openTool(tool)
  }

  const starters = suggestStarters(dataset)

  return (
    <div
      className="relative flex h-full flex-col"
      onDragOver={(e) => { if (onDatasetLoaded && e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true) } }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false) }}
      onDrop={(e) => {
        if (!onDatasetLoaded) return
        e.preventDefault()
        setDragging(false)
        const file = e.dataTransfer.files[0]
        attach(file)
      }}
    >
      {dragging && (
        <div className="pointer-events-none absolute inset-2 z-20 flex items-center justify-center rounded-2xl border-2 border-dashed border-emerald-400/60 bg-gray-950/80">
          <p className="flex items-center gap-2 text-emerald-300"><FileUp size={20} /> Drop to attach this dataset</p>
        </div>
      )}

      <div className="flex-1 overflow-y-auto px-4">
        <div className="mx-auto max-w-3xl space-y-5 py-6">
          {messages.length === 0 ? (
            <section aria-label="Welcome" className="relative overflow-hidden rounded-3xl border border-gray-800 px-6 py-12 text-center">
              <div aria-hidden className="pointer-events-none absolute inset-0 opacity-60"
                style={{ background: 'radial-gradient(60% 50% at 20% 10%, rgba(16,185,129,0.18), transparent 70%), radial-gradient(50% 50% at 90% 30%, rgba(59,130,246,0.14), transparent 70%)' }} />
              <div className="relative space-y-4">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-emerald-500/30 bg-emerald-500/10">
                  <Brain size={24} className="text-emerald-400" />
                </div>
                <h2 className="text-2xl font-semibold text-white">{greeting()}. What shall we analyse?</h2>
                <p className="text-sm text-gray-400">
                  {dataset
                    ? `Jarvis is ready with ${source ?? 'your dataset'}. Ask a question, or pick a suggestion.`
                    : 'Attach a CSV, Excel, SPSS or Stata file, or just ask a statistics question.'}
                </p>
                <div className="flex flex-wrap justify-center gap-2 pt-2">
                  {starters.map((s) => (
                    <button key={s} onClick={() => void send(s)} disabled={busy}
                      className="flex items-center gap-1.5 rounded-full border border-gray-700 bg-gray-900/80 px-3 py-1.5 text-xs text-gray-300 hover:border-emerald-500/40 hover:text-white disabled:opacity-50">
                      <Sparkles size={12} className="text-emerald-400" /> {s}
                    </button>
                  ))}
                </div>
                {onOpenTool && <p className="text-xs text-gray-600">Tip: type <kbd className="rounded bg-gray-800 px-1">/</kbd> to open a tool, like /chart or /map.</p>}
              </div>
            </section>
          ) : (
            <ol aria-label="Conversation" className="space-y-4">
              {messages.map((m, i) => (
                <li key={i} className="space-y-3">
                  <div className={`flex gap-3 ${m.role === 'user' ? 'justify-end' : ''}`}>
                    {m.role === 'assistant' && <Brain size={16} className="mt-1 shrink-0 text-emerald-400" aria-hidden />}
                    <div className={`max-w-[85%] rounded-2xl px-4 py-2 text-sm space-y-2 ${
                      m.role === 'user' ? 'bg-emerald-500/10 text-white'
                        : m.error ? 'bg-red-500/5 border border-red-500/20 text-red-400' : 'bg-gray-900 border border-gray-800 text-gray-200'
                    }`}>
                      {m.attachment && (
                        <span className="inline-flex items-center gap-1.5 rounded-lg bg-gray-900/60 px-2 py-1 text-xs text-emerald-200">
                          <FileSpreadsheet size={14} /> {m.attachment}
                        </span>
                      )}
                      {m.content && <p role={m.error ? 'alert' : undefined} className="whitespace-pre-wrap">{m.content}</p>}
                      {m.problem && <p className="text-xs text-yellow-400">{m.problem}</p>}
                      {m.cardError && <p role="alert" className="text-xs text-red-400">{m.cardError}</p>}
                      {m.action?.type === 'choose_test' && (
                        <div className="flex flex-wrap gap-2">
                          {m.action.options.map((o) => (
                            <button key={o.test} onClick={() => void chooseTest(o.test, o.title)} title={o.reason}
                              className="rounded-full border border-emerald-500/30 px-3 py-1 text-xs text-emerald-300 hover:bg-emerald-500/10">
                              {o.title}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    {m.role === 'user' && <User size={16} className="mt-1 shrink-0 text-gray-500" aria-hidden />}
                  </div>
                  {m.card && <MessageCard card={m.card} catalog={catalog} onOpenTool={onOpenTool} />}
                </li>
              ))}
              {(loading || uploading) && (
                <li className="flex items-center gap-2 text-sm text-gray-500">
                  <Loader2 size={14} className="animate-spin" /> {uploading ? 'Reading your file…' : 'Jarvis is thinking…'}
                </li>
              )}
            </ol>
          )}
          <div ref={endRef} />
        </div>
      </div>

      <div className="border-t border-gray-800 bg-gray-950/90 px-4 pb-4 pt-3">
        <div className="mx-auto max-w-3xl space-y-2">
          {commands.length > 0 && (
            <ul aria-label="Tools" className="overflow-hidden rounded-xl border border-gray-800 bg-gray-900">
              {commands.map((t) => (
                <li key={t.id}>
                  <button onClick={() => runCommand(t.id)} aria-label={`Open ${t.label}`}
                    className="flex w-full items-center justify-between px-4 py-2 text-left text-sm hover:bg-gray-800">
                    <span><span className="font-mono text-emerald-400">/{t.command}</span> <span className="text-gray-200">{t.label}</span></span>
                    <span className="text-xs text-gray-500">{t.hint}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="rounded-2xl border border-gray-800 bg-gray-900 focus-within:border-emerald-500/50">
            {attachment && (
              <div className="px-3 pt-3">
                <span aria-label={`Attached ${attachment.name}`}
                  className="inline-flex items-center gap-2 rounded-xl border border-gray-700 bg-gray-800 px-3 py-2 text-xs text-gray-200">
                  <FileSpreadsheet size={16} className="text-emerald-400" />
                  <span>
                    <span className="block max-w-[16rem] truncate font-medium">{attachment.name}</span>
                    <span className="text-gray-500">{formatBytes(attachment.size)} · loads when you send</span>
                  </span>
                  <button type="button" onClick={() => setAttachment(null)} aria-label={`Remove ${attachment.name}`}
                    className="rounded p-0.5 text-gray-400 hover:text-white"><X size={14} /></button>
                </span>
              </div>
            )}
            <textarea
              ref={inputRef}
              rows={1}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                e.target.style.height = 'auto'
                e.target.style.height = `${Math.min(e.target.scrollHeight, 200)}px`
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(query) }
                if (e.key === 'Escape') {
                  if (voice.state !== 'idle') voice.cancel()
                  else if (query.startsWith('/')) setQuery('')
                }
              }}
              placeholder={attachment ? 'Ask about this file, or just press send to load it' : 'Message Jarvis, e.g. run a one-way ANOVA of bp by site'}
              className="block w-full resize-none bg-transparent px-4 pb-1 pt-3 text-sm text-white placeholder-gray-600 focus:outline-none"
            />
            <div className="flex items-center gap-1 px-2 pb-2">
              {(onDatasetLoaded || onOpenTool) && (
                <div ref={menuRef} className="relative">
                  <button type="button" onClick={() => setMenuOpen((o) => !o)} disabled={busy} aria-label="Add a file or open a tool"
                    aria-haspopup="menu" aria-expanded={menuOpen}
                    className="rounded-lg p-2 text-gray-400 hover:bg-gray-800 hover:text-white disabled:opacity-50">
                    <Plus size={18} />
                  </button>
                  {menuOpen && (
                    <div role="menu" aria-label="Add" className="absolute bottom-11 left-0 z-30 w-72 overflow-hidden rounded-xl border border-gray-800 bg-gray-900 py-1 shadow-xl">
                      {onDatasetLoaded && (
                        <button role="menuitem" onClick={() => { setMenuOpen(false); fileRef.current?.click() }}
                          className="flex w-full items-center gap-3 px-4 py-2 text-left text-sm text-gray-200 hover:bg-gray-800">
                          <Paperclip size={16} className="shrink-0" /> <span className="whitespace-nowrap">Upload a file</span>
                          <span className="ml-auto whitespace-nowrap text-[11px] text-gray-500">CSV · Excel · SPSS · Stata</span>
                        </button>
                      )}
                      {onOpenTool && (
                        <>
                          <button role="menuitem" onClick={() => { setMenuOpen(false); openTool('projects') }}
                            className="flex w-full items-center gap-3 px-4 py-2 text-left text-sm text-gray-200 hover:bg-gray-800">
                            <FolderOpen size={16} /> Open a saved project
                          </button>
                          <p className="border-t border-gray-800 px-4 pb-1 pt-2 text-[11px] uppercase tracking-wider text-gray-600">Tools</p>
                          {TOOLS.filter((t) => t.id !== 'upload' && t.id !== 'projects').map((t) => (
                            <button key={t.id} role="menuitem" onClick={() => { setMenuOpen(false); openTool(t.id) }}
                              className="flex w-full items-center justify-between px-4 py-1.5 text-left text-sm text-gray-300 hover:bg-gray-800">
                              {t.label} <span className="font-mono text-[11px] text-gray-600">/{t.command}</span>
                            </button>
                          ))}
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
              {onDatasetLoaded && (
                <input ref={fileRef} type="file" accept={ACCEPT} className="hidden" data-testid="chat-file-input"
                  onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; attach(f) }} />
              )}
              {onOpenTool && dataset && (
                <button onClick={() => openTool('summary')} title="Open the data summary"
                  className="flex min-w-0 items-center gap-1.5 rounded-full px-2 py-1 text-xs text-gray-400 hover:bg-gray-800 hover:text-white">
                  <Database size={12} className="shrink-0" />
                  <span className="truncate">{source ?? 'Dataset'} · {dataset.rows} rows · {dataset.columns.length} columns</span>
                  <ArrowUpRight size={12} className="shrink-0" />
                </button>
              )}
              <div className="ml-auto flex items-center gap-1">
                {voice.supported && (
                  <button type="button" onClick={voice.toggle} disabled={transcribing}
                    aria-label={recording ? 'Stop recording' : 'Speak your question'} aria-pressed={recording}
                    title={recording ? 'Stop and write it down' : 'Speak your question'}
                    className={`rounded-lg p-2 transition-all disabled:opacity-60 ${recording ? 'bg-red-500/15 text-red-300' : 'text-gray-400 hover:text-white'}`}>
                    {transcribing ? <Loader2 size={18} className="animate-spin" /> : recording ? <Square size={18} /> : <Mic size={18} />}
                  </button>
                )}
                <button aria-label="Send" onClick={() => void send(query)} disabled={busy || (!query.trim() && !attachment)}
                  className="rounded-xl bg-emerald-500 p-2 hover:bg-emerald-400 disabled:bg-gray-700 disabled:cursor-not-allowed">
                  {busy ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-1 text-xs" aria-live="polite">
            {recording ? (
              <p className="text-red-300 flex items-center gap-2" data-testid="voice-status">
                <span className="w-2 h-2 rounded-full bg-red-400 animate-pulse" />
                Listening… {formatClock(voice.seconds)} of {formatClock(MAX_SECONDS)}. Click the square to stop, Esc to cancel.
              </p>
            ) : transcribing ? (
              <p className="text-gray-400" data-testid="voice-status">Writing it down… (Esc to cancel)</p>
            ) : voice.error ? (
              <p role="alert" className="text-red-400" data-testid="voice-error">{voice.error}</p>
            ) : null}
            <label className="flex items-center gap-2 text-gray-500">
              <input type="checkbox" checked={shareColumns} onChange={(e) => { setShare(e.target.checked); setShareColumns(e.target.checked) }} />
              Share column names and types (never data values) with Jarvis so it can pick your columns
            </label>
            <p className="text-gray-600">
              Messages are sent to an external AI service (Groq). Do not include patient names or identifiers. Jarvis never sees
              your data values; results are computed in R and every analysis asks for your confirmation before it runs.
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}

function MessageCard({ card, catalog, onOpenTool }: { card: Card; catalog: RTestCatalog | null; onOpenTool?: (tool: ToolId) => void }) {
  if (card.kind === 'analysis') {
    return catalog?.[card.test] ? (
      <RAnalysisPanel test={card.test} spec={catalog[card.test]} intentVariables={[]}
        initialMapping={card.mapping} autoReview={card.autoReview} />
    ) : null
  }
  if (card.kind === 'descriptive') return <DescriptiveResults columns={card.columns} />
  return (
    <section aria-label="Loaded dataset" className="rounded-2xl border border-gray-800 bg-gray-900 p-4 text-sm">
      <p className="font-medium text-white">{card.fileName}</p>
      <p className="text-gray-400">
        {card.rows} rows · {card.columns} columns
        {card.missingColumns === null ? '' : card.missingColumns === 0 ? ' · no missing values' : ` · ${card.missingColumns} column(s) with missing values`}
      </p>
      {onOpenTool && (
        <div className="mt-3 flex flex-wrap gap-2">
          {(['summary', 'charts', 'projects'] as ToolId[]).map((id) => (
            <button key={id} onClick={() => onOpenTool(id)} className="rounded-full border border-gray-700 px-3 py-1 text-xs text-gray-300 hover:border-emerald-500/40 hover:text-white">
              {TOOLS.find((t) => t.id === id)?.label}
            </button>
          ))}
        </div>
      )}
    </section>
  )
}

const STAT_LABELS: [keyof DescriptiveRow, string][] = [
  ['count', 'n'], ['mean', 'Mean'], ['std', 'SD'], ['median', 'Median'], ['q1', 'Q1'], ['q3', 'Q3'], ['min', 'Min'], ['max', 'Max'],
]

function DescriptiveResults({ columns }: { columns: string[] }) {
  const [rows, setRows] = useState<DescriptiveRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let active = true
    runDescriptives(columns)
      .then((r) => { if (active) setRows(r) })
      .catch((e) => { if (active) setError(errorText(e, 'Descriptive statistics failed.')) })
    return () => { active = false }
  }, [columns])

  return (
    <section aria-label="Descriptive statistics" className="rounded-2xl border border-blue-500/20 bg-gray-900 p-5 space-y-3">
      <p className="text-sm font-medium text-blue-400">Descriptive statistics</p>
      {error ? <p role="alert" className="text-sm text-red-400">{error}</p> : !rows ? (
        <p className="flex items-center gap-2 text-sm text-gray-400"><Loader2 size={14} className="animate-spin" /> Calculating…</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr className="text-left text-gray-500"><th className="py-1 pr-4 font-normal">Column</th>
              {STAT_LABELS.map(([, label]) => <th key={label} className="py-1 pr-4 font-normal">{label}</th>)}</tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.column} className="border-t border-gray-800">
                  <td className="py-1 pr-4 text-white">{r.column}</td>
                  {STAT_LABELS.map(([key]) => <td key={key} className="py-1 pr-4 font-mono text-white">{formatNumber(r[key] as number)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-gray-500">Computed on the server from all finite values in each column; missing values are excluded.</p>
        </div>
      )}
    </section>
  )
}
