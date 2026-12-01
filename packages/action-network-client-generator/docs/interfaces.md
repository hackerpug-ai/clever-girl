# Interface reference

The generator reads one of two service interfaces. tRPC through its fetch adapter is the default.
An app built with `@hono/zod-openapi` is the alternative.

Both interfaces produce the same normalized contract: a list of operations, each with a name, a
Rex action name, a title, a description, keywords, an input schema, an optional output schema, and
a transport that says how to call it. The compiled program and the generated Lua actions are the
same for both.

## tRPC through the fetch adapter (default)

The default is `interface: "trpc"`, selected by omitting the field or writing it explicitly. The
service `module` names the file that exports the router. The router must be a tRPC v11 router served
with `@trpc/server/adapters/fetch`; `fetchRequestHandler` is the adapter the tests use.

### How the router is read

The reader takes the procedures from the router's own definition (`router._def.procedures`). For
each procedure it reads:

- the type, `query` or `mutation`; subscriptions are skipped;
- the input schemas, which are combined with `z.intersection` when a procedure has more than one;
- the output schema, when the procedure declares one;
- the metadata `title`, `description`, `keywords` and `actionName`.

The operation name is the procedure name, including a dot for a nested procedure. Every Rex action
name is `<service prefix>_<operation segment>`, even when tRPC metadata supplies `actionName`. The
prefix is the service's `actionPrefix`, its `name`, or the first 8 characters of its `uuid`. The
segment is the tRPC metadata `actionName` when present, otherwise the operation name; OpenAPI always
uses the operation name.

One rule normalizes both parts, in this order: put `_` between a lowercase letter or digit and the
uppercase letter after it; change the text to lowercase; change each run of characters other than
`a-z` and `0-9` to one `_`; remove leading and trailing `_`; cut to 64 characters; remove trailing
`_` again; use `operation` when nothing is left. Service `my-service` and procedure `getUser` give
`my_service_get_user`. The metadata `title`, `description` and `keywords` fall back to a humanized
procedure name, the title and the procedure name.

### How a call is sent

| Procedure type | Request |
| --- | --- |
| `query` | `GET <url>/<procedure>?input=<url-encoded JSON>` |
| `mutation` | `POST <url>/<procedure>` with `content-type: application/json` and the JSON input as the body |

The URL is the configured service URL with no trailing slash, for example
`https://api.example.com/trpc`. A procedure named `items.byId` is requested at
`/trpc/items.byId`. The client never batches requests, so the service does not need batch support.

The client sets `User-Agent` from `userAgent`, adds the resolver's headers (including
`Authorization` when `auth` is configured), and validates the input before it builds the request.
`fromLua` repairs the empty Lua table `{}` into `[]` for array arguments before Zod validates them.

### How a reply is read

A tRPC reply must be a JSON object with `result.data` or `error`. The client parses the body,
validates `result.data` against the declared output schema, and returns the parsed value. The
compiled program parses the reply and prints it as JSON again, so number formatting on the wire is
not preserved: `1.0` becomes `1`.

Extra reply keys are kept only when the reply passes output validation: the operation has no output
schema, or its embedded schema allows additional properties. A tRPC `.output(z.object({ ... }))` is
embedded with `additionalProperties: false`, so a reply with an extra key is refused with
`invalid_response` and the reason `output_validation`. An `error` reply becomes `service_error` with
`reason` equal to `error.data.code` when it is a string, else `error.code` when it is a string, else
`service_error`; a numeric `error.code` alone gives `service_error`. A non-JSON body or a missing
`result.data` becomes `invalid_response`.

## OpenAPI through `@hono/zod-openapi` (alternative)

The `openapi` interface is selected by `interface: "openapi"` on the service or at the top level.
The service `module` names the file that exports the `OpenAPIHono` app. For a named export, set
`exportName` to the name the module actually exports, such as `api` for `export const api = ...`.
`app` is only a fallback: the builder tries the `exportName` export (`default` when the field is
unset), then `router`, then `app`. A module whose only export is `api` fails with
`contract_read_failed` when `exportName` is `app`. The reader calls the app's own
`getOpenAPIDocument` and reads the paths it returns.

### How the app is read

