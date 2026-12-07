import { ClientError, type FormAnswer, type FormValue, type IntegrationInfo } from "@opencode/client/promise"
import { createSignal } from "solid-js"
import { compareProviders } from "../catalog/order"
import { bounded, OperationTimeoutError } from "@/runtime/server/operation"
import { accountChanged, accountWrite } from "@/settings/providers/account-actions"
import { providerAccounts, providerEnvironment } from "@/settings/providers/accounts"
import { backScreen, connectMethods, detailScreen, nextOperation, type Operation } from "./dialog-machine"
import { createConnectionForm, editConnectionForm, validateConnectionForm, type ConnectionForm } from "./form-machine"
import {
  attemptDeadline,
  attemptID,
  initialAttemptPhase,
  transitionAttempt,
  type AttemptPhase,
  type ServerAttempt,
} from "./machine"
import type { ConnectionOwner } from "./owner"
import type {
  AccountAction,
  ConnectionIssue,
  ConnectionScreen,
  ConnectMethod,
  ProviderConnectionController,
} from "./types"

type Attempt = {
  operation: Operation
  server: ServerAttempt
  deadline: number
  phase: AttemptPhase
  stop: AbortController
  timer?: ReturnType<typeof setTimeout>
  expires?: ReturnType<typeof setTimeout>
  polling: boolean
  finishing: boolean
  submitted: boolean
  checkBeforeSubmit: boolean
  codeRejection?: ConnectionIssue
  settled: boolean
}

type Mutation = {
  integrationID: string
  changed: (detail: IntegrationInfo) => boolean
  pending: boolean
  confirmedByRead?: boolean
}

const requests = new WeakMap<ConnectionOwner["api"], Map<string, Mutation>>()

const statusOf = (error: unknown) =>
  error instanceof ClientError && error.reason === "UnexpectedStatus"
    ? (error.cause as { status?: number } | undefined)?.status
    : undefined

function rejected(error: unknown): ConnectionIssue | undefined {
  const status = statusOf(error)
  if (status === 404 || status === 405 || status === 501) return "unavailable"
  if (status !== undefined && status >= 400 && status < 500 && status !== 408) return "rejected"
  if (typeof error !== "object" || error === null || !("_tag" in error)) return
  switch (error._tag) {
    case "InvalidRequestError":
      return "kind" in error && error.kind === "integration_authorization" ? "invalid-answer" : "rejected"
    case "UnauthorizedError":
      return "rejected"
    case "ForbiddenError":
    case "IntegrationNotFoundError":
    case "IntegrationMethodNotFoundError":
    case "IntegrationAttemptNotFoundError":
      return "unavailable"
    case "CredentialNotFoundError":
      return "account-missing"
  }
}

