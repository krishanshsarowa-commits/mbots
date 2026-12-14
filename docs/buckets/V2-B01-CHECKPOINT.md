# M Bots 2.0 · B.01 design review

[Open the interactive preview](v2-b01/index.html) · [Section B](../SECTION-B.md) · [Approved brief](V2-B01-PLAN.md)

**Approved · 14 December 2026** — The owner accepted the Nothing OS design after the avatar revision. Use colour by default for the pixel characters, offer **Mono**, and keep the surrounding interface and app icons monochrome with red reserved for attention. The [B.02 plan](V2-B02-PLAN.md) covers the desktop interface. B.03 will connect the approved faces to actual activity.

## Avatar review

[OpenBot’s release notes](https://openbot.run/changelog) describe how a bot keeps its identity while its gaze and expression change with activity. The owner's sample adds stepped silhouettes, large dark eyes and a small mouth. In the first M Bots preview, a red ring and corner badge competed with the expression at small sizes.

- In **Team**, compare Bramble’s pointed ears, Cobalt’s two antennae and Mochi’s curled tuft in the pinned row and the team list. The same sky blue, yellow and lilac identify them in both places. The status text beside each face still explains what needs attention.
- In **Design → Faces**, switch between **Colour** and **Mono**. Check the seven expressions with motion off, especially waiting and failed delivery at 28 px. Only thinking and working move when motion is on.
- Return to **Team** and use Bramble’s activity menu to compare waiting, working and failed delivery alongside the draft.

## Walkthrough evidence

The owner approved the design as a whole. The checks below describe what the offline tests verified. Individual walkthrough observations and completion times were not recorded. All names, files, app connections and messages are fictional. No message can leave the preview. **Reset** restores the initial scenario and keeps your theme, motion and avatar palette choices. Reloading clears every choice.

| Task | Verified in the preview |
|---|---|
| Identify the pending decision. | Bramble shows the Northstar reply and a waiting state. |
| Decline the reply in Briefing. | The originating chat shows the decline and allows revision. |
| Change Bramble’s Gmail access to Read only. | Sending is disabled in both Team and Briefing. |
| Switch bots and channels with unfinished text. | Returning to the chat restores the same draft. |

## Screens and design sheets

| View | 1100 × 720 | 760 × 520 |
|---|---|---|
| Team and chat | [Light](v2-b01/captures/team-light-1100.png) · [Dark](v2-b01/captures/team-dark-1100.png) | [Light](v2-b01/captures/team-light-760.png) · [Dark](v2-b01/captures/team-dark-760.png) |
| Morning Briefing | [Light](v2-b01/captures/briefing-light-1100.png) · [Dark](v2-b01/captures/briefing-dark-1100.png) | [Light](v2-b01/captures/briefing-light-760.png) · [Dark](v2-b01/captures/briefing-dark-760.png) |
| Connected Apps | [Light](v2-b01/captures/apps-light-1100.png) · [Dark](v2-b01/captures/apps-dark-1100.png) | [Light](v2-b01/captures/apps-light-760.png) · [Dark](v2-b01/captures/apps-dark-760.png) |

| Detail | Light | Dark |
|---|---|---|
| Three bots and seven expressions | [Faces](v2-b01/captures/faces-light-1100.png) | [Faces](v2-b01/captures/faces-dark-1100.png) |
| Same faces in monochrome | [Mono](v2-b01/captures/faces-mono-light-1100.png) | [Mono](v2-b01/captures/faces-mono-dark-1100.png) |
| Eight app marks and custom icons | [Icons](v2-b01/captures/icons-light-1100.png) | [Icons](v2-b01/captures/icons-dark-1100.png) |
| Current and planned destinations | [Map](v2-b01/captures/map-light-1100.png) | [Map](v2-b01/captures/map-dark-1100.png) |
| Gmail permissions | [Permissions](v2-b01/captures/permissions-light-1100.png) | [Permissions](v2-b01/captures/permissions-dark-1100.png) |
| Embedded layout at 712 × 610 | [Team](v2-b01/captures/team-light-712.png) | [Team](v2-b01/captures/team-dark-712.png) |
| Narrow layout at 360 × 632 | [Team](v2-b01/captures/team-light-360.png) | [Team](v2-b01/captures/team-dark-360.png) |

## Verification on 14 December 2026

Gemini 4 Neon built the standalone preview and revised the artwork. The provider reported the High variant. GPT 6.3 Astra reviewed the result, refined the outlines and expressions at sidebar size, and added the palette switch. The [offline test script](v2-b01/verify.mjs) passed 104 surface checks in Chrome on Linux, plus the interaction scenarios below at four widths. No unexpected resource requests, popups or script errors were observed. To repeat the checks from the M Bots repository, run `node docs/buckets/v2-b01/verify.mjs`. Add `--capture` to regenerate the 26 images.

- **Avatars** — With motion off, all 21 drawings produced distinct images at 28 px in each palette and theme. The test checks the six sizes used in the layout, 26, 28, 30, 34, 36 and 42 px. It also follows Bramble through working, waiting, decline, failure and successful retry. The pixel comparison detects duplicate drawings. The owner still decides how easy it is to recognise each expression.
- **Conversation and decisions** — Switching bots or opening the channel preserves unfinished text. Messages stay in the conversation. Declining in Briefing updates the chat. Sending an internal note keeps the email unchanged and declined. Revising creates a new version that requires a fresh approval.
- **Activity and recovery** — Bramble's activity menu simulates working, waiting and failed delivery. The failure identifies the problem and offers retry. Reset cancels a pending send. The preview only records simulated outcomes in memory.
- **Connections** — Read only, Off and Disconnect block sending. Reconnecting Gmail requires granting access again. Search, a simulated Slack sign-in failure and recovery, connecting Google Calendar and adding a custom entry were exercised.
- **Layout and input** — The review found clipped email content, an overlapping compact header, truncated app names and a lingering transition with motion off. The corrected views passed the repeat checks in light and dark. The test also checked the system theme, movement controls, keyboard focus return, the attachment dialog and the compact drawer.

## Design details for the next plan

- Use the local dot-matrix lettering for the wordmark, short headings and counts. Keep system text for drafts, names, amounts and form controls. Use monochrome surfaces and pair red attention indicators with readable labels.
- Use the labelled section rail and a collapsible list. Allow 20px side spacing in the main conversation and 10px in the compact layout. Keep decisions visible while the draft and file scroll. At smaller heights, scroll inside the conversation to see the attachment.
- Preserve the three silhouettes and seven expressions in the design reference. Use local circular app marks and a two-letter fallback. Keep default control transitions around 140 ms. Turn animations and transitions off in reduced motion.
- Keep Reset, the manual activity selector and Design sheets in the prototype. In production, actual work events will drive bot activity. Account connections, model responses and real message delivery remain outside B.01.

The design checkpoint is complete. Production work begins after approval of the [B.02 plan](V2-B02-PLAN.md).

## Performance reference

The previous desktop build at `9655da9` recorded a **1,573 ms** median cold start over five launches with 50 bots and **215.57 MB** settled idle PSS in the [Linux performance report](../../perf-results/linux.json). The [B7 checkpoint](B7-CHECKPOINT.md) recorded a 2.88 MB Windows installer, 4.39 MB Linux package and 78.98 MB AppImage in CI.

B.01 is a local design simulation. It does not measure Tauri startup, memory, installer size, provider latency or the delivery of external actions. Repeat the desktop measurements when production changes begin.
