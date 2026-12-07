# Surplus V3.2 Review

Local work on `codex/member-dashboard-v3`, preserving the V3.1 layout and branding. Nothing pushed, merged, or deployed. No API, schema, authentication, billing, or production-record changes.

## Motion

- Small native Web Animations API runtime; no animation dependency added.
- One-shot, visibility-aware line drawing, per-run gradient reveals, bar growth, and proportional ring reveals. Visible charts begin synchronously; offscreen charts use IntersectionObserver.
- Metric and reporting-period transitions crossfade the outgoing frame while drawing the new data. Inspection retains the SVG instead of rebuilding it on each pointer movement.
- Exact monthly tooltips, vertical inspection rule, selected points, hover, tap, horizontal drag, arrows, Home/End, and Escape. Vertical touch gestures remain native page scrolling.
- Shared allocation interaction for the main and expanded views: synchronized legend, selected segment expansion, unrelated segment dimming, center amount/name changes, and keyboard selection.
- Reusable formatted financial numbers roll changing digits only. Final values are immediately available to assistive technology; decorative digits are hidden from it. Currency, negative signs, decimals, and unchanged values are covered.
- 250ms page entrance, 40ms card stagger, stationary navigation, sliding active indicators, button presses, details, dialogs, lesson changes, course progress, milestones, and skeleton motion.
- Live reduced-motion changes cancel running animations. Cancelling motion exposes the final UI, not a hidden intermediate state.

## Accuracy Corrections

- The detailed household chart previously added the same shared balance to both people, then summed both balances. A fictional $4,500 personal card plus a $7,000 shared loan incorrectly produced an $18,500 chart total. It now shows personal and shared balances separately and uses the existing unique $11,500 household total. The planning engine was already correct and was not changed.
- Initial chart readouts now follow the same adjacent-calendar-month comparison rule as inspection. A skipped month does not become a month-over-month change.
- Gradient fills stop at every missing-month gap. Projected surplus/planned expenses have explicit forecast labels and dashed strokes, distinct from recorded balances/income.
- Zero-height bars stay zero; small bars and donut shares are not inflated to arbitrary minimum proportions.
- Axis labels use the actual available space and calendar positions. Sparse multi-year ranges retain year context; distinct half-thousand ticks no longer round to duplicate labels.
- V3.1's inline mobile check-in was retaining a legacy modal body-scroll lock. Only a genuinely fixed-position sheet can apply that lock now.

## Verification

- `node --test`: 109 passing tests, including five new motion/financial regressions.
- Chromium: 320, 390, 768, 1024, and 1440 CSS pixels, both themes; seven primary views, expanded financial details, exact household totals, chart metrics/ranges, rapid navigation, failed/successful check-in saves, draft recovery, and reduced-motion cancellation.
- Chromium native touch input: horizontal chart inspection and vertical page scrolling at 390px.
- WebKit: 390 and 1440 CSS pixels, both themes; chart, allocation, responsive, keyboard, and reduced-motion checks.
- Additional long-history fixture exercises supported 6M/1Y/All controls without filling the missing reporting months.
- Screenshots are viewport captures; `motion-desktop.webm` records the local desktop interaction run. All financial evidence uses explicitly fictional test fixtures, not the member's production finances.

The checks use browser emulation, not a physical iPhone. No formal screen-reader audit or measured 60 FPS guarantee is claimed.

## Reproduce

Start the existing loopback fixture server without production credentials:

```sh
env -i PATH="$PATH" HOST=127.0.0.1 PORT=3473 DEV_MEMBER_FIXTURE=1 node server.js
```

From the repository root, supply an installed Playwright module and matching browser cache:

```sh
node --test
LONG=1 PLAYWRIGHT_MODULE=/path/to/playwright PLAYWRIGHT_BROWSERS_PATH=/path/to/browsers node docs/v32-review/browser-qa.cjs
LONG=1 WIDTHS=390,1440 BROWSER=webkit PLAYWRIGHT_MODULE=/path/to/playwright PLAYWRIGHT_BROWSERS_PATH=/path/to/browsers node docs/v32-review/browser-qa.cjs
```

The browser script rejects non-loopback requests, intercepts snapshot/history reads with fictional records, and writes check-ins only to the isolated in-memory fixture server.
