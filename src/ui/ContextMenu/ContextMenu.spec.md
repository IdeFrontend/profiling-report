# ContextMenu

| spec-id-prefix |
|----------------|
| PR-CTXMENU-*   |

Right-click menu for a swimlane event or lane, routing viewport, selection, and pin actions to the owning report state.

## Inputs

**context** is either absent (menu closed) or `{ target: SwimEvent | null, x: number, y: number, laneId: string }` from a canvas or leaf lane-header hit test. **x** and **y** are client viewport coordinates (`PointerEvent.clientX` / `clientY`). **target** is the event beneath the pointer; `null` identifies a leaf lane-header or empty portion of a leaf lane. **laneId** is a leaf lane id, except a collapsed-folder summary-bar target carries its owning folder id so Show in event view remains reachable; Pin row rejects that non-leaf id.

The parent applies shared view-state behavior directly from `contextMenuContext`/`viewState` in `ProfilingReport.vue`; the component receives only **context**, **pinnedLaneIds**, **canPin**, **canReset**, and **locale** as props. **canPin** (`boolean`, default `true`) suppresses the Pin row for a non-leaf lane — the parent resolves `context.laneId` and passes `false` for a folder id. **canReset** (`boolean`, default `false`) offers Reset zoom for any timeline point — the parent passes `true` only while the visible window differs from the model's total range.

**Forwarding.** A main gutter header follows `LaneGutterNode` → `LaneGutter` → `SwimlaneView`; the pinned-strip header uses its direct `LaneGutterNode` child in `SwimlaneView`. Main and pinned `SwimlaneCanvas` instances emit directly to `SwimlaneView`. `SwimlaneView` forwards every invocation to `TimelineView`, which forwards it to `ProfilingReport`; the root owns the one menu context and action handling.

## Outputs

**action** reports `{ command: 'reset' | 'show' | 'pin', laneId: string, target?: SwimEvent }`. The parent applies shared view-state behavior: `'reset'` uses `zoomToFitWindow`; `'show'` reuses the report's normal `select` path with **target** (so `selectedEventId`, `DetailPanel`, and `select` emit stay consistent); `'pin'` toggles the shared **pinnedLaneIds** list.

**dismiss** reports closure after click-outside (the scrim), Escape, an item activation, or a parent-forwarded **scrollY** change **while the menu is open** (programmatic scroll, collapse, zoom-to-fit, etc. — user scroll is blocked by the scrim; ordinary wheel scroll with the menu closed does not dismiss).

## Behavior

### Menu contents

For an event target, the menu orders available commands by scope: viewport-scope **重置缩放** (Reset zoom); event-scope **在事件视图中显示** (Show in event view); then lane-scope **置顶行** / **取消置顶行** (Pin row / Unpin row, Shift+P). Separators divide non-empty groups. A lane-header or empty portion of a leaf lane shows viewport- and lane-scope commands only.

Reset zoom is **not** event-scoped: it is offered at any timeline point — over an event, a lane header, or empty lane space — whenever the current visible range differs from the model's total range, and is omitted once the view already frames the whole range. It has the same result as the existing toolbar action: it frames the model time window and resets vertical scroll via `zoomToFitWindow` + `animateToWindow`. Show in event view selects the target event via the report's normal `select` handler (so `selectedEventId`, the detail dock, and the `select` emit stay consistent). A collapsed-folder **summary bar** target is never itself selected: with a single underlying leaf (`taskCount === 1`) Show resolves to `target.sourceEvent`; a multi-task summary bar has no single event, so Show dismisses without selecting. Pin row toggles the existing pin state; it is an alternate affordance, not a second pin list. Pin row is omitted (not rendered) when the lane is a folder — a summary-bar target carries its folder id, which pinning would reject, so the parent sets **canPin** to `false` rather than showing an enabled no-op.

**撤销缩放** (Undo zoom, depth badge, Ctrl+Z), **隐藏** (Hide lane), and **Offset** are deferred pending product decisions. They are not rendered and their shortcuts are inactive. Copy name is out of scope.

### Invocation, position, and dismissal

The menu opens at pointer coordinates, clamped inside the viewport; it opens upward or leftward when the default position would overflow below or right, and re-clamps on viewport resize. If the current context has no available commands, no menu is rendered.

While the menu is open, a transparent full-viewport scrim (a `position: fixed; inset: 0` layer below the menu) blocks the rest of the UI: it intercepts pointerdown, right-click (context menu), and wheel, so no interaction reaches the canvas, gutter, or toolbar underneath, and the page cannot scroll. Keyboard input is swallowed at the document capture phase, so app hotkeys (W/S/A/D pan/zoom, Escape measure/marquee clearing) do not fire while the menu is open.

