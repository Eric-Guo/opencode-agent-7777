import type {
  ConnectionCredentialInfo,
  ConnectionEnvInfo,
  FormAnswer,
  FormField,
  FormValue,
  IntegrationAttempt,
  IntegrationInfo,
  IntegrationMethod,
} from "@opencode/client/promise"
import type { ModelKey, ModelOption } from "../models/models"

export type ConnectMethod = Exclude<IntegrationMethod, { type: "env" }>
export type ConnectionIssue =
  | "required"
  | "rejected"
  | "invalid-answer"
  | "unavailable"
  | "timeout"
  | "attempt-read"
  | "attempt-failed"
  | "expired"
  | "refresh-failed"
  | "uncertain"
  | "account-missing"
  | "selection-unavailable"

export type FieldIssue =
  | "required"
  | "invalid"
  | "number"
  | "integer"
  | "minimum"
  | "maximum"
  | "min-length"
  | "max-length"
  | "pattern"
  | "format"
  | "option"
  | "min-items"
  | "max-items"

export type AccountAction = {
  kind: "activate" | "rename" | "remove"
  account: ConnectionCredentialInfo
  last: boolean
}

export type ConnectionScreen =
  | "picker"
  | "loading"
  | "detail-error"
  | "accounts"
  | "methods"
  | "form"
  | "key"
  | "starting"
  | "oauth"
  | "command"
  | "error"
  | "models"
  | "retired"

export type ConnectionView = {
  screen: ConnectionScreen
  discovery: "loading" | "ready" | "failed"
  integrations: IntegrationInfo[]
  integration?: IntegrationInfo
  methods: ConnectMethod[]
  method?: ConnectMethod
  fields: FormField[]
  answers: FormAnswer
  fieldErrors: Record<string, FieldIssue>
  authorization?: IntegrationAttempt
  commandOutput?: string
  accounts: ConnectionCredentialInfo[]
  environment: ConnectionEnvInfo[]
  activeID?: string
  accountAction?: AccountAction
  candidates: ModelOption[]
  issue?: ConnectionIssue
  pasteIssue?: ConnectionIssue
  codeLocked: boolean
  pasteBusy: boolean
  pasteAccepted: boolean
  busy: boolean
  canRetry: boolean
}

export type ProviderConnectionController = {
  view(): ConnectionView
  dispose(): void
  discover(): void
  open(integrationID: string): void
  back(): void
  chooseMethod(index: number): void
  setField(key: string, value: FormValue | undefined): void
  acknowledge(key: string): void
  submitForm(): void
  submitKey(value: string): void
  submitCode(value: string): void
  submitPaste(value: string): void
  retry(): void
  addAccount(): void
  beginAccountAction(kind: AccountAction["kind"], credentialID: string): void
  cancelAccountAction(): void
  confirmAccountAction(label?: string): void
  refreshModels(): void
  selectModel(key: ModelKey): boolean
}
