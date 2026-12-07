# Surplus V3.1 Review

Continues on codex/member-dashboard-v3. Changes remain local and uncommitted.
No push, merge, deployment, API, database, authentication, membership or billing
changes were made.

## Visual Refinement

- Rounded 22px surfaces and a frosted pill header.
- Reporting period in the header, personalized Summary greeting, Progress between
  Debt and Learn, and no duplicate workspace text or header check-in action.
- Dominant surplus with separate planned income, bills, debt minimums and
  set-aside metrics. One compact calendar check-in card with status and action.
- Larger selectable donut with exact amounts and percentages in the legend.
- Debt accounts become individual cards; snapshot minimums and account count are
  separated from the latest reported total.
- Stronger Continue Learning action, wider library, grouped tool cards with nine
  distinct stroke icons and gentle hover lift.
- Shorter Discord onboarding and clearer discussion-card hierarchy.
- Cancelable 250ms page entrance, 320ms cards with 40ms stagger and 600ms charts.
  Navigation resets scroll immediately to avoid competing smooth-scroll jobs.

## Data and Loading

The fictional preview's $250 side income is November's reported check-in; $0 is
the older snapshot's side-income input. Neither overwrites the other. Money now
states both sources, their dates and the fact that check-ins do not rewrite the
snapshot forecast. A regression test protects this distinction.

The first plan request now starts from authenticated member initialization,
instead of racing it on DOMContentLoaded. Snapshot onboarding waits for hydration
and will not auto-open over an existing saved snapshot. Refreshes keep existing
financial content visible while the request is pending. Browser observation
checked for a welcome/wizard flash using an existing snapshot with empty
onboarding metadata.

## Validation

- Full Node suite: 104 tests passed.
- Inline dashboard JavaScript parsed; modified script syntax and diff whitespace
  checks passed.
- Chrome: 320, 390, 768, 1024 and 1440px, both themes.
- Seven main destinations, document overflow, navigation, More open/close,
  allocation selection, keyboard history inspection and Escape.
- Rapid page switching, reduced-motion interruption and scroll restoration.
- Invalid check-in, failed-save recovery, member-scoped drafts and successful
  POST to the isolated in-memory development fixture.
- All captures use fictional identities and balances; no production data.

The approved mockups and screen recording mentioned in the V3.1 brief were not
attached to this request. No visual-match claim is made. Physical iPhone Safari,
full WCAG conformance, a new performance score and measured 60 FPS remain
unverified. The existing forecast and normalized-zero provenance limitations
documented in V3 still apply.

## Screenshots

All seven destinations are captured at 390px and 1440px in dark and light modes.

- [Desktop Summary](1440-dark-home.png)
- [Phone Summary](390-dark-home.png)
- [Money](390-dark-money.png)
- [Debt](1440-dark-debt.png)
- [Progress](1440-dark-progress.png)
- [Learn](1440-dark-modules.png)
- [Community](1440-dark-community.png)
- [Tools](1440-dark-spreadsheets.png)
- [Light Summary](1440-light-home.png)

## Files

public/member-v3.css, public/member-v3.js, public/member-plan-view.js,
public/member-plan-home.js, public/member-snapshot.js, public/surplus-member.html,
test/member-v3.test.js and this review's screenshots/notes.
