import { UploadResult, uploadDataset } from './api'
import { audit, sha256Hex } from './audit'

export type ToolId =
  | 'upload' | 'projects' | 'summary' | 'wizard' | 'descriptive'
  | 'normality' | 'survival' | 'charts' | 'maps' | 'history'

export interface ToolInfo {
  id: ToolId
  label: string
  group: 'Data' | 'Analyse' | 'Visualise' | 'Account'
  /** Typed after "/" in the chat box to open the tool without asking Jarvis. */
  command: string
  hint: string
}

export const TOOLS: ToolInfo[] = [
  { id: 'upload', label: 'Upload Data', group: 'Data', command: 'upload', hint: 'CSV, Excel, SPSS or Stata' },
  { id: 'projects', label: 'Projects', group: 'Data', command: 'projects', hint: 'Datasets saved in this browser' },
  { id: 'summary', label: 'Data Summary', group: 'Data', command: 'summary', hint: 'Overview and quality audit' },
  { id: 'wizard', label: 'Test Wizard', group: 'Analyse', command: 'wizard', hint: 'Answer questions, get a test' },
  { id: 'descriptive', label: 'Descriptive Stats', group: 'Analyse', command: 'describe', hint: 'One column in detail' },
  { id: 'normality', label: 'Normality Test', group: 'Analyse', command: 'normality', hint: 'Manual entry' },
  { id: 'survival', label: 'Survival Curve', group: 'Analyse', command: 'survival', hint: 'Kaplan-Meier, manual entry' },
  { id: 'charts', label: 'Chart Studio', group: 'Visualise', command: 'chart', hint: 'Histograms, scatter, box plots' },
  { id: 'maps', label: 'Maps', group: 'Visualise', command: 'map', hint: 'Choropleth and heatmaps' },
  { id: 'history', label: 'History', group: 'Account', command: 'history', hint: 'Account, saved results, audit log' },
]

export const TOOL_GROUPS = ['Data', 'Analyse', 'Visualise', 'Account'] as const

export const isToolId = (value: unknown): value is ToolId => TOOLS.some((t) => t.id === value)

export function matchCommands(input: string): ToolInfo[] {
  if (!input.startsWith('/')) return []
  const typed = input.slice(1).trim().toLowerCase()
  return TOOLS.filter((t) => t.command.startsWith(typed) || t.label.toLowerCase().includes(typed))
}

// ---------- Active dataset ----------

export const SOURCE_KEY = 'omnistat_data_source'

/** Replaces the active dataset; throws if browser storage rejects it, leaving the previous dataset active. */
export function activateDataset(data: UploadResult, source: string): void {
  localStorage.setItem('omnistat_data', JSON.stringify(data))
  try {
    localStorage.setItem(SOURCE_KEY, source)
  } catch {
    localStorage.removeItem(SOURCE_KEY)
  }
}

/** Uploads and parses a file, then records an audit entry (no-op when signed out). */
export async function uploadAndAudit(file: File): Promise<UploadResult> {
  const data = await uploadDataset(file)
  audit(() => file.arrayBuffer().then(sha256Hex).then((hash) => ({
    action: 'upload_data' as const, dataset_hash: hash,
    details: { file_name: file.name.slice(0, 200), rows: data.rows, columns: data.columns.length },
  })))
  return data
}

// ---------- Starter suggestions (computed locally; no AI) ----------

const MAX_STARTERS = 4

function distinctCount(rows: Record<string, unknown>[], column: string): number {
  return new Set(rows.slice(0, 20_000).map((r) => r[column]).filter((v) => v !== null && v !== undefined && v !== '')).size
}

/** Suggests questions that fit the dataset's column types, e.g. "Compare bp across site". */
export function suggestStarters(data: Pick<UploadResult, 'columns' | 'numeric_cols' | 'full_data'> | null): string[] {
  if (!data) return ['Hi Jarvis, what can you do?', 'How do I choose the right test?']
  const numeric = data.columns.filter((c) => data.numeric_cols.includes(c))
  const groups = data.columns
    .filter((c) => !data.numeric_cols.includes(c))
    .map((c) => ({ c, n: distinctCount(data.full_data, c) }))
    .filter(({ n }) => n >= 2 && n <= 10)
    .sort((a, b) => a.n - b.n)
  const starters: string[] = []
  if (numeric.length) starters.push('Run descriptive statistics')
  if (numeric[0] && groups[0]) {
    starters.push(groups[0].n === 2
      ? `Is ${numeric[0]} different between the ${groups[0].c} groups?`
      : `Compare ${numeric[0]} across ${groups[0].c}`)
  }
  if (numeric.length >= 2) starters.push(`How are ${numeric[0]} and ${numeric[1]} related?`)
  if (numeric[0]) starters.push(`Is ${numeric[0]} normally distributed?`)
  if (groups.length >= 2) starters.push(`Are ${groups[0].c} and ${groups[1].c} associated?`)
  return starters.slice(0, MAX_STARTERS)
}