The menu closes on click outside (the scrim), Escape, item activation, and parent-forwarded **update:scrollY** while open (programmatic only while the scrim blocks user scroll). No command is highlighted when the menu opens — the active highlight appears only after Arrow Up/Arrow Down or pointer hover and clears when the pointer leaves the menu. Arrow Down from no highlight moves to the first command; Arrow Up wraps to the last. Enter activates the highlighted command.

**Shift+P is a global shortcut**, not scoped to the open menu: it toggles the pin state of the leaf lane currently under the canvas/gutter pointer (`hoveredLaneId`), and works whether or not the menu is open. The menu's Pin row shows the same `Shift+P` hint and activates via the menu's own `context.laneId`.

Opening the menu on an event pins that event's hover highlight: the parent sets `hoveredEventId` to the target and ignores the canvas's hover-clear while the menu is open, so the event stays highlighted until the menu dismisses.

## Acceptance Criteria

1. **PR-CTXMENU-001** — Event menu groups available commands.
2. **PR-CTXMENU-002** — Lane menu exposes available lane and viewport commands, omitting event-only ones.
3. **PR-CTXMENU-003** — Reset zoom is offered at any timeline point, but only while the visible range differs from the total range.
4. **PR-CTXMENU-004** — Show reuses report selection path for target event.
5. **PR-CTXMENU-005** — Pin toggles shared pin state.
6. **PR-CTXMENU-006** — Deferred commands remain absent.
7. **PR-CTXMENU-007** — Viewport clamp uses rendered menu dimensions and re-clamps on resize.
8. **PR-CTXMENU-008** — Dismisses on outside click (the scrim) and Escape.
9. **PR-CTXMENU-009** — Keyboard navigation focuses and activates commands.
10. **PR-CTXMENU-010** — Shift+P toggles Pin row only when that command is available (menu open).
11. **PR-CTXMENU-011** — Leaf-gutter invocations reach the report root.
12. **PR-CTXMENU-012** — Show on a summary-bar target resolves its sole leaf (or dismisses without selecting when multi-task).
13. **PR-CTXMENU-013** — Pin row is omitted for a non-leaf (summary-bar) lane via `canPin`; event commands remain.
14. **PR-CTXMENU-014** — No menu is rendered when the current context has no available commands; Escape still dismisses that context.
15. **PR-CTXMENU-015** — The menu blocks the rest of the UI while open: the scrim intercepts pointerdown, right-click, and wheel; keys do not reach the app.
16. **PR-CTXMENU-016** — Opening the menu on an event keeps that event highlighted (hover state) for the whole time the menu is open.
17. **PR-CTXMENU-017** — No command is highlighted when the menu opens; Arrow navigation or pointer hover sets the active item, and leaving the menu clears it.
18. **PR-CTXMENU-018** — Shift+P toggles the hovered leaf lane's pin globally, with the menu closed.

## Edge Cases

| State | Behavior |
|---|---|
| `target` is `null` | Show lane- and viewport-scope commands only; if none is available, render no menu. |
| Visible range already equals the total range | Omit Reset zoom (nothing to reset). |
| Menu open, interaction outside the menu | Blocked by the scrim; pointer, right-click, wheel, and keys never reach the app. |
| Target event no longer exists | Dismiss without selecting. Checked against leaf events and collapsed-folder `summaryEvents` (`findEventInModel`). |
| Lane no longer exists or is non-leaf | Dismiss without action. |
| Lane already pinned | Pin row unpins it. |
| Viewport too small | Clamp within every viewport edge. |

## Dependencies

[view-state.spec.md](../../../specs/core/view-state.spec.md), [SwimlaneCanvas.spec.md](../TimelineView/SwimlaneView/SwimlaneCanvas/SwimlaneCanvas.spec.md), [LaneGutter.spec.md](../TimelineView/SwimlaneView/LaneGutter/LaneGutter.spec.md), [SwimlaneView.spec.md](../TimelineView/SwimlaneView/SwimlaneView.spec.md), and [DetailPanel.spec.md](../DetailPanel/DetailPanel.spec.md). Canvas covers the events chart; LaneGutter covers leaf lane headers.

Pin state is shared with the gutter pushpin per [view-state.spec.md](../../../specs/core/view-state.spec.md). Menu item scope supersedes the looser Context menu wording in [INTERACTIONS.md](../../../docs/ui/INTERACTIONS.md). **Shift+P** toggles the same state both globally (on the hovered leaf lane) and via the menu's Pin row (on `context.laneId`); the chord is ignored when no pinnable leaf lane is available.

