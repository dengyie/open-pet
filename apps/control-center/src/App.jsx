import React, { Suspense, useEffect, useState } from 'react'
import { tabs } from './constants.ts'
import { useAboutPane } from './hooks/useAboutPane.ts'
import { useActionsPane } from './hooks/useActionsPane.ts'
import { useAiPane } from './hooks/useAiPane.ts'
import { useCatalogPane } from './hooks/useCatalogPane.ts'
import { useCreatorPane } from './hooks/useCreatorPane.ts'
import { usePetSettingsPane } from './hooks/usePetSettingsPane.ts'
import { usePluginsPane } from './hooks/usePluginsPane.ts'
import { useServicePane } from './hooks/useServicePane.ts'
import {
  LazyAboutPane,
  LazyActionsPane,
  LazyAiPane,
  LazyCatalogPane,
  LazyCreatorPane,
  LazyPluginsPane,
  LazyServicePane,
} from './panes/lazy-panes.ts'
import { PetPane } from './panes/PetPane.tsx'
import { JobPanel } from './features/jobs/JobPanel.tsx'

export function App() {
  const [activeTab, setActiveTab] = useState('pet')
  const [secretStorageSecurity, setSecretStorageSecurity] = useState(
    () => globalThis.window?.openpetBackend?.getSecretStorageSecurity?.() ?? null
  )
  useEffect(() => {
    return globalThis.window?.openpetBackend?.onSecretStorageSecurityChanged?.(setSecretStorageSecurity)
  }, [])
  const creator = useCreatorPane(activeTab === 'create')
  const pet = usePetSettingsPane(activeTab === 'pet')
  const actions = useActionsPane()
  const ai = useAiPane(activeTab)
  const plugins = usePluginsPane()
  const catalog = useCatalogPane()
  const service = useServicePane()
  const about = useAboutPane()
  const activePaneLoading = {
    create: creator.loading,
    pet: pet.loading,
    actions: actions.loading,
    ai: ai.loading,
    plugins: plugins.loading,
    catalog: catalog.loading,
    service: service.loading,
    about: about.loading,
  }[activeTab] ?? false

  let page = <LazyAboutPane {...about.paneProps} />
  if (activeTab === 'create') page = <LazyCreatorPane {...creator.paneProps} />
  if (activeTab === 'pet') page = <PetPane {...pet.paneProps} />
  if (activeTab === 'actions') page = <LazyActionsPane {...actions.paneProps} />
  if (activeTab === 'ai') page = <LazyAiPane {...ai.paneProps} />
  if (activeTab === 'plugins') page = <LazyPluginsPane {...plugins.paneProps} />
  if (activeTab === 'catalog') page = <LazyCatalogPane {...catalog.paneProps} />
  if (activeTab === 'service') page = <LazyServicePane {...service.paneProps} />

  return (
    <main className="shell">
      <aside className="sidebar">
        <div className="brand">
          <strong>OpenPet</strong>
          <span>Control Center</span>
        </div>
        <nav className="nav" aria-label="Control Center">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={activeTab === tab.id ? 'active' : ''}
              aria-current={activeTab === tab.id ? 'page' : undefined}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </nav>
      </aside>
      <div className="content">
        {secretStorageSecurity?.encryptionAvailable === false && secretStorageSecurity.warning ? (
          <div className="secret-storage-warning" role="alert" data-testid="secret-storage-warning">
            {secretStorageSecurity.warning}
          </div>
        ) : null}
        <Suspense fallback={<div className="loading">加载中</div>}>
          {activePaneLoading ? <div className="loading">加载中</div> : page}
        </Suspense>
        <JobPanel />
      </div>
    </main>
  )
}
