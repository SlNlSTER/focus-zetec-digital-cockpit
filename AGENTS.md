<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Bench telemetry architecture
- Keep the Python server local and independent of hosted SSR; the prototype must run offline without cloud services.
- Preserve flat nullable wire measurements with separate timestamp/validity maps; source timestamps, not receipt time, determine freshness.
- Treat each WebSocket connection as a sequence epoch and retain prior sample age across reconnects; restart counters must not revive stale measurements.
- Keep warning values boolean-or-null and expose their validated signal records; missing data must never confirm an inactive fault.
- Gate all simulator mutations with explicit bench-testing mode and a non-external source; UI disabling alone is insufficient isolation.
- Enforce strict three-origin separation (`simulated`, `recorded`, `vehicle`) in both providers and validators so recorded or simulated frames can never be labelled as live vehicle telemetry.
- Prerender the public dashboard and bundle fonts locally; the Pi serves only the static artifact using the independent deployment tooling.
- Use one backend worker with an event-loop connection cap and a receive task; disconnects must release slots promptly.
- Keep standalone process supervision under deploy/ using Python's standard library and owned process groups; this avoids hosted-runtime dependencies and prevents shutdown from killing unrelated browser sessions.
- Give explicit launch-query endpoints precedence over saved browser preferences without persisting them; local kiosk launches must not inherit a stale remote endpoint.
- Keep vendor CAN mappings immutable and interpretations in a separate allowlist; ambiguous endian/semantic definitions must never populate accepted telemetry.
- Decode offline CAN into a strict adapter before the existing replay transport; sparse event caches preserve source age and reset at loops without simulator fallback.
- Carry bounded optional CAN diagnostics outside measurement health counts and gate prerecorded UI actions separately from telemetry overrides; navigation never transmits messages.
