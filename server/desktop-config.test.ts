import { expect, test } from "bun:test"
import { desktopConnection } from "./desktop-config"

test("the Desktop config grants access only to the loopback API", () => {
  const connection = desktopConnection(
    JSON.stringify({ port: 4100, hostname: "elsewhere.example", password: "fixture" }),
  )
  expect(connection).toEqual({ url: "http://127.0.0.1:4100", password: "fixture" })
  for (const port of [0, 1.5, 65536, "4100"])
    expect(() => desktopConnection(JSON.stringify({ port, password: "fixture" }))).toThrow("Desktop")
  expect(() => desktopConnection('{"port":4100}')).toThrow("Desktop")
  expect(() => desktopConnection('{"port":4100,"password":""}')).toThrow("Desktop")
  expect(() => desktopConnection("malformed")).toThrow("Desktop")
})
