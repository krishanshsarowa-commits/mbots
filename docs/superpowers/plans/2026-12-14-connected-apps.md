# M Bots 2.0 · B.04 Connected Apps Implementation Plan

> **For implementation agents** — Follow the `superpowers:executing-plans` checklist after owner approval. Gemini 4 Neon builds B.04. GPT 6.3 Astra independently reviews the changes and records evidence.

**Goal** — Let a founder recognise, connect and repair an app, see which bots can use it and safely change access during an approval.

**Architecture** — Reuse the current catalogue, Tauri commands and Zustand apps store. Mount one lazy Apps view from the rail and reuse its controls for contextual setup. Keep the native database check at dispatch authoritative.

**Tech stack** — React, TypeScript, Tailwind, local SVG, Vitest, Testing Library, Tauri, Rust and SQLite.

**Spec** — [Owner plan](../../buckets/V2-B04-PLAN.md) · [Section B](../../SECTION-B.md) · [Approved design](../../buckets/v2-b01/index.html) · [B.03 baseline](../../buckets/V2-B03-CHECKPOINT.md)

## Global constraints

- Check that app sources match `1791d44` before starting. Preserve existing bot identities, connections, credentials, grants, history and database schema.
- Use the existing eight integrations and Direct MCP. Keep icons local and monochrome. Reuse B.02 theme tokens and B.03 faces, including Colour, Mono and reduced motion.
- Keep sensitive actions behind human approval. Use synthetic accounts, a disposable connector and a test inbox incapable of external delivery. Keep secrets out of search, logs and captures.
- Check Windows and Linux, light and dark at 1100 × 720 and 760 × 520, five cold starts with 50 bots, median below two seconds and installers below 100 MB.

## Review focus

1. A permission change during a pending send must block that bot’s approval across views, even for a delegated request. See task 4.
2. A delayed connection test must never resurrect a disconnected app or its access. See task 3.
3. A custom tool called Gmail must remain distinguishable from the built-in app. See task 1.
4. Cancelling setup on a compact screen must restore the original draft, target and keyboard focus. See task 2.
5. A failed save or late load must leave both permission editors showing the last confirmed access. See task 4.

## Task 1 · Recognisable icons

**Files** — Update `src/components/AppIcon.tsx`, `ConnectedAppsModal.tsx`, `MinionProfile.tsx` and `ActionApprovalCard.tsx` in that directory. Add `src/components/AppIcon.test.tsx`.

**Interface** — Consume [catalogue and snapshot fields](../../../src/lib/api.ts). Extend `AppIcon(props: { iconKey: string; slug?: string; kind?: AppKind; name?: string; className?: string }): React.ReactElement` without breaking existing callers.

- [ ] Write `keeps custom Gmail distinct` with `expect(custom.textContent).toBe('G')` and `expect(custom.innerHTML).not.toBe(builtIn.innerHTML)`. Test eight unique marks, legacy keys, Local SQLite → LS, Northstar ERP → NE, Unicode, missing names and the browser globe.
- [ ] Run `npm test -- src/components/AppIcon.test.tsx`. Expect the new custom name and identity assertions to fail.
- [ ] Adapt B.01’s `renderAppIcon` paths to the [production slugs](../../../src-tauri/src/apps.rs) and their existing icon keys. Resolve Direct MCP by kind first. Use display initials or a plug, keep the name and connection type visible, and retain saved labels and keys on historical cards.
- [ ] Run the same test and `npm run typecheck`. Expect both to pass. Inspect 40 px, 26 px and the smallest inline size on both surfaces.
- [ ] Record the icon change and its tests together for review.

## Task 2 · Workspace and navigation

**Files** — Add `src/components/ConnectedAppsView.tsx`, `src/lib/appGroups.ts` and `src/B04ConnectedApps.test.tsx`. Update `src/App.tsx`, `src/components/Sidebar.tsx`, `src/components/ConnectedAppsModal.tsx`, `src/App.test.tsx` and `docs/buckets/v2-b02/verify.mjs`.

**Interface** — Use task 1’s `AppIcon` and `useAppsStore`. Export `groupApps(catalogue: StarterAppCatalogItem[], apps: ConnectedApp[], query: string): { connected: ConnectedApp[]; available: StarterAppCatalogItem[]; custom: ConnectedApp[] }` and `ConnectedAppsView(props: { onClose: () => void }): React.ReactElement`.

- [ ] Write `opens Apps from the rail and restores the draft`. Assert `expect(appsButton).toHaveAttribute('aria-current', 'page')`, then `expect(composer).toHaveValue('Northstar')` on return. Test profile setup, Escape, focus return, group counts, trimmed case-insensitive searches, empty results and a failed Slack connection appearing once.
- [ ] Run `npm test -- src/B04ConnectedApps.test.tsx`. Expect the active workspace assertion to fail on the existing dialog.
- [ ] Join built-ins by slug only for Composio. Group configured entries, including those needing repair, under Connected. Keep Direct MCP in Custom by ID. Search display names and public descriptions only. Derive counts and quick access from saved state.
- [ ] Add `apps` to the workspace selection and render the approved collapsible groups, search, dot heading and **Add custom**. Use two columns at 1100 px and one at 760 px. Separate the rail entry from contextual Settings and profile setup. Reuse the view in the contextual modal. Return focus to the invoking control on close.
- [ ] Update rail tests to expect a workspace and keep dialog coverage for contextual entry. Run `npm test -- src/B04ConnectedApps.test.tsx src/App.test.tsx src/B02Desktop.test.tsx src/components/Sidebar.test.tsx`. Expect all green.
- [ ] Record navigation, grouping and their regression tests together.

## Task 3 · Connection setup and recovery

