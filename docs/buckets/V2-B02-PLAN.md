# M Bots 2.0 · B.02 · Desktop theme and navigation

**Approved · 14 December 2026** · [Review the result](V2-B02-CHECKPOINT.md) · [Section B](../SECTION-B.md) · [Approved design](V2-B01-CHECKPOINT.md) · [Interactive reference](v2-b01/index.html)

**Owner decision** — Can a founder switch conversations, find an approval, act on it and return to an unfinished message without losing their place, even at the smallest desktop window size?

**Starting point** — The B.02 branch `b-v2-02-desktop` starts at the verified `b7-sleep` revision `9655da9`. This includes [Morning Briefing and Automations](B7-CHECKPOINT.md), which are absent from the current local `main`. Keep the B7 branch, merge decision, private preview and hands-on owner test separate.

## What changes for the owner

| Entry | Behaviour in B.02 |
|---|---|
| **Team** | Keep pinned bots, search, channels and hiring in a collapsible list. Selecting a bot goes straight to chat. A pending request takes priority and opens its own thread. Keep the profile, threads, Architect, org chart and browser accessible. |
| **Briefing** | Show overnight results and pending decisions. Keep the action visible while a long request scrolls. Open the originating conversation and show the same outcome there. |
| **Schedules** | Keep a direct shortcut to the existing Automations screen, editor and run history. Calendar views arrive in B.11. |
| **Apps** | Open the existing Connected Apps dialog. Apply the shared theme to connections and permissions. The catalogue layout and individual app icons follow in B.04. |
| **Settings** | Keep appearance, AI providers and roles in the existing menu. Preserve saved Light, Dark and System preferences and follow OS changes in System mode. |

Only working destinations appear in the rail. Leave the preview’s Design sheets, activity simulator, fictional data and Reset button in B.01.

## Build order

Gemini 4 Neon builds these steps as one bucket. GPT 6.3 Astra reviews the result independently before the owner checkpoint.

1. **Apply the approved theme.** Update the [colour and spacing variables](../../src/styles/tokens.css), [Tailwind mappings](../../tailwind.config.ts) and [shared controls](../../src/ui/). Use neutral surfaces, rounded controls, restrained red with text for attention, and local dot-matrix lettering for short headings and counts. Use system text for names, amounts and messages. Keep transitions near 140 ms and remove nonessential motion when requested.
2. **Rebuild navigation around the current conversations.** Adapt [App](../../src/App.tsx) and [Sidebar](../../src/components/Sidebar.tsx). Start with the approved 72 px rail and 240 px list at [1100 × 720](v2-b01/captures/team-light-1100.png), and 60 px and 186 px at [760 × 520](v2-b01/captures/team-dark-760.png). Allow the list to collapse in one action. Keep thread and channel drafts in their existing stores. Preserve live event subscriptions and load optional screens on demand.
3. **Check every existing screen.** Review chat, channels, profiles, hiring, roles, Architect, org chart, provider setup, app permissions, Show Me, Briefing, schedules, dialogs and notifications. Replace hard-coded interface colours where they bypass the theme. Keep user-selected swatches and all 12 saved character choices intact. B.03 will apply the approved pixel artwork, Colour and Mono options and seven live expressions.

**A detail to protect** — [Briefing](../../src/components/MorningBriefingView.tsx) currently removes a request from the pending list as soon as it is decided. Keep the confirmed outcome and **Review in chat** link visible for that visit. Use the original thread or channel ID. If the conversation is unavailable, explain this and keep the owner in Briefing. Test two simultaneous requests so a decision cannot jump to the wrong conversation.

Keep provider behaviour, app permissions, approval rules, scheduler execution and stored business data unchanged. No database migration, new service, merge or release is planned.

## Owner checkpoint

Use an isolated workspace and fictional records. Show the same walkthrough in both themes at the default and minimum window sizes.

1. Hire a Sales bot, leave an unsent message, open a channel and a second bot, then return. Confirm the original text is intact. Open the profile and return to chat.
2. Delegate a task and check its progress. Open a test send request in Briefing, decline it and follow the link back. Verify the outcome in both places and confirm nothing was sent.
3. Open Show Me on a local test page and review an existing schedule. Collapse the list, change theme and restart. Check the saved theme, team, history and schedule.
4. Repeat with no provider ready. Hiring and browsing still work, setup is easy to find and the draft survives opening and closing setup.

**Evidence for review** — Provide paired light and dark captures, keyboard and reduced-motion checks, and a record of native, simulated and untested paths. Test focus return, Escape, long names and requests, empty screens, and a decision that resolves while switching views. Check that no control clips and no action fires twice.

Run frontend lint, typecheck, tests and build, Rust Clippy and tests, relevant native smoke tests and [platform CI](../../.github/workflows/ci.yml). Use the [isolated performance harness](../../scripts/perf/run.mjs) with 50 bots and five cold starts. Target a median under two seconds and each installer under 100 MB. Compare idle memory, entry bundle size and chat switching with B7 on the same machine. Record any missing measurements. [B7’s Linux reference](../../perf-results/linux.json) is 1,573 ms startup and 215.57 MB idle PSS.

**Outcome · 14 December 2026** — The owner approved the [B.02 checkpoint](V2-B02-CHECKPOINT.md) and authorised planning for [B.03](V2-B03-PLAN.md). Implementation of B.03 requires a separate decision.