export function createProviderConnectionController(
  owner: ConnectionOwner,
  timing: { requestMs?: number; pollMs?: number; maxWaitMs?: number; now?: () => number } = {},
): ProviderConnectionController {
  const { api, data } = owner
  const location = { directory: owner.directory }
  const timeoutMs = timing.requestMs ?? 15_000
  const pollMs = timing.pollMs ?? 1_000
  const now = timing.now ?? Date.now
  const mutations = requests.get(api) ?? new Map<string, Mutation>()
  requests.set(api, mutations)
  const [viewState, setView] = createSignal({
    screen: "picker" as ConnectionScreen,
    integration: undefined as IntegrationInfo | undefined,
    method: undefined as ConnectMethod | undefined,
    form: undefined as ConnectionForm | undefined,
    authorization: undefined as Extract<ServerAttempt, { kind: "oauth" }>["authorization"] | undefined,
    accountAction: undefined as AccountAction | undefined,
    commandOutput: undefined as string | undefined,
    issue: undefined as ConnectionIssue | undefined,
    pasteIssue: undefined as ConnectionIssue | undefined,
    codeLocked: false,
    pasteBusy: false,
    pasteAccepted: false,
    busy: false,
    canRetry: false,
  })
  const [discovery, setDiscovery] = createSignal<"loading" | "ready" | "failed">("loading")
  let discovering = false
  let operation = nextOperation(0, "")
  let transient = new AbortController()
  let attempt: Attempt | undefined
  let retryTask: (() => void) | undefined
  let answer: FormAnswer | undefined
  let returnTo: "accounts" | "picker" = "picker"
  let catalogAtDetail: IntegrationInfo | undefined
  let listed: IntegrationInfo[] | undefined
  let integrations: IntegrationInfo[] = []
  let disposed = false
  let stopObserving: (() => void) | undefined

  const current = () => !disposed && !owner.signal.aborted && owner.current()
  const owns = (expected: Operation) => current() && operation.id === expected.id
  const patch = (value: Partial<ReturnType<typeof viewState>>) => setView((view) => ({ ...view, ...value }))
  const isAttempt = (target: Attempt) => attempt === target && owns(target.operation) && !target.settled
  const liveRead = <T>(run: (signal: AbortSignal) => Promise<T>, signal = transient.signal) =>
    bounded(run, { signal: AbortSignal.any([signal, owner.signal]), timeoutMs })

  function issue(reason: ConnectionIssue, retry?: () => void, screen?: ConnectionScreen) {
    retryTask = retry
    patch({ issue: reason, canRetry: !!retry, busy: false, ...(screen ? { screen } : {}) })
  }

  function cancel(expected: Operation, server: ServerAttempt) {
    const request = { integrationID: expected.integrationID, location, attemptID: attemptID(server) }
    const group = server.kind === "oauth" ? api.integration.oauth : api.integration.command
    // Cleanup retains the original location and has an independent timeout.
    void bounded((signal) => group.cancel(request, { signal }), { timeoutMs }).catch(() => {})
  }

  function finishAttempt(target: Attempt, abandon: boolean) {
    if (target.settled) return
    target.settled = true
    clearTimeout(target.timer)
    clearTimeout(target.expires)
    target.stop.abort()
    if (abandon) cancel(target.operation, target.server)
    if (attempt === target) attempt = undefined
  }

  function navigate(integrationID: string, screen: ConnectionScreen, integration?: IntegrationInfo) {
    const previous = attempt
    transient.abort()
    transient = new AbortController()
    operation = nextOperation(operation.id, integrationID)
    if (previous) finishAttempt(previous, true)
    retryTask = undefined
    answer = undefined
    if (!integration || integration.id !== viewState().integration?.id) catalogAtDetail = undefined
    patch({
      screen,
      integration,
      method: undefined,
      form: undefined,
      issue: undefined,
      accountAction: undefined,
      authorization: undefined,
      commandOutput: undefined,
      pasteIssue: undefined,
      codeLocked: false,
      pasteBusy: false,
      pasteAccepted: false,
      busy: false,
      canRetry: false,
    })
    return operation
  }

  function dispose() {
    if (disposed) return
    disposed = true
    owner.signal.removeEventListener("abort", dispose)
    stopObserving?.()
    navigate("", "retired")
    transient.abort()
  }

  async function discover() {
    if (!current() || discovering) return
    discovering = true
    setDiscovery("loading")
    const catalog = data.location.integration
    try {
      catalog.invalidate(location)
      await liveRead(() => catalog.sync(location), owner.signal)
      if (current()) setDiscovery("ready")
    } catch {
      if (current()) setDiscovery("failed")
    } finally {
      discovering = false
    }
  }

  const getDetail = (integrationID: string, signal: AbortSignal) =>
    api.integration.get({ integrationID, location }, { signal }).then((response) => response.data)

  async function open(integrationID: string) {
    if (!current()) return
    const expected = navigate(integrationID, "loading")
    returnTo = "picker"
    try {
      const integration = await liveRead((signal) => getDetail(integrationID, signal))
      if (!owns(expected)) return
      if (integration.id !== integrationID || integration.metadata?.source === "mcp") {
        issue("unavailable", undefined, "detail-error")
        return
      }
      catalogAtDetail = data.location.integration.list(location)?.find((row) => row.id === integration.id)
      patch({ integration, screen: detailScreen(integration) })
      const mutation = mutations.get(integrationID)
      if (mutation) {
        if (mutation.pending) issue("uncertain", () => void reconcile(expected, mutation))
        else void reconcile(expected, mutation)
      }
    } catch {
      if (owns(expected)) issue("unavailable", () => void open(integrationID), "detail-error")
    }
  }

  function back() {
    if (!current()) return
    const { screen, accountAction, integration, busy } = viewState()
    if (screen === "accounts" && accountAction && !busy) {
      patch({ accountAction: undefined, issue: undefined })
      return
    }
    const next = backScreen(screen, returnTo)
    navigate(next === "picker" ? "" : operation.integrationID, next, next === "picker" ? undefined : integration)
  }

  async function refresh(expected: Operation, destination: "models" | "accounts", present = true) {
    if (present && owns(expected)) {
      answer = undefined
      retryTask = undefined
      patch({
        screen: destination,
        busy: true,
        accountAction: undefined,
        form: undefined,
        authorization: undefined,
        commandOutput: undefined,
        issue: undefined,
        pasteIssue: undefined,
        pasteAccepted: false,
        pasteBusy: false,
        canRetry: false,
      })
    }
    if (owner.signal.aborted) return
    try {
      const result = await bounded(() => owner.refresh(), { signal: owner.signal, timeoutMs })
      if (!present || !owns(expected)) return
      if (result === "retired") {
        dispose()
        return
      }
      if (result === "failed") throw new Error()
      if (destination === "accounts") {
        const integration = await liveRead((signal) => getDetail(expected.integrationID, signal))
        if (!owns(expected)) return
        updateDetail(integration)
      }
      patch({ busy: false })
    } catch {
      if (present && owns(expected)) issue("refresh-failed", () => void refresh(expected, destination))
    }
  }

  function updateDetail(integration: IntegrationInfo) {
    catalogAtDetail = data.location.integration.list(location)?.find((row) => row.id === integration.id)
    patch({ integration })
  }

  async function reconcile(expected: Operation, mutation: Mutation, destination?: "models" | "accounts") {
    if (owner.signal.aborted) return
    const retry = () => void reconcile(expected, mutation, destination)
    if (owns(expected)) patch({ busy: true, canRetry: false })
    const signal = owner.signal
    try {
      const detail = await liveRead((requestSignal) => getDetail(expected.integrationID, requestSignal), signal)
      if (mutations.get(mutation.integrationID) !== mutation) return
      if (!mutation.changed(detail)) {
        if (!mutation.pending) mutations.delete(mutation.integrationID)
        if (owns(expected)) {
          updateDetail(detail)
          issue(
            "uncertain",
            mutation.pending ? retry : viewState().screen === "starting" ? () => back() : undefined,
            viewState().screen === "starting" && !mutation.pending ? "error" : undefined,
          )
        }
        return
      }
      mutation.confirmedByRead = true
      mutations.delete(mutation.integrationID)
      if (owns(expected)) updateDetail(detail)
      await refresh(expected, destination ?? "accounts")
    } catch {
      if (owns(expected)) issue("uncertain", retry)
    }
  }

  // Writes use a bounded request independent of dialog dismissal. A late success still invalidates the
  // captured catalog, and the raw result is observed even if a transport adapter ignores its abort signal.
  async function mutate(
    expected: Operation,
    destination: "accounts" | "models",
    run: (signal: AbortSignal) => Promise<void>,
    changed: Mutation["changed"],
  ) {
    const existing = mutations.get(expected.integrationID)
    if (existing) {
      issue("uncertain", () => void reconcile(expected, existing, destination))
      return
    }
    const mutation: Mutation = { integrationID: expected.integrationID, changed, pending: true }
    mutations.set(expected.integrationID, mutation)
    retryTask = undefined
    patch({ busy: true, issue: undefined, canRetry: false })
    let refreshing: Promise<void> | undefined
    try {
      await bounded(
        (signal) =>
          run(signal).then(() => {
            const pending = mutations.get(mutation.integrationID)
            if (pending === mutation) mutations.delete(mutation.integrationID)
            if (!mutation.confirmedByRead) refreshing = refresh(expected, destination, pending === mutation)
          }),
        { timeoutMs },
      )
      await refreshing
    } catch (error) {
      if (refreshing) return
      mutation.pending = false
      const reason = rejected(error)
      if (reason) {
        mutations.delete(mutation.integrationID)
        if (!owns(expected)) return
        if (destination === "accounts" && (reason === "account-missing" || reason === "unavailable")) {
          await accountMissing(expected)
          return
        }
        if (destination === "models" && viewState().screen === "starting") issue(reason, () => back(), "error")
        else issue(reason)
        return
      }
      await reconcile(expected, mutation, destination)
    }
  }

  function save(method: Extract<ConnectMethod, { type: "key" | "external" }>, key?: string) {
    const expected = operation
    const integration = viewState().integration
    if (!integration || !owns(expected)) return
    const oldIDs = new Set(providerAccounts(integration).map(({ id }) => id))
    const request = { integrationID: expected.integrationID, location, ...(answer ? { answer } : {}) }
    return mutate(
      expected,
      "models",
      (signal) =>
        method.type === "key"
          ? api.integration.connect.key({ ...request, key: key! }, { signal })
          : api.integration.connect.external({ ...request, methodID: method.id }, { signal }),
      (detail) => providerAccounts(detail).some((row) => row.method === method.type && !oldIDs.has(row.id)),
    )
  }

  function chooseMethod(index: number) {
    const { integration, screen, busy } = viewState()
    if (!current() || screen !== "methods" || busy) return
    const method = connectMethods(integration)[index]
    if (!method) return
    const expected = navigate(operation.integrationID, "methods", integration)
    const mutation = mutations.get(expected.integrationID)
    if (mutation) {
      issue("uncertain", () => void reconcile(expected, mutation))
      return
    }
    patch({ method })
    const fields = method.type === "command" ? undefined : method.form
    if (fields) {
      const form = createConnectionForm(fields)
      if (form.fields.length) {
        patch({ form, screen: "form" })
        return
      }
      const result = validateConnectionForm(form)
      if (!result.answer) {
        issue("invalid-answer", undefined, "error")
        return
      }
      answer = Object.keys(result.answer).length ? result.answer : undefined
    }
    enter(method, expected)
  }

  function setField(key: string, value: FormValue | undefined, acknowledgement = false) {
    const { screen, method, form } = viewState()
    if (!current() || screen !== "form" || !form || !method || method.type === "command" || !method.form) return
    const field = form.fields.find((item) => item.key === key)
    if (!field || (field.type === "external") !== acknowledgement) return
    patch({ form: editConnectionForm(method.form, form, key, value), issue: undefined })
  }

  function submitForm() {
    const { screen, form, method } = viewState()
    if (!current() || screen !== "form" || !form || !method) return
    const result = validateConnectionForm(form)
    if (!result.answer) {
      const hiddenError = Object.keys(result.form.fieldErrors).some(
        (key) => !form.fields.some((field) => field.key === key),
      )
      patch({ form: result.form, issue: hiddenError ? "invalid-answer" : undefined })
      return
    }
    answer = Object.keys(result.answer).length ? result.answer : undefined
    patch({ form: undefined, issue: undefined })
    enter(method, operation)
  }

  function enter(method: ConnectMethod, expected: Operation) {
    if (!owns(expected)) return
    if (method.type === "key") {
      patch({ screen: "key" })
      return
    }
    patch({ busy: true, screen: "starting" })
    if (method.type === "external") void save(method)
    else void start(method, expected)
  }

  function submitKey(value: string) {
    const { screen, method, busy } = viewState()
    if (!current() || screen !== "key" || busy || method?.type !== "key") return
    if (!value.trim()) {
      issue("required")
      return
    }
    operation = nextOperation(operation.id, operation.integrationID)
    void save(method, value.trim())
  }

  async function start(method: Extract<ConnectMethod, { type: "command" | "oauth" }>, expected: Operation) {
    const request = { integrationID: expected.integrationID, location, methodID: method.id }
    const payload = { ...request, ...(answer ? { answer } : {}) }
    // Mark this before a delayed response is handled, even if the underlying adapter ignored abort.
    let retired = false
    let opened: ServerAttempt | undefined
    let cancelled = false
    const cancelLate = () => {
      if (!opened || cancelled) return
      cancelled = true
      cancel(expected, opened)
    }
    try {
      const server = await bounded(
        async (signal): Promise<ServerAttempt> => {
          const result: ServerAttempt =
            method.type === "oauth"
              ? { kind: "oauth", authorization: (await api.integration.oauth.connect(payload, { signal })).data }
              : { kind: "command", command: (await api.integration.command.connect(request, { signal })).data }
          opened = result
          if (retired || signal.aborted || !owns(expected)) cancelLate()
          return result
        },
        { timeoutMs },
      )
      if (!owns(expected)) {
        cancelLate()
        return
      }
      answer = undefined
      const target: Attempt = {
        operation: expected,
        server,
        deadline: attemptDeadline(server, now(), timing.maxWaitMs ?? 15 * 60_000),
        phase: initialAttemptPhase(server),
        stop: new AbortController(),
        polling: false,
        finishing: false,
        submitted: false,
        checkBeforeSubmit: false,
        settled: false,
      }
      attempt = target
      patch({
        screen: server.kind,
        authorization: server.kind === "oauth" ? server.authorization : undefined,
        busy: false,
      })
      target.expires = setTimeout(() => expire(target), Math.max(0, target.deadline - now()))
      if (target.phase === "polling") void poll(target)
    } catch (error) {
      retired = true
      cancelLate()
      if (!owns(expected)) return
      answer = undefined
      const reason = rejected(error)
      if (reason) issue(reason, back, "error")
      else {
        const retry = async () => {
          if (!owns(expected)) return
          patch({ busy: true, canRetry: false })
          try {
            const integration = await liveRead((signal) => getDetail(expected.integrationID, signal))
            if (!owns(expected)) return
            updateDetail(integration)
            back()
          } catch {
            if (owns(expected)) issue("uncertain", () => void retry(), "error")
          }
        }
        issue(error instanceof OperationTimeoutError ? "timeout" : "uncertain", () => void retry(), "error")
      }
    }
  }

  function expire(target: Attempt) {
    if (!isAttempt(target)) return
    finishAttempt(target, true)
    patch({ authorization: undefined, commandOutput: undefined, pasteBusy: false, pasteAccepted: false })
    issue("expired", () => back(), "error")
  }

  async function poll(target: Attempt) {
    if (!isAttempt(target) || target.polling) return
    if (now() >= target.deadline) {
      expire(target)
      return
    }
    target.polling = true
    retryTask = undefined
    patch({ canRetry: false, issue: undefined })
    const expected = target.operation
    const request = { integrationID: expected.integrationID, location, attemptID: attemptID(target.server) }
    const group = target.server.kind === "command" ? api.integration.command : api.integration.oauth
    let observedComplete = false
    let refreshedLate = false
    const refreshLate = () => {
      if (!observedComplete || refreshedLate) return
      refreshedLate = true
      void refresh(expected, "models", false)
    }
    try {
      const status = await liveRead(async (signal) => {
        const response = (await group.status(request, { signal })).data
        observedComplete = response.status === "complete"
        if (signal.aborted || !isAttempt(target)) refreshLate()
        return response
      }, target.stop.signal)
      if (!isAttempt(target)) {
        refreshLate()
        return
      }
      target.phase = transitionAttempt(target.phase, status.status)
      if (status.status === "pending") {
        if (target.server.kind === "command" && "message" in status) patch({ commandOutput: status.message })
        if (target.codeRejection) {
          target.phase = "awaiting-code"
          target.checkBeforeSubmit = false
          patch({ codeLocked: false })
          issue(target.codeRejection)
          target.codeRejection = undefined
        }
        if (target.phase !== "awaiting-code") target.timer = setTimeout(() => void poll(target), pollMs)
        return
      }
      finishAttempt(target, false)
      if (status.status === "complete") {
        await refresh(expected, "models")
        return
      }
      patch({ authorization: undefined, commandOutput: undefined, pasteBusy: false, pasteAccepted: false })
      issue(status.status === "expired" ? "expired" : "attempt-failed", () => back(), "error")
    } catch (error) {
      if (!isAttempt(target)) {
        refreshLate()
        return
      }
      if (rejected(error) === "unavailable") {
        finishAttempt(target, true)
        patch({ authorization: undefined, commandOutput: undefined, pasteBusy: false, pasteAccepted: false })
        issue("unavailable", () => back(), "error")
        return
      }
      target.phase = transitionAttempt(target.phase, "unreachable")
      issue("attempt-read", () => {
        target.phase = transitionAttempt(target.phase, "resume")
        void poll(target)
      })
    } finally {
      target.polling = false
    }
  }

  async function complete(value: string, paste: boolean) {
    const target = attempt
    if (
      !target ||
      !isAttempt(target) ||
      target.server.kind !== "oauth" ||
      target.finishing ||
      target.submitted ||
      target.checkBeforeSubmit
    )
      return
    const auth = target.server.authorization
    if (paste ? auth.mode !== "auto" || auth.paste !== true : auth.mode !== "code") return
    if (now() >= target.deadline) {
      expire(target)
      return
    }
    if (!value.trim()) {
      if (paste) patch({ pasteIssue: "required" })
      else issue("required")
      return
    }
    target.finishing = true
    patch(paste ? { pasteBusy: true, pasteIssue: undefined } : { codeLocked: true, busy: true, issue: undefined })
    let rejection: ConnectionIssue | undefined
    const request = { integrationID: target.operation.integrationID, location, attemptID: auth.attemptID }
    let accepted = false
    let detached = false
    const verifyDetached = async () => {
      if (detached || owner.signal.aborted || target.phase === "complete") return
      detached = true
      try {
        const result = await bounded((signal) => api.integration.oauth.status(request, { signal }), {
          signal: owner.signal,
          timeoutMs,
        })
        if (result.data.status === "complete") await refresh(target.operation, "models", false)
      } catch {
        // A closed attempt can expire without the client observing its final status.
      }
    }
    try {
      await bounded(
        (signal) =>
          api.integration.oauth.complete({ ...request, code: value }, { signal }).then(() => {
            accepted = true
            if (!isAttempt(target)) void verifyDetached()
          }),
        { timeoutMs },
      )
      target.submitted = true
    } catch (error) {
      rejection = rejected(error) ?? "uncertain"
    } finally {
      target.finishing = false
    }
    if (!isAttempt(target)) {
      if (accepted || rejection === "uncertain") void verifyDetached()
      return
    }
    if (paste) {
      patch({ pasteBusy: rejection === "uncertain", pasteIssue: rejection, pasteAccepted: !rejection })
      if (rejection === "uncertain") target.checkBeforeSubmit = true
    } else {
      patch({ busy: false })
      target.codeRejection = rejection === "uncertain" ? undefined : rejection
      target.phase = "polling"
      target.checkBeforeSubmit = true
    }
    // The server can acknowledge a code after the attempt has already settled. Only status proves completion.
    if (!target.polling) {
      clearTimeout(target.timer)
      await poll(target)
    }
  }

  async function accountMissing(expected: Operation) {
    try {
      const detail = await liveRead((signal) => getDetail(expected.integrationID, signal))
      if (owns(expected)) updateDetail(detail)
    } catch {
      // Keep the existing rows available for backing out or retrying the detail.
    }
    if (owns(expected)) {
      patch({ accountAction: undefined })
      issue("account-missing", () => void open(expected.integrationID))
    }
    if (!owner.signal.aborted) void owner.refresh().catch(() => {})
  }

  function beginAccountAction(kind: AccountAction["kind"], credentialID: string) {
    const { screen, integration, busy } = viewState()
    if (!current() || screen !== "accounts" || busy || !integration) return
    const accounts = providerAccounts(integration)
    const account = accounts.find(({ id }) => id === credentialID)
    if (!account || (kind === "activate" && accounts[0]?.id === account.id)) return
    patch({ accountAction: { kind, account, last: accounts.length === 1 }, issue: undefined, canRetry: false })
  }

  async function confirmAccountAction(value?: string) {
    const { screen, busy, accountAction } = viewState()
    if (!current() || screen !== "accounts" || busy || !accountAction) return
    const label = value?.trim()
    if (accountAction.kind === "rename" && !label) {
      issue("required")
      return
    }
    const expected = nextOperation(operation.id, operation.integrationID)
    operation = expected
    patch({ busy: true, issue: undefined, canRetry: false })
    let detail: IntegrationInfo
    try {
      detail = await liveRead((signal) => getDetail(expected.integrationID, signal))
    } catch {
      if (owns(expected)) issue("unavailable")
      return
    }
    if (!owns(expected)) return
    const accounts = providerAccounts(detail)
    const row = accounts.find((item) => item.id === accountAction.account.id)
    updateDetail(detail)
    if (!row) {
      await accountMissing(expected)
      return
    }
    // A changed last-account scope requires the user to confirm the updated consequence.
    if (accountAction.kind === "remove" && accountAction.last !== (accounts.length === 1)) {
      patch({ accountAction: { ...accountAction, account: row, last: accounts.length === 1 }, busy: false })
      return
    }
    const mutation = { action: accountAction, label }
    if (accountChanged(detail, mutation)) {
      patch({ accountAction: undefined, busy: false })
      return
    }
    await mutate(
      expected,
      "accounts",
      (signal) => accountWrite(api, mutation, signal),
      (next) => accountChanged(next, mutation),
    )
  }

  if (current()) {
    owner.signal.addEventListener("abort", dispose, { once: true })
    stopObserving = owner.observe()
    void discover()
  } else dispose()

  return {
    view() {
      const { form, ...state } = viewState()
      const { integration } = state
      const catalog = discovery() === "ready" ? data.location.integration.list(location) : undefined
      if (catalog !== listed) {
        listed = catalog
        integrations = (catalog ?? [])
          .filter(
            (row) => row.metadata?.source !== "mcp" && (row.id !== "opencode-go" || providerAccounts(row).length > 0),
          )
          .sort(compareProviders)
      }
      const detail = integration ? catalog?.find((item) => item.id === integration.id) : undefined
      const liveDetail = detail && detail !== catalogAtDetail ? detail : integration
      const accounts = liveDetail ? providerAccounts(liveDetail) : []
      return {
        ...state,
        integration: liveDetail,
        discovery: discovery(),
        integrations,
        methods: connectMethods(integration),
        fields: form?.fields ?? [],
        answers: form?.answers ?? {},
        fieldErrors: form?.fieldErrors ?? {},
        accounts,
        environment: liveDetail ? providerEnvironment(liveDetail) : [],
        activeID: accounts[0]?.id,
        candidates: integration && state.screen === "models" && current() ? owner.candidates(integration.id) : [],
      }
    },
    dispose,
    discover: () => void discover(),
    open: (id) => void open(id),
    back,
    chooseMethod,
    setField,
    acknowledge: (key) => setField(key, true, true),
    submitForm,
    submitKey,
    submitCode: (value) => void complete(value, false),
    submitPaste: (value) => void complete(value, true),
    retry() {
      if (current() && viewState().canRetry) retryTask?.()
    },
    addAccount() {
      const { screen, integration, busy } = viewState()
      if (!current() || screen !== "accounts" || busy || !integration || !connectMethods(integration).length) return
      returnTo = "accounts"
      navigate(operation.integrationID, "methods", integration)
    },
    beginAccountAction,
    cancelAccountAction() {
      if (current() && !viewState().busy) patch({ accountAction: undefined, issue: undefined, canRetry: false })
    },
    confirmAccountAction: (label) => void confirmAccountAction(label),
    refreshModels() {
      const { screen, busy } = viewState()
      if (current() && screen === "models" && !busy) void refresh(operation, "models")
    },
    selectModel(key) {
      if (!current() || viewState().screen !== "models") return false
      if (owner.select(operation.integrationID, key)) return true
      issue("selection-unavailable", () => void refresh(operation, "models"))
      return false
    },
  }
}
