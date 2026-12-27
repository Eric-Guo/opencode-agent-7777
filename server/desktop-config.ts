import { Option, Schema } from "effect"
import { BridgeError } from "./nexus"

const decode = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      port: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65535 })),
      password: Schema.NonEmptyString,
    }),
  ),
)

// Desktop's enrollment-specific client password is for ordinary API clients.
// The host's own private relay and its credentials stay with Desktop.
export function desktopConnection(text: string) {
  const config = decode(text)
  if (Option.isNone(config))
    throw new BridgeError(503, "Check the Desktop service config. It must include a port and API password.")
  return { url: "http://127.0.0.1:" + config.value.port, password: config.value.password }
}
