# Surplus Dashboard V3 Review

Local review branch `codex/member-dashboard-v3`, based on production commit
`87ceb35`. No production services, records, schema, API, billing, Discord or
membership permissions were modified. Earlier uncommitted work remains in the
original surplus-website checkout.

## What Changed

- Useful contextual header, a smaller floating sidebar, dedicated Progress
  destination, and Home / Money / Debt / Progress / More on phones.
- Forecast surplus is explicitly a projection, not spendable bank cash.
- Financial position uses recorded dates, distinguishes missing values from zero,
  and explains tracked net worth as cash savings minus debt.
- Action counts reflect actual contextual destinations.
- Money uses a selectable allocation donut, source income streams, and preserves
  the detailed monthly, paycheck, annual and household tables.
- Debt separates aggregate totals from account detail. The interest-aware
  existing planner is the destination for repayment estimates. The old,
  interest-free extrapolated debt-free date is no longer presented.
- Learn uses the available width, actual lesson progress and six subject-based
  illustrations. Tools are grouped by money, income and longer-term planning.
- Community retains the real Discord controls and discussion destinations.
- Navigation uses cancelable native page/card entrances and lightweight chart
  reveals. Reduced motion stops active transitions. Financial values stay exact.
- Check-in success waits for the request. Failed saves retain entered values and
  restore the submit action. Drafts resolve the authenticated member's email.

## Data Findings

Production serializes normalized answers in snapshot.answers, separately from
snapshot.plan. Money and Debt had looked for plan.inputs, explaining a positive
aggregate total alongside empty paycheck/account lists. Both views now use the
actual saved-answer envelope.

The snapshot wizard saves during setup. An early omitted debt balance cannot be
treated as a confirmed zero or newly incurred debt later. Same-month observations
are consolidated. Missing fields do not carry forward into invented observations
and net worth is calculated only from simultaneous debt and savings observations.

Normalized snapshot cash zero cannot reliably distinguish a skipped cash question
from a confirmed zero. Such snapshot zeroes remain unconfirmed in history.
Explicit zeroes in monthly check-ins are supported. Resolving older ambiguous
snapshot zeroes would require additional provenance, outside this frontend task.

The existing separate-money plan can assign one person's surplus without
offsetting another person's shortfall. No financial formulas were changed.
Monthly normal pay and planned slow-month pay retain their distinct meanings.

## Validation

- Full Node suite passed, 102 tests including five new V3 regression cases.
- Server, modified standalone scripts and inline dashboard JavaScript parsed.
- Git diff whitespace check passed.
- Chrome at 320, 390, 768, 1024 and 1440px, both light and dark.
- Seven main destinations remained visible and had no document-width overflow.
- More opened and closed on phones; Progress was directly reachable.
- Chart keyboard selection and Escape, allocation selection, and reduced-motion
  navigation were exercised without JavaScript page errors.
- On the fictional local member, a check-in rejected invalid input, retained its
  data after a simulated 503, then saved through the real local POST handler.
  Member-scoped session draft creation and scroll restoration were checked.
- Screenshots use a fictional Alex Rivera household, never production financials.

This pass did not measure Lighthouse or establish complete WCAG conformance.
Physical iPhone Safari and real production-session testing remain manual checks.
There are no fabricated community events, attendance counts or historical points.
No merge, push or deployment was performed.

## Captures

Phone and desktop captures are named by viewport, theme and destination.

- [Desktop Summary](1440-dark-home.png)
- [Phone Summary](390-dark-home.png)
- [Money](390-dark-money.png)
- [Debt](390-dark-debt.png)
- [Progress](390-dark-progress.png)
- [Learn](390-dark-modules.png)
- [Community](390-dark-community.png)
- [Tools](390-dark-spreadsheets.png)
- [Light Summary](1440-light-home.png)
