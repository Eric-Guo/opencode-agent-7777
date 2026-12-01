import { describe, expect, test } from "bun:test"
import type { FormInfo, PermissionRequest } from "@opencode/client/promise"
import { firstSessionRequest, isRoutedForm, sessionTreeIDs } from "./session-request-tree"

const sessions = [
  { id: "root" },
  { id: "child", parentID: "root" },
  { id: "grand", parentID: "child" },
  { id: "sibling", parentID: "root" },
  { id: "other" },
]
const tree = sessionTreeIDs(sessions, "root")

const permission = (id: string, sessionID: string): PermissionRequest => ({
  id,
  sessionID,
  action: "read",
  resources: [],
})
const form = (id: string, sessionID: string, kind: string): FormInfo => ({
  id,
  sessionID,
  title: id,
  metadata: { kind },
  fields: [{ key: "q0", type: "string" }],
})

describe("sessionTreeIDs", () => {
  test("visits the selected branch breadth first", () => {
    expect([...tree]).toEqual(["root", "child", "sibling", "grand"])
    expect([...sessionTreeIDs(sessions, "child")]).toEqual(["child", "grand"])
  })

  test("includes the selected root even when missing from the recent page", () => {
    expect([...sessionTreeIDs(sessions.slice(1), "root")]).toEqual(["root", "child", "sibling", "grand"])
  })

  test("without a selected session the tree is empty", () => {
    expect([...sessionTreeIDs(sessions)]).toEqual([])
  })

  test("overlapping recent and ancestry records and a cycle visit each session once", () => {
    const records = [...sessions, ...sessions, { id: "root", parentID: "grand" }]
    expect([...sessionTreeIDs(records, "root")]).toEqual(["root", "child", "sibling", "grand"])
  })
})

describe("firstSessionRequest", () => {
  const first = permission("first", "sibling")
  const second = permission("second", "sibling")
  const grand = permission("third", "grand")
  const root = permission("root-request", "root")
  const requests = { sibling: [first, second], grand: [grand], root: [root] }

  test("prefers root permissions, then shallower descendants", () => {
    expect(firstSessionRequest(tree, requests)).toBe(root)
    expect(firstSessionRequest(tree, requests, (item) => item !== root)).toBe(first)
    expect(firstSessionRequest(tree, { grand: [grand] })).toBe(grand)
  })

  test("checks each request once and stops at the first match", () => {
    const checked: string[] = []
    const result = firstSessionRequest(tree, requests, (item) => {
      checked.push(item.id)
      return item === second
    })
    expect(result).toBe(second)
    expect(checked).toEqual(["root-request", "first", "second"])
  })

  test("ignores filtered permissions and other session trees", () => {
    expect(firstSessionRequest(tree, requests, () => false)).toBeUndefined()
    expect(firstSessionRequest(tree, { other: [permission("other", "other")] })).toBeUndefined()
  })

  const unsupported = form("ignore", "root", "integration")
  const search = form("search", "child", "websearch.provider")
  const question = form("ask", "child", "question")
  const input = form("input", "root", "mcp-elicitation")

  test("skips unsupported forms when routing child requests", () => {
    expect(firstSessionRequest(tree, { root: [unsupported] }, isRoutedForm)).toBeUndefined()
    expect(firstSessionRequest(tree, { root: [unsupported], child: [search, question] }, isRoutedForm)).toBe(search)
  })

  test("preserves request order across supported form kinds", () => {
    expect(firstSessionRequest(tree, { child: [search, question] }, isRoutedForm)).toBe(search)
    expect(firstSessionRequest(tree, { child: [question, search] }, isRoutedForm)).toBe(question)
    expect(firstSessionRequest(tree, { root: [input], child: [question] }, isRoutedForm)).toBe(input)
  })

  test("finds nested questions", () => {
    const nested = form("ask-grand", "grand", "question")
    expect(firstSessionRequest(tree, { grand: [nested] }, isRoutedForm)).toBe(nested)
  })
})