- Paths and the methods `GET`, `POST`, `PUT`, `PATCH` and `DELETE` become operations. Other methods
  are ignored.
- The operation name is `operationId`, or the generated name when `operationId` is absent or blank:
  the lowercase HTTP method, `_`, and the path's non-empty segments with braces removed, joined by
  `_`; a path with no segments uses `root`. For `GET`, `/` produces `get_root`, `/items/` produces
  `get_items`, and `/items/{id}` produces `get_items_id`. The operation name itself is not
  normalized: `GET /user-profile/{userId}` has the operation name `get_user-profile_userId` and the
  action segment `get_user_profile_user_id`.
- The title is `summary`, or the operation name when `summary` is missing or blank. The description
  is `description`, or the title when `description` is missing or blank; a route that supplies only
  a summary uses that summary as its description. The keywords are `operationId` or the operation
  name.
- Path, query and header parameters, plus a JSON request body, become one Zod object for the
  operation's input. Required parameters are required properties; optional parameters are optional.
  The body is an input property named `body`.
- The output schema comes from the first concrete `2xx` status, sorted as text, whose
  `application/json` content supplies a schema. A `2xx` response whose JSON content has no schema is
  skipped: with no schema on `200` and a string schema on `201`, the reader uses the `201` schema. A
  concrete status is `2` and two more digits, so `2XX` is ignored.
- Component references are rewritten from `#/components/schemas/` to `#/$defs/`, and nullable
  schemas are normalized before conversion.

### How a call is sent

The client calls the route's own method and path:

- Path parameters replace `{name}` with the URL-encoded input value.
- Query parameters are set on the URL. A non-string value is encoded as JSON.
- Header parameters become request headers, except reserved names (see below).
- A request body is sent as JSON from the input's `body` property.

An operation is mutating when its method is not `GET`. A non-2xx reply becomes `service_error` with
`reason: "http_<status>"`. A `2xx` JSON reply is validated against the output schema.

### Reserved headers

`Authorization` is reserved on every OpenAPI route. The service's own configured header names are
also reserved, in every letter case. A reserved header is never an action argument, and action input
never supplies its value. This holds even if a route declares the header parameter as required; such
a parameter is ignored when the contract is read, and the route still gets an action.

The client adds `user-agent` to every request and `content-type: application/json` to every request
with a JSON body, even when an optional reference for that header is unset. On those requests the
client's value is the only one sent. It replaces a configured value or an action input value,
however the header name is capitalized. A request with no body keeps the configured `Content-Type`.

## Limits of the compiled program

- The program stores each operation's input and output schemas as JSON Schema. At startup it
  converts them back to Zod. When that conversion fails, the affected side is left unconstrained
  and is not validated; the call still runs.
- In the OpenAPI interface, a parameter or request body schema that Zod cannot convert, such as one
  with `if` and `then`, stops the build with `contract_read_failed`. A response schema that Zod
  cannot convert is dropped, so replies for that operation are not validated.
- A tRPC input schema that cannot be serialized to JSON Schema at all fails generation with
  `generation_failed`; a tRPC output schema that cannot be serialized is dropped.
- In unbundled mode the builder still writes one combined `actions.lua` that declares the actions
  for every service. Each service's actions call that service's own program, so the program must
  exist at the path recorded in the Lua file. The repository's tests call unbundled programs
  directly rather than through Rex; run one unbundled action through your own Rex deployment to
  confirm that binding.
- Each call uses two processes. The program starts a copy of itself, the helper, which makes the
  request. This keeps Bun's own messages out of the program's output, for example when a compressed
  reply is corrupt.
  - When the program ends, even if it is killed, the helper stops and its request closes.
  - When the helper dies before it reports a result, a query returns `service_unavailable` with the
    reason `network_error`. A state-changing call returns `unknown_outcome` with the reason
    `connection_lost_after_send`, because the service may have applied it.
  - When the helper cannot start, the program makes the call itself. Only then can a corrupt
    compressed reply make Bun print a line, such as `Decompression error: ZlibError`, before the JSON
    error.
- Only `trpc` and `openapi` are accepted as an interface. There is no MCP transport and no
  third, plain-Zod interface.
