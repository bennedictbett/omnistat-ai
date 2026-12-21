'use client'

import { useState, useEffect } from 'react'
import dynamic from 'next/dynamic'
import { Maximize2, Minimize2, X } from 'lucide-react'
import Sidebar from '@/components/core/Sidebar'
import Header from '@/components/core/Header'
import { UploadResult } from '@/lib/api'
import { DatasetProject } from '@/lib/projects'
import { loadUploadedData } from '@/lib/rApi'
import { activateDataset, SOURCE_KEY, TOOLS, ToolId } from '@/lib/workspace'
import { AuditFailureBanner } from '@/components/audit/AuditLog'

const JarvisInput = dynamic(() => import('@/components/jarvis/JarvisInput'), { ssr: false })
const FileUpload = dynamic(() => import('@/components/data/FileUpload'), { ssr: false })
const DataSummary = dynamic(() => import('@/components/data/DataSummary'), { ssr: false })
const NormalityTest = dynamic(() => import('@/components/analytics/NormalityTest'), { ssr: false })
const SurvivalCurve = dynamic(() => import('@/components/analytics/SurvivalCurve'), { ssr: false })
const DescriptiveStats = dynamic(() => import('@/components/analytics/DescriptiveStats'), { ssr: false })
const ChartStudio = dynamic(() => import('@/components/charts/ChartStudio'), { ssr: false })
const MapStudio = dynamic(() => import('@/components/maps/MapStudio'), { ssr: false })
const TestWizard = dynamic(() => import('@/components/analytics/TestWizard'), { ssr: false })
const DatasetProjects = dynamic(() => import('@/components/data/DatasetProjects'), { ssr: false })
const AnalysisHistory = dynamic(() => import('@/components/history/AnalysisHistory'), { ssr: false })

export default function Home() {
  const [tool, setTool] = useState<ToolId | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [chatKey, setChatKey] = useState(0)
  const [uploadedData, setUploadedData] = useState<any>(null)
  const [source, setSource] = useState<string | null>(null)
  const [storageError, setStorageError] = useState<string | null>(null)

  useEffect(() => {
    try {
      if (loadUploadedData()) {
        const saved = localStorage.getItem('omnistat_data')
        if (saved) setUploadedData(JSON.parse(saved))
        setSource(localStorage.getItem(SOURCE_KEY))
      }
    } catch (e) {
      setStorageError(e instanceof Error ? e.message : 'Could not restore the dataset. Upload your file again.')
    }
  }, [])

  const applyDataset = (data: UploadResult, fileName: string) => {
    activateDataset(data, fileName)
    setUploadedData(data)
    setSource(fileName)
    setStorageError(null)
  }

  const openTool = (next: ToolId) => {
    setTool(next)
    setExpanded(false)
  }

  const handleOpenProject = (project: DatasetProject) => applyDataset(project.dataset, project.source_file)

  const toolInfo = tool ? TOOLS.find((t) => t.id === tool) : null

  return (
    <div className="flex h-screen overflow-hidden bg-gray-950 text-white">
      <Sidebar activeTool={tool} onSelect={openTool} onHome={() => setTool(null)}
        onNewChat={() => { setTool(null); setChatKey((k) => k + 1) }} />
      <div className="flex flex-1 flex-col overflow-hidden">
        <Header />
        {(storageError) && <p role="alert" className="mx-4 mt-3 text-sm text-red-400">{storageError}</p>}
        <div className="px-4 pt-3 empty:hidden"><AuditFailureBanner /></div>
        <div className="relative flex flex-1 overflow-hidden">
          <main className={`min-w-0 flex-1 ${tool && expanded ? 'hidden' : ''}`}>
            <JarvisInput key={chatKey} dataset={uploadedData} source={source}
              onOpenTool={openTool} onDatasetLoaded={applyDataset} />
          </main>
          {tool && toolInfo && (
            <aside aria-label={`${toolInfo.label} panel`}
              className={`absolute inset-0 z-10 flex flex-col border-l border-gray-800 bg-gray-950 lg:static ${expanded ? 'lg:w-full' : 'lg:w-[58%]'}`}>
              <div className="flex items-center justify-between border-b border-gray-800 px-4 py-2">
                <p className="text-sm font-medium text-white">{toolInfo.label}</p>
                <div className="flex items-center gap-1">
                  <button onClick={() => setExpanded((e) => !e)} aria-label={expanded ? 'Show chat beside the panel' : 'Expand panel'}
                    className="hidden rounded-lg p-1.5 text-gray-400 hover:bg-gray-800 hover:text-white lg:block">
                    {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                  </button>
                  <button onClick={() => setTool(null)} aria-label="Close panel" className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-800 hover:text-white">
                    <X size={16} />
                  </button>
                </div>
              </div>
              <div className="flex-1 overflow-y-auto p-5">
                {tool === 'upload' && <FileUpload onUpload={(data, name) => { applyDataset(data, name); setTool('summary') }} />}
                {tool === 'projects' && (
                  <DatasetProjects current={uploadedData} currentSource={source} onOpen={handleOpenProject} />
                )}
                {tool === 'summary' && <DataSummary data={uploadedData} />}
                {tool === 'normality' && <NormalityTest />}
                {tool === 'survival' && <SurvivalCurve />}
                {tool === 'descriptive' && <DescriptiveStats />}
                {tool === 'charts' && <ChartStudio data={uploadedData} />}
                {tool === 'maps' && <MapStudio data={uploadedData} />}
                {tool === 'wizard' && <TestWizard />}
                {tool === 'history' && <AnalysisHistory />}
              </div>
            </aside>
          )}
        </div>
      </div>
    </div>
  )
}
