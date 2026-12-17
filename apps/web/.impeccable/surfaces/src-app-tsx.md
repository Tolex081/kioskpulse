---
version: 1
slug: "src-app-tsx"
primary_target: "src/App.tsx"
related_targets: []
---

# KioskPulse web app (kiosk screen, customer phone, receipt, operator console)

Scope: apps/web, all routes. Visitor mode: Operate.
Audience and job: customer at an outdoor solar charging booth pays per interval from their phone; booth tablet (landscape) shows QR, outlet state and the running session; operator watches the live event stream. Judges see it on a demo video.
Constraints: bright sun (high contrast, large type); simulated meter, relay and custodial wallet labelled where shown; every number from live data; loading/empty/error states on every screen.

## Direction contract

THESIS: Every paid interval prints one more repeat of the cloth; the session is measured out like wax-print sold by the yard. Refuses the category default of a grey fintech card stack with a blue accent.

OWN-WORLD: White cotton ground (#fbfaf6), indigo (#1e2a78) shell bar and figures, marigold (#f2a900) and vermilion (#d7381e) as the print's two inks, black ink rules. Flat fields, no gradients, square corners, 2px ink borders. State by form: solid repeat = settled, dashed resist outline = open, struck = cancelled. One sans family (system UI stack) at a fixed rem scale; tabular figures for money and energy; mono only for hashes and hex.

STORY: Customer scans, sees the booth's node and channel are real and what the demo wallet can spend, presses Start, watches Wh and CKB tick up with one repeat printed per settled interval, presses Stop, and checks the receipt in their own browser. Operator sees each invoice, hold, settle and relay change as it happens.

FIRST VIEWPORT: Customer session (phone 390x844): indigo top bar with booth name and SIMULATED chips; one giant Wh figure; the selvedge band (repeats + inscription line naming the latest paid interval, amount, hash, fee); CKB spent / intervals tiles; outlet state row; payment feed; full-width vermilion Stop fixed at the bottom. Kiosk tablet (1280x800 landscape): left half QR + booth state, right half live session or idle invitation, console overlay toggle.

FORM: assigned direction, position 5 of 7 on the grounded list (wax-print / kanga cloth). seed:bd38488a6e3dd271. Signature move: the selvedge band, one printed repeat per settled interval, each a numbered cell linking to its receipt line. Raises: state by form (emission-line rail); one fixed size ramp (star atlas); numbered cells deep-link (event catalog); right-aligned tabular amounts (j-card); two-frame steps, no easing (acetate manual).

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
