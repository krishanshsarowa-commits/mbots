# M Bots 2.0 · Section B.01 · Nothing OS design preview

**Approved for a design preview · 14 December 2026** · [Review the result](V2-B01-CHECKPOINT.md) · [Section B roadmap](../SECTION-B.md)

**Outcome · 14 December 2026** — The owner accepted the preview with one revision to the original brief below. The approved pixel characters use colour by default and have a Mono option. See the [approved faces](v2-b01/captures/faces-dark-1100.png) and [B.02 plan](V2-B02-PLAN.md).

**Decision for this bucket** — Can a busy owner tell who is working, what needs a decision and which app is connected at a glance, even in a small window?

## Scope

Gemini 4 Neon will prepare an isolated, clickable design preview with fictional data. GPT 6.3 Astra will review legibility, interaction, accessibility and fit against the existing desktop app. The owner will decide which details to keep or revise before B.02.

Keep the production app, database, accounts, network connections and branches unchanged during this preview. The preview will simulate actions locally. It will never send a message, install a provider, pair a device or request a real credential.

## One story across three screens

**1 · Team and chat** — [Current chat reference](b2/chat-conversation-dark.png)

Open Bramble, the Sales Executive, from the pinned row. Bramble is preparing a reply for Northstar Studio. Show the draft in the existing conversation, then switch between working and waiting for approval. Keep the composer, active bot, role and current thread visible. A user should reach another bot in one selection without losing a draft.

**2 · Morning Briefing** — [Current briefing reference](b7/morning-briefing-light.png)

Bring the pending reply to the top. Show who proposed it, the account, recipient, message and attached price sheet. Offer **Review in chat**, **Decline** and an explicit approval action. Let the owner decline, return to Bramble and see the same decision in both places. A simulated failure should explain what happened and how to recover.

**3 · Connected Apps** — [Current connections reference](b5/connected-apps-light.png)

Group connected apps and available apps. Show Gmail connected, Slack needing attention and Google Calendar available. Open Gmail to see which bots have access. Show how to change one bot to **Read only** and confirm the result. Keep custom connections accessible. Use the eight existing integrations only.

## Design details to review

- **Navigation** — A compact section rail with readable labels and a contextual list. Preserve pinned bots, channels and the one-click route to the main chat. At 760 pixels wide, collapse the secondary list on demand and keep the active task visible. Show future destinations in a separate navigation map so the preview contains no dead controls.
- **Type and colour** — Use the supplied Nothing OS references for the monochrome surfaces, dot-matrix display type, soft corners and sparing red accent. Reserve the dotted face for short headings or a count. Keep names, prices, drafts and controls in readable system text. Retain light, dark and system preferences.
- **Faces** — Show three distinct monochrome bot silhouettes. Include a small expression sheet for idle, sleeping, thinking, active work, waiting, success and error. Demonstrate the waiting and failure states at sidebar size with motion disabled. Use plain status labels alongside expressions.
- **Icons** — Present Gmail, Google Calendar, Slack, Notion, HubSpot, Stripe, QuickBooks and Google Sheets as distinct monochrome marks in circles. Keep app names visible. Give custom connections a predictable fallback with initials or a local symbol.
- **Interaction** — Show hover, keyboard focus, disabled and busy states. Restore focus after dismissing details. Keep approval controls reachable while long content scrolls. Avoid continuous movement on idle screens.

## What the owner will review

1. A clickable walkthrough of the three screens with a reset option and clear simulated actions.
2. Light and dark captures at 1100×720 and 760×520, plus the bot and icon sheets.
3. A short record of whether the owner could identify a waiting bot, decline the pending message, find Gmail permissions and return to the same draft without guidance.
4. A list of typography, spacing, icons, controls and transitions to carry into B.02, with any remaining issues. Record the existing [B7 performance baseline](B7-CHECKPOINT.md) separately from preview observations.

**Checkpoint** — Accept the design direction or identify changes to it. B.02 gets its own implementation plan and approval before production work starts.
