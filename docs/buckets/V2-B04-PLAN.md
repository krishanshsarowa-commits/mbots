# M Bots 2.0 · B.04 · Connected Apps and Nothing OS icons

**Approved for implementation · 14 December 2026** · [Section B](../SECTION-B.md) · [Approved avatars](V2-B03-CHECKPOINT.md) · [Builder checklist](../superpowers/plans/2026-12-14-connected-apps.md)

**Owner decision** — Can you find Gmail, see which bots can use it and change what Sales may do without losing the Northstar draft?

## What you would see

Open **Apps** from the rail. Search for Gmail, connect the test account and open **Permissions**. Bramble’s face, Sales role and access level appear together. Change access here or in Bramble’s profile. Both places show the same saved choice. Return to the original conversation with the draft intact.

| Approved design reference | How it carries into the desktop app |
|---|---|
| [Full workspace](v2-b01/captures/apps-dark-1100.png) · [Compact workspace](v2-b01/captures/apps-light-760.png) | A collapsible list shows All integrations, Connected, Available and Custom with counts and quick access. Search narrows the results. Two columns become one at compact width. Keep the connection state and next action visible. |
| [App icons](v2-b01/captures/icons-dark-1100.png) | Use distinct circular monochrome marks for Gmail, Slack, Google Calendar, Notion, HubSpot, Stripe, QuickBooks and Google Sheets. Show custom tools with initials or a plug and a readable name. Use the same marks in profiles and approval cards, independent of bot colours. |
| [Bot permissions](v2-b01/captures/permissions-dark-1100.png) | **Off** prevents access. **Read only** permits reads. **Can act** allows a bot to request changes. Sensitive actions still require your approval. |

## Approved choices

1. **Make Apps a full workspace.** Keep the existing shortcuts from Settings and bot profiles. A shortcut opened during a task should take you back to the same conversation, draft and keyboard position when you close it.
2. **Keep connection and permission separate.** Preserve saved access on upgrade. New connections start with every bot Off. A failed connection shows **Needs attention** and an action to repair it. Explicitly disconnecting clears that connection’s grants. Connecting again requires fresh permission.
3. **Show the effect on pending work.** If you switch Sales to Read only or Off, or disconnect Gmail while a send awaits approval, block approval in Team and Briefing. Explain why, keep Decline available and provide a way to review access. Keep completed history intact.

## Build order

Gemini 4 Neon builds on `b-v2-04-connected-apps` from `17927f4`. The application source matches the approved B.03 build at `1791d44`. GPT 6.3 Astra independently reviews the result.

1. Bring the approved local icons into the app and check all eight at 40 px and 26 px, including small uses in conversation history.
2. Build the searchable workspace around the existing Composio sign-in and Direct MCP setup for web endpoints and local commands. Preserve connection tests, credential controls and error recovery. Before disconnecting, show which bots will lose access and ask for confirmation.
3. Share the permission controls with bot profiles. Verify that access changes reach pending requests, including delegated work, and that a failed save leaves the previous choice visible.

## Owner checkpoint

- **Northstar** — Connect test Gmail. Confirm Sales can read but cannot send. Choose Can act, decline a request in Briefing and see the outcome in chat. Change access while a second request waits. Verify zero deliveries. Approve one fresh request to an isolated test inbox and verify exactly one delivery. Disconnect and reconnect. Verify all bots start Off.
- **Recovery** — Repair a simulated Slack sign-in failure, add a custom tool, restart and check saved access. Compare all eight icons and the custom icons in light and dark. Check keyboard navigation, long names and reduced motion at 1100 × 720 and 760 × 520 with 50 bots.
- **Evidence** — Present screenshots, the walkthrough, test and platform results, and a comparison with [B.03 performance](v2-b03/performance.json). Distinguish live, simulated and untested cases. Pause for owner review before B.05.

This bucket covers the existing eight integrations and custom connections. Catalogue expansion, agent and skill stores, AI providers, computer pairing, release and merge decisions stay outside B.04.
