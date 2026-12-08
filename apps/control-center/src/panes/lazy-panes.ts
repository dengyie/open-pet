import React from 'react'

export const LazyAboutPane = React.lazy(() =>
  import('./AboutPane.tsx').then((m) => ({ default: m.AboutPane }))
)
export const LazyActionsPane = React.lazy(() =>
  import('./ActionsPane.tsx').then((m) => ({ default: m.ActionsPane }))
)
export const LazyAiPane = React.lazy(() =>
  import('./AiPane.tsx').then((m) => ({ default: m.AiPane }))
)
export const LazyCatalogPane = React.lazy(() =>
  import('./CatalogPane.tsx').then((m) => ({ default: m.CatalogPane }))
)
export const LazyCreatorPane = React.lazy(() =>
  import('./CreatorPane.tsx').then((m) => ({ default: m.CreatorPane }))
)
export const LazyPluginsPane = React.lazy(() =>
  import('./PluginsPane.tsx').then((m) => ({ default: m.PluginsPane }))
)
export const LazyServicePane = React.lazy(() =>
  import('./ServicePane.tsx').then((m) => ({ default: m.ServicePane }))
)
