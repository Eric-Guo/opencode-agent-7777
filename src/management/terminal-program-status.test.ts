import { expect, test } from "bun:test"
import { Terminal } from "@xterm/xterm"
import { terminalProgramStatus, type ProgramStatus } from "./terminal-program-status"

function fixture() {
  const terminal = new Terminal()
  const updates: (ProgramStatus | null)[] = []
  const replies: string[] = []
  const status = terminalProgramStatus(terminal.parser, {
    show: (value) => updates.push(value),
    reply: (text) => replies.push(text),
  })

  return {
    terminal,
    selected: () => updates.at(-1),
    replies,
    status,
    write: (text: string) => new Promise<void>((resolve) => terminal.write(text, resolve)),
    osc: (body: string) => new Promise<void>((resolve) => terminal.write(`\x1b]7501;${body}\x1b\\`, resolve)),
  }
}

test("xterm ranks records, inherits app identity and clears only the selected subtree", async () => {
  const f = fixture()
  try {
    await f.write("\x1b]75")
    await f.write("01;state=idle:id=parent:app=opencode\x07")
    await f.osc("state=working:id=parent/a")
    await f.osc("state=blocked:id=parent/a/nested:kind=auth:progress=0:msg=Y2Fmw6k=")
    await f.osc("state=error:id=parent/b")
    expect(f.selected()).toMatchObject({
      id: "parent/a/nested",
      app: "opencode",
      msg: "café",
      kind: "auth",
      progress: 0,
    })

    await f.osc("state=blocked:id=parent/c:progress=100")
    expect(f.selected()).toMatchObject({ id: "parent/c", progress: 100 })
    await f.osc("state=clear:id=parent/c")
    expect(f.selected()?.id).toBe("parent/a/nested")
    await f.osc("state=clear:id=parent/a")
    expect(f.selected()?.id).toBe("parent/b")

    await f.osc("state=blocked:id=/invalid")
    await f.osc("state=blocked:msg=G1s=")
    await f.osc("state=blocked:msg=/w==")
    await f.osc("state=blocked:unknown=" + "x".repeat(4096))
    expect(f.selected()?.id).toBe("parent/b")

    await f.osc("state=clear")
    expect(f.selected()).toBeNull()
  } finally {
    f.terminal.dispose()
  }
})

test("xterm bounds records and retires transient status without reviving it after exit", async () => {
  const f = fixture()
  try {
    await f.osc("state=blocked:id=old")
    await f.write(Array.from({ length: 256 }, (_, id) => `\x1b]7501;state=working:id=r${id}\x07`).join(""))
    expect(f.selected()?.id).toBe("r255")
    await f.osc("state=done:id=final")
    await f.write("\x1b]133;A\x07")
    await f.osc("state=clear:id=final")
    expect(f.selected()).toBeNull()

    await f.osc("?")
    expect(f.replies).toEqual([
      "\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\",
    ])
    await f.osc("state=blocked")
    const last = f.write("\x1b]7501;state=working\x07\x1b]7501;state=done\x07")
    f.status.finish()
    await last
    expect(f.selected()?.state).toBe("done")
    await f.osc("state=blocked")
    expect(f.selected()?.state).toBe("done")
    await f.osc("?")
    expect(f.replies).toHaveLength(1)

    await f.write("\x1bc")
    expect(f.selected()).toBeNull()
  } finally {
    f.terminal.dispose()
  }
})
