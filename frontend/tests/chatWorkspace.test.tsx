import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import JarvisInput from '@/components/jarvis/JarvisInput'
import { API_URL } from '@/lib/config'
import { matchCommands, suggestStarters } from '@/lib/workspace'

vi.mock('@/components/jarvis/useVoiceInput', () => ({
  useVoiceInput: () => ({ supported: false, state: 'idle' }),
}))
vi.mock('@/components/jarvis/RAnalysisPanel', () => ({ default: ({ test }: { test: string }) => <div>Analysis panel for {test}</div> }))

const rows = Array.from({ length: 6 }, (_, i) => ({ bp: 120 + i, age: 40 + i, site: ['N', 'S', 'E'][i % 3], arm: i % 2 ? 'A' : 'B' }))
const dataset = { rows: 6, columns: ['bp', 'age', 'site', 'arm'], numeric_cols: ['bp', 'age'], full_data: rows, missing: {} }
const fetchMock = vi.fn()
const reply = (data: unknown, status = 200) => ({ ok: status < 300, status, json: async () => data })

beforeEach(() => {
  localStorage.clear()
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('suggests starters from the dataset columns without AI', () => {
  expect(suggestStarters(dataset)).toEqual([
    'Run descriptive statistics',
    'Is bp different between the arm groups?',
    'How are bp and age related?',
    'Is bp normally distributed?',
  ])
  expect(suggestStarters(null)).toContain('Hi Jarvis, what can you do?')
  expect(suggestStarters({ columns: ['id'], numeric_cols: [], full_data: [{ id: 'x' }] })).toEqual([])
})

it('matches slash commands to tools', () => {
  expect(matchCommands('/ch').map((t) => t.id)).toEqual(['charts'])
  expect(matchCommands('/').length).toBe(10)
  expect(matchCommands('chart')).toEqual([])
})

it('opens tools with slash commands without contacting Jarvis', () => {
  const onOpenTool = vi.fn()
  render(<JarvisInput onOpenTool={onOpenTool} />)
  const box = screen.getByPlaceholderText(/Message Jarvis/)
  fireEvent.change(box, { target: { value: '/ma' } })
  fireEvent.click(within(screen.getByRole('list', { name: 'Tools' })).getByRole('button', { name: 'Open Maps' }))
  expect(onOpenTool).toHaveBeenCalledWith('maps')
  fireEvent.change(box, { target: { value: '/chart' } })
  fireEvent.keyDown(box, { key: 'Enter' })
  expect(onOpenTool).toHaveBeenLastCalledWith('charts')
  expect(fetchMock).not.toHaveBeenCalled()
})

it('sends a starter suggestion and opens tools Jarvis asks for', async () => {
  localStorage.setItem('omnistat_data', JSON.stringify(dataset))
  const onOpenTool = vi.fn()
  fetchMock.mockResolvedValueOnce(reply({ reply: 'Opening Chart Studio.', action: { type: 'open_tool', tool: 'charts' }, action_problem: null }))
  render(<JarvisInput dataset={dataset} source="trial.csv" onOpenTool={onOpenTool} />)
  expect(screen.getByText(/trial\.csv · 6 rows · 4 columns/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /How are bp and age related/ }))
  await screen.findByText('Opening Chart Studio.')
  expect(onOpenTool).toHaveBeenCalledWith('charts')
  expect(JSON.parse(fetchMock.mock.calls[0][1].body).messages).toEqual([{ role: 'user', content: 'How are bp and age related?' }])
})

it('attaches a file as a chip and loads it only when sent', async () => {
  const onDatasetLoaded = vi.fn()
  fetchMock.mockResolvedValueOnce(reply(dataset))
  render(<JarvisInput onDatasetLoaded={onDatasetLoaded} onOpenTool={vi.fn()} />)
  fireEvent.change(screen.getByTestId('chat-file-input'), { target: { files: [new File(['bp\n1'], 'trial.csv')] } })
  expect(screen.getByLabelText('Attached trial.csv').textContent).toContain('loads when you send')
  expect(fetchMock).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  const card = await screen.findByRole('region', { name: 'Loaded dataset' })
  expect(card.textContent).toContain('6 rows · 4 columns')
  expect(onDatasetLoaded).toHaveBeenCalledWith(dataset, 'trial.csv')
  expect(fetchMock).toHaveBeenCalledOnce()
  expect(fetchMock.mock.calls[0][0]).toBe(`${API_URL}/api/analytics/upload`)
  expect(screen.queryByLabelText('Attached trial.csv')).toBeNull()
})

it('sends a file and a question together: the file loads, then Jarvis answers using it', async () => {
  const onDatasetLoaded = vi.fn((data) => localStorage.setItem('omnistat_data', JSON.stringify(data)))
  fetchMock.mockResolvedValueOnce(reply(dataset))
  fetchMock.mockResolvedValueOnce(reply({ reply: 'Here are descriptive statistics.', action: null, action_problem: null }))
  render(<JarvisInput onDatasetLoaded={onDatasetLoaded} onOpenTool={vi.fn()} />)
  fireEvent.change(screen.getByTestId('chat-file-input'), { target: { files: [new File(['x'], 'trial.csv')] } })
  fireEvent.change(screen.getByPlaceholderText(/Ask about this file/), { target: { value: 'describe it' } })
  fireEvent.keyDown(screen.getByPlaceholderText(/Ask about this file/), { key: 'Enter' })
  await screen.findByText('Here are descriptive statistics.')
  const conversation = screen.getByRole('list', { name: 'Conversation' }).textContent ?? ''
  expect(conversation.indexOf('trial.csv')).toBeLessThan(conversation.indexOf('describe it'))
  const body = JSON.parse(fetchMock.mock.calls[1][1].body)
  expect(body.messages).toEqual([{ role: 'user', content: 'describe it' }])
  expect(body.dataset.columns.map((c: { name: string }) => c.name)).toEqual(['bp', 'age', 'site', 'arm'])
})

it('removes an attachment before sending', () => {
  render(<JarvisInput onDatasetLoaded={vi.fn()} />)
  fireEvent.change(screen.getByTestId('chat-file-input'), { target: { files: [new File(['x'], 'trial.csv')] } })
  fireEvent.click(screen.getByRole('button', { name: 'Remove trial.csv' }))
  expect(screen.queryByLabelText('Attached trial.csv')).toBeNull()
  expect(screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled')).toBe(true)
})

it('does not ask Jarvis when the attached file fails, and gives the question back', async () => {
  fetchMock.mockResolvedValueOnce(reply({ detail: 'bad' }, 422))
  render(<JarvisInput onDatasetLoaded={vi.fn()} />)
  fireEvent.change(screen.getByTestId('chat-file-input'), { target: { files: [new File(['x'], 'bad.csv')] } })
  fireEvent.change(screen.getByPlaceholderText(/Ask about this file/), { target: { value: 'summarise it' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  expect((await screen.findByRole('alert')).textContent).toContain('HTTP 422')
  expect(fetchMock).toHaveBeenCalledOnce()
  expect((screen.getByPlaceholderText(/Message Jarvis/) as HTMLTextAreaElement).value).toBe('summarise it')
})

it('reports when the browser cannot store the uploaded dataset', async () => {
  fetchMock.mockResolvedValueOnce(reply(dataset))
  const onDatasetLoaded = vi.fn(() => { throw new DOMException('full', 'QuotaExceededError') })
  render(<JarvisInput onDatasetLoaded={onDatasetLoaded} />)
  fireEvent.change(screen.getByTestId('chat-file-input'), { target: { files: [new File(['x'], 'big.csv')] } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  expect((await screen.findByRole('alert')).textContent).toContain('previous dataset remains active')
})

it('offers upload, projects and tools from the plus menu', () => {
  const onOpenTool = vi.fn()
  const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {})
  render(<JarvisInput onDatasetLoaded={vi.fn()} onOpenTool={onOpenTool} />)
  fireEvent.click(screen.getByRole('button', { name: 'Add a file or open a tool' }))
  const menu = screen.getByRole('menu', { name: 'Add' })
  fireEvent.click(within(menu).getByRole('menuitem', { name: /Upload a file/ }))
  expect(click).toHaveBeenCalled()
  expect(screen.queryByRole('menu')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Add a file or open a tool' }))
  fireEvent.click(screen.getByRole('menuitem', { name: /Open a saved project/ }))
  expect(onOpenTool).toHaveBeenCalledWith('projects')
  fireEvent.click(screen.getByRole('button', { name: 'Add a file or open a tool' }))
  fireEvent.click(screen.getByRole('menuitem', { name: /Chart Studio/ }))
  expect(onOpenTool).toHaveBeenLastCalledWith('charts')
  fireEvent.click(screen.getByRole('button', { name: 'Add a file or open a tool' }))
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.queryByRole('menu')).toBeNull()
  fireEvent.change(screen.getByPlaceholderText(/Message Jarvis/), { target: { value: '/upload' } })
  fireEvent.keyDown(screen.getByPlaceholderText(/Message Jarvis/), { key: 'Enter' })
  expect(click).toHaveBeenCalledTimes(2)
  expect(onOpenTool).not.toHaveBeenCalledWith('upload')
  click.mockRestore()
})

it('keeps Shift+Enter for new lines', () => {
  render(<JarvisInput />)
  const box = screen.getByPlaceholderText(/Message Jarvis/)
  fireEvent.change(box, { target: { value: 'line one' } })
  fireEvent.keyDown(box, { key: 'Enter', shiftKey: true })
  expect(fetchMock).not.toHaveBeenCalled()
})

it('shows analysis results inside the conversation under the message', async () => {
  localStorage.setItem('omnistat_data', JSON.stringify(dataset))
  fetchMock.mockResolvedValueOnce(reply({ reply: 'Prepared.', action: { type: 'run_analysis', test: 'one_way_anova', variables: { outcome: 'bp', group: 'site' } }, action_problem: null }))
  fetchMock.mockResolvedValueOnce(reply({ one_way_anova: { title: 'One-way ANOVA', variables: { outcome: 'o', group: 'g' } } }))
  render(<JarvisInput />)
  fireEvent.change(screen.getByPlaceholderText(/Message Jarvis/), { target: { value: 'anova' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  const panel = await screen.findByText('Analysis panel for one_way_anova')
  const items = within(screen.getByRole('list', { name: 'Conversation' })).getAllByRole('listitem')
  expect(items[items.length - 1].contains(panel)).toBe(true)
})
