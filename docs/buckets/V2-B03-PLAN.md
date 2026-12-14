# M Bots 2.0 · B.03 · Expressive bot avatars

**Approved for implementation · 14 December 2026** · [Review B.03](V2-B03-CHECKPOINT.md) · [Section B](../SECTION-B.md) · [Approved desktop](V2-B02-CHECKPOINT.md) · [Colour reference](v2-b01/captures/faces-dark-1100.png) · [Mono reference](v2-b01/captures/faces-mono-light-1100.png)

**Owner decision** — With 50 bots and motion turned off, can you spot who needs your approval, who is still working and whose task failed without opening a chat?

## What you would see

Bramble asks to send a Northstar follow-up. The pinned row, Team and chat all show Bramble **Waiting for approval**. Cobalt finishes a separate task. Bramble keeps waiting. Select **Review in chat** from Briefing to see the original draft. Declining it leaves a clear decision in the conversation and never triggers a smile.

### Approved choices

1. **Preserve saved choices.** Keep every bot’s character and selected colour. For new hires, use the approved sky-blue cat, yellow robot and lilac dumpling as the defaults for Bramble, Cobalt and Mochi. Add Lilac alongside the eight existing swatches. Give the other nine characters the same pixel style while preserving their silhouettes. **Settings → Appearance → Bot faces** switches the whole app between **Colour** (default) and **Mono**. Switching back restores the chosen colours.
2. **Define Sleeping as 15 minutes of observed inactivity.** The app has no separate sleep signal. Start counting only once activity is known in the current session. New work or a request wakes the face immediately. This is a visual cue only. The bot can still receive messages and run schedules. An unavailable provider or a paused schedule alone never means Sleeping.

## How expressions follow work

| Face and label | When to show it |
|---|---|
| Waiting for approval | An unresolved request belongs to this bot. Keep it visible until the last such request is resolved, even when other work finishes. |
| Working | The bot is writing a reply, using a tool, carrying out delegated work or running a schedule. |
| Thinking | A live thinking event is current and no other job is actively working. Use the event type alone. Never read or display private reasoning to choose an expression. |
| Error | A task or action failed. Keep the explanation on the affected item. A retry or acknowledgement clears its alert. |
| Completed | Show a smile for two seconds after a new, confirmed success. Never replay it from history or after a stop, cancellation or decline. |
| Sleeping | The 15 minutes have elapsed with no work or unresolved issue. |
| Resting | The bot is idle. A stopped task keeps its **Stopped** label in the conversation. |

Read the table from top to bottom when activities overlap. Each task keeps its own status. An unrelated success cannot clear an error or an approval. A delegated request identifies the acting bot and still opens the manager’s original thread or channel. Old messages and completed runs keep their recorded outcomes. If activity is unknown, keep a neutral face and show the actual setup or connection issue.

## Build order

The `b-v2-03-avatars` branch starts from `98f88c4` on the approved B.02 line. The application matches `f6047d7` and includes the [review evidence](v2-b02/index.html) from `b131e0e`. Gemini 4 Neon builds this bucket. GPT 6.3 Astra reviews it independently.

1. **Draw the faces.** Adapt the [approved artwork](v2-b01/index.html) in the [local sprite renderer](../../src/minions/) and [shared avatars](../../src/ui/Avatar.tsx). Use original local SVGs, clear eyes and mouths, and quiet circular backgrounds. Keep the smallest stacked channel faces static. Check the appearance picker and saved identities before wiring in activity.
2. **Connect real activity.** Reuse the [existing event types](../../src/lib/api.ts) and [stores](../../src/stores/). Track each bot and task by ID. Ignore stale or duplicate events. Preserve B.02 draft handling and approval links. Keep scheduled work lazy-loaded. Use one shared deadline for timed changes and avoid polling or rerendering the team on every text update.
3. **Apply consistently.** Cover Team, pins, chat, channels, profiles, delegation, Briefing, schedules, hiring, Architect and the org chart. Save the display preference using [local settings](../../src/lib/tauri.ts). Give live faces a plain status label and an accessible name without duplicate announcements. Only thinking and working may move. Honour reduced motion and offer a static option.

## Review checkpoint

- Compare all 12 characters across seven expressions in Colour and Mono, in light and dark. Inspect 28 px faces, smaller stacks and larger profile views. Switch modes, restart and confirm identities, swatches and preferences survive.
- Run the Northstar example with a disposable test connector. Test two pending requests, a channel handoff, a delayed event, a failed send, retry, stop and restart. Advance a test clock across both timing boundaries. Confirm no idle animation and no false completion.
- Repeat the [B.02 walkthrough](v2-b02/verify.mjs) at 1100 × 720 and 760 × 520. Check keyboard focus, reduced motion, long names and missing providers. Run frontend checks, Rust checks, relevant native smoke tests and platform CI. Compare the [50-bot baseline](v2-b02/performance.json) for startup, memory, chat switching and bundle size. Keep the median under two seconds and each installer under 100 MB.
- Present paired screenshots, a live activity walkthrough and a record of simulated cases and remaining gaps. Pause for owner review before B.04.

This bucket keeps permissions, provider behaviour, scheduling, stored business data and the database schema unchanged. Marketplace icons belong to B.04. No merge, release or preview publication is included.

**Outcome · 14 December 2026** — The owner approved the [B.03 checkpoint](V2-B03-CHECKPOINT.md) and authorised planning for [B.04](V2-B04-PLAN.md). Implementation of B.04 requires a separate decision.