## Open

- UI-51 defines zoom history and Undo zoom scope.
- UI-52 defines Offset action contract.
- UI-53 defines Hide lane contract and restore path.

## Visual

| Element | Normative value |
|---|---|
| Surface | `var(--pr-surface-raised)` background, `6px` radius, `4px 0` padding, `0 4px 12px rgba(0,0,0,0.4)` shadow |
| Item | `32px` height; `8px 40px 8px 12px` padding; `13px` text |
| Hover | `var(--pr-surface-hover)` |
| Disabled | `var(--pr-tab-inactive)` |
| Shortcut | `var(--pr-tab-inactive)` |
| Separator | `1px solid var(--pr-divider)` between non-empty scope groups |

## Design sketches

- [context-menu](./visual/context-menu.png) — from `v930/task-context-menu`
- [Task context menu](../../../docs/ui/source/930/TaskContextMenu/screenshot.png) — full frame

Design hierarchy: [docs/ui/DESIGN_INDEX.md](../../../docs/ui/DESIGN_INDEX.md).

## Changelog
- **2026-12-21** — Light theme (#395): menu surface / hover / separator follow `--pr-surface-raised` / `--pr-surface-hover` / `--pr-divider`.
- **2026-09-14** — `update:scrollY` dismisses the menu only when it is open, so ordinary wheel scroll keeps `hoveredEventId` (`PR-CTXMENU-016`).
- **2026-09-14** — Review fixes: global Shift+P now respects editable controls; programmatic scroll clears the pinned event highlight through the shared dismiss path; Escape releases empty-command contexts; unrelated `.opencode/` ignore removed (`PR-CTXMENU-014`, `PR-CTXMENU-016`, `PR-CTXMENU-018`).
- **2026-09-14** — Shift+P is now a global shortcut: it toggles the hovered leaf lane's pin with the menu closed, in addition to the menu's Pin row (`PR-CTXMENU-010`, `PR-CTXMENU-018`).
- **2026-09-14** — Pin shortcut changed from Alt+P to Shift+P: Alt+letter is the browser menu-bar mnemonic on Windows and never reaches the page reliably (`PR-CTXMENU-010`).
- **2026-09-14** — No command is highlighted when the menu opens; the active highlight appears only after Arrow navigation or pointer hover and clears when the pointer leaves the menu (`PR-CTXMENU-009`, `PR-CTXMENU-017`).
- **2026-09-14** — Opening the menu on an event pins its hover highlight for the lifetime of the menu; the pinned highlight clears on dismiss (`PR-CTXMENU-016`).
- **2026-09-14** — The menu now blocks the rest of the UI while open: a transparent full-viewport scrim intercepts pointerdown, right-click, and wheel, and keyboard input is swallowed at document capture so app hotkeys do not fire (`PR-CTXMENU-008`, `PR-CTXMENU-015`).
- **2026-09-14** — Reset zoom is viewport-scoped: offered at any timeline point via `canReset`, and omitted once the visible range equals the total range (`PR-CTXMENU-002`, `PR-CTXMENU-003`).
- **2026-09-14** — Empty command sets render no menu; viewport resize re-clamps, and Pin row uses Shift+P only when available (`PR-CTXMENU-007`, `PR-CTXMENU-010`, `PR-CTXMENU-014`).
- **2026-09-11** — Pin row is omitted (via `canPin`) for a non-leaf summary-bar folder id instead of showing an enabled no-op; multi-task summary Show is a genuine no-op that preserves the existing selection (`PR-CTXMENU-013`).
- **2026-09-10** — Show on a collapsed-folder summary-bar target resolves `sourceEvent` (single-task) or dismisses without selecting (multi-task); summary-bar canvas invocation carries its folder id while Pin row still rejects non-leaf lanes; stale-target check uses `findEventInModel` (leaf events + `summaryEvents`) instead of leaf-only lookup (`PR-CTXMENU-012`, `PR-CANVAS-077`).
- **2026-09-10** — Right-click on canvas guards `e.button !== 0` and resolves leaf lane ids only; menu focus is captured and restored on close; menu stays hidden until repositioned to avoid a reopen flash; dedicated `--pr-surface-hover` token replaces `--pr-divider` for hover fill.
- **2026-09-10** — Renamed acceptance criteria to `PR-CTXMENU-*`; placement measures the rendered menu and all surface tokens are defined in `tokens.css`.
- **2026-09-09** — Trim scope to Reset zoom, Show in event view, Pin row; defer Hide lane.
- **2026-09-08** — Initial spec.
