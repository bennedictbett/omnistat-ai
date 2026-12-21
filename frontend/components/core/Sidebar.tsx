'use client'

import { useEffect, useState } from 'react'
import {
  Brain, FolderOpen, Upload, BarChart2, Activity, Database, FileText, ChartScatter, Compass, Map as MapIcon,
  PanelLeftClose, PanelLeftOpen, Plus, Sigma,
} from 'lucide-react'
import { TOOL_GROUPS, TOOLS, ToolId } from '@/lib/workspace'

const ICONS: Record<ToolId, typeof Brain> = {
  upload: Upload, projects: FolderOpen, summary: Database, wizard: Compass, descriptive: Sigma,
  normality: BarChart2, survival: Activity, charts: ChartScatter, maps: MapIcon, history: FileText,
}
const COLLAPSED_KEY = 'omnistat_sidebar_collapsed'

interface SidebarProps {
  activeTool: ToolId | null
  onSelect: (tool: ToolId) => void
  /** Closes any open tool and shows the conversation */
  onHome: () => void
  onNewChat: () => void
}

export default function Sidebar({ activeTool, onSelect, onHome, onNewChat }: SidebarProps) {
  const [collapsed, setCollapsed] = useState(false)
  useEffect(() => { setCollapsed(localStorage.getItem(COLLAPSED_KEY) === 'true') }, [])
  const toggle = () => {
    setCollapsed((c) => {
      localStorage.setItem(COLLAPSED_KEY, String(!c))
      return !c
    })
  }

  const item = (label: string, Icon: typeof Brain, active: boolean, onClick: () => void, extra = '') => (
    <button key={label} onClick={onClick} title={collapsed ? label : undefined} aria-current={active ? 'page' : undefined}
      className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm transition-all ${collapsed ? 'justify-center' : ''} ${
        active ? 'bg-emerald-500/10 text-emerald-300 ring-1 ring-emerald-500/20' : 'text-gray-400 hover:bg-gray-800 hover:text-white'
      } ${extra}`}>
      <Icon size={17} className="shrink-0" />
      <span className={collapsed ? 'sr-only' : ''}>{label}</span>
    </button>
  )

  return (
    <nav aria-label="Workspace" className={`flex shrink-0 flex-col border-r border-gray-800 bg-gray-900/70 transition-all ${collapsed ? 'w-16' : 'w-60'}`}>
      <div className={`flex items-center gap-2 border-b border-gray-800 p-3 ${collapsed ? 'justify-center' : 'justify-between'}`}>
        {!collapsed && (
          <div>
            <h1 className="text-lg font-bold text-emerald-400">OmniStat AI</h1>
            <p className="text-[11px] text-gray-500">Clinical statistics, by conversation</p>
          </div>
        )}
        <button onClick={toggle} aria-label={collapsed ? 'Expand menu' : 'Collapse menu'} className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-800 hover:text-white">
          {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-2">
        <div className="space-y-1">
          {item('Jarvis AI', Brain, activeTool === null, onHome)}
          {item('New chat', Plus, false, onNewChat, 'border border-dashed border-gray-700')}
        </div>
        {TOOL_GROUPS.map((group) => (
          <div key={group} className="space-y-1">
            {!collapsed && <p className="px-3 text-[11px] font-medium uppercase tracking-wider text-gray-600">{group}</p>}
            {TOOLS.filter((t) => t.group === group).map((t) => item(t.label, ICONS[t.id], activeTool === t.id, () => onSelect(t.id)))}
          </div>
        ))}
      </div>

      {!collapsed && <p className="border-t border-gray-800 p-3 text-center text-[11px] text-gray-600">v1.1 — chat workspace</p>}
    </nav>
  )
}
