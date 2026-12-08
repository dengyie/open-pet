import type { Dispatch, SetStateAction } from 'react'
import type { PetChatStateViewState } from '@openpet/shared/src/openpet-contracts.ts'

export type SetSavingFn = (nextSaving: boolean) => void

export interface UseAiProviderSettingsActionsParams {
  setSaving: SetSavingFn
  setStatus: Dispatch<SetStateAction<string>>
  loadPetChatState: () => Promise<PetChatStateViewState>
}

export interface UseAiHatchSettingsActionsParams {
  setSaving: SetSavingFn
}

export interface UseAiVideoProviderActionsParams {
  setSaving: SetSavingFn
  setStatus: Dispatch<SetStateAction<string>>
}