**Files** — Reuse the forms in `src/components/ConnectedAppsModal.tsx` from `src/components/ConnectedAppsView.tsx`. Update `src/stores/appsStore.ts`, `src/stores/appsStore.test.ts` and `src/B04ConnectedApps.test.tsx`.

**Interface** — Keep `connectComposio(input: ConnectComposioAppInput): Promise<ConnectComposioAppResult>`, `saveDirectMcp(input: DirectMcpAppInput): Promise<ConnectedApp>`, `testApp(appId: string): Promise<ConnectedApp>` and `removeApp(appId: string): Promise<void>`.

- [ ] Write `ignores stale results after disconnect`. Resolve the old load and test after removal. Assert `expect(useAppsStore.getState().apps.some(a => a.id === oldId)).toBe(false)` and `expect(useAppsStore.getState().permissionsByMinionId[salesId]?.[oldId]).toBeUndefined()`. Cover cancellation, double clicks, failed sign-in, retry and reconnect with zero grants.
- [ ] Run `npm test -- src/stores/appsStore.test.ts src/B04ConnectedApps.test.tsx`. Expect failure on the stale load or missing confirmation.
- [ ] Display verified status from the connector. Offer **Connect** for available apps, **Permissions** for connected ones and a repair action for `needs_auth`, `error` or `disabled` with the actual reason. Keep masked key setup, update and clear, sign-in completion and manual refresh. Never infer success from opening the sign-in page.
- [ ] Preserve Direct MCP HTTP and local command create, test, edit, trust notices and credential replacement/removal. Keep unchanged credentials only under existing rules. Confirm disconnect with affected bots. Ignore stale loads and responses per connection and prevent duplicate submissions.
- [ ] Repeat the focused tests plus `npm test -- src/App.test.tsx`. Expect green, including the masked key and custom setup checks.
- [ ] Record setup, recovery and disconnect tests together.

## Task 4 · Shared permissions and pending decisions

**Files** — Add `src/components/AppAccessControl.tsx`. Update `src/components/ConnectedAppsView.tsx`, `src/components/MinionProfile.tsx`, `src/components/ActionApprovalCard.tsx`, `src/stores/appsStore.ts` and `src/lib/browserApps.ts`. Test in `src/B04ConnectedApps.test.tsx`, `src/stores/appsStore.test.ts` and `src-tauri/src/mcp_gateway.rs`.

**Interface** — `AppAccessControl(props: { appId: string; minionId: string }): React.ReactElement` reads `permissionsByMinionId` and calls `setMinionAppAccess(minionId: string, appId: string, mode: AppAccessMode): Promise<void>`. Reuse the native [claim check](../../../src-tauri/src/db.rs) and existing decision deduplication.

- [ ] Write `blocks a pending delegated send after downgrade`. In Team and Briefing assert `expect(approve).toBeDisabled()` and `expect(decline).toBeEnabled()`. Check `expect(deliveries).toHaveLength(0)` after denial and `expect(deliveries).toHaveLength(1)` after a fresh approved request to the isolated test connector. Exercise Off, Read only, disconnect, failed save, stale refresh, another bot’s request and a separate browser action.
- [ ] Run `npm test -- src/B04ConnectedApps.test.tsx src/stores/appsStore.test.ts`. Expect failure on the missing app-level permission controls and pending approval guard.
- [ ] Map absent grants to **Off**, `read_only` to **Read only** and `ask_to_act` to **Can act**. Show role, face and the approval reminder. Serialize saves per bot/app pair, display errors inline and keep the confirmed value in both views.
- [ ] Gate pending app approvals by acting bot ID, app ID, verified connection and access. While access is unknown, show a check or recovery action. Keep decline, history, original thread/channel links, the full-preview requirement and Minion Browser’s distinct rules. Mirror blocked sends in the browser simulation. Never infer grants by name.
- [ ] Link simulated app requests in `src/lib/browserAutomations.ts` to an existing authorised connection. Seed explicit grants only in test fixtures, including `src/B02Desktop.test.tsx` and `src/B03Avatars.test.tsx` as needed. If moving the test mailbox into `docs/buckets/desktop-fixture.mjs`, remove the duplicate setup in `docs/buckets/v2-b03/verify.mjs`. Keep missing-record and revoked-access cases explicit.
- [ ] Extend the native test with disconnect during an outstanding request. Repeat the frontend tests and run `cargo test --locked --manifest-path src-tauri/Cargo.toml gateway_enforces_auth_read_only_and_mandatory_approval_cards`. Verify cancellation before dispatch after downgrade or disconnect and a single execution after approval.
- [ ] Record permission handling and its tests together. Hand off to independent review.

## Independent checkpoint

- [ ] Run `npm run lint && npm run typecheck && npm test && npm run build`, `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` and `cargo test --locked --manifest-path src-tauri/Cargo.toml`. Record failures and skipped tests separately. Run `cargo test --locked --manifest-path src-tauri/Cargo.toml live_mcp_approval_smoke -- --ignored` with the disposable connector.
- [ ] Repeat the [B.03 checks](../../buckets/V2-B03-CHECKPOINT.md) and add `docs/buckets/v2-b04/verify.mjs` for the owner walkthrough, repair, restart, long names, 50 bots, keyboard and reduced motion. Check both themes and sizes. Record what ran in simulation, natively and on platform CI.
- [ ] Run the [isolated performance harness](../../../scripts/perf/run.mjs) on the packaged build. Compare startup, settled memory, switching, bundle and installer size with [B.03](../../buckets/v2-b03/performance.json). Keep all runs and investigate regressions.
- [ ] Present the walkthrough and screenshots in `docs/buckets/V2-B04-CHECKPOINT.md`. Request owner review before B.05. No release or merge is included.
