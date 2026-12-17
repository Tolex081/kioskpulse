---
name: KioskPulse
description: Pay-per-interval billing for unattended kiosks, printed one repeat at a time like wax-print cloth sold by the yard.
colors:
  cloth: "#fbfaf6"
  paper: "#ffffff"
  ink: "#111111"
  ink-soft: "#3d3d4a"
  indigo: "#1e2a78"
  indigo-deep: "#141c55"
  indigo-wash: "#e6e8f4"
  marigold: "#f2a900"
  marigold-wash: "#fdf1cf"
  vermilion: "#c8321a"
  vermilion-deep: "#a3260f"
  vermilion-wash: "#fbe3dd"
  leaf: "#0a7a3f"
  leaf-wash: "#dcf1e4"
  rule: "#d8d6cc"
typography:
  figure:
    fontFamily: "Segoe UI, Noto Sans, Roboto, Helvetica Neue, Arial, system-ui, sans-serif"
    fontSize: "5.5rem"
    fontWeight: 800
    lineHeight: 1
    letterSpacing: "-0.025em"
    fontFeature: "tnum"
  figure-sm:
    fontFamily: "Segoe UI, Noto Sans, Roboto, Helvetica Neue, Arial, system-ui, sans-serif"
    fontSize: "3.75rem"
    fontWeight: 800
    lineHeight: 1
    letterSpacing: "-0.025em"
    fontFeature: "tnum"
  headline:
    fontFamily: "Segoe UI, Noto Sans, Roboto, Helvetica Neue, Arial, system-ui, sans-serif"
    fontSize: "1.875rem"
    fontWeight: 800
    lineHeight: 1.25
  title:
    fontFamily: "Segoe UI, Noto Sans, Roboto, Helvetica Neue, Arial, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 800
    lineHeight: 1.25
    fontFeature: "tnum"
  body:
    fontFamily: "Segoe UI, Noto Sans, Roboto, Helvetica Neue, Arial, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 400
    lineHeight: 1.55
  body-sm:
    fontFamily: "Segoe UI, Noto Sans, Roboto, Helvetica Neue, Arial, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Segoe UI, Noto Sans, Roboto, Helvetica Neue, Arial, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 700
    lineHeight: 1.4
  chip:
    fontFamily: "Segoe UI, Noto Sans, Roboto, Helvetica Neue, Arial, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 700
    lineHeight: 1.33
    letterSpacing: "0.025em"
  mono:
    fontFamily: "ui-monospace, Cascadia Mono, Roboto Mono, Consolas, monospace"
    fontSize: "0.875rem"
    fontWeight: 600
    lineHeight: 1.4
rounded:
  none: "0px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.indigo}"
    textColor: "{colors.paper}"
    rounded: "{rounded.none}"
    padding: "0 24px"
    height: "64px"
  button-primary-hover:
    backgroundColor: "{colors.indigo-deep}"
  button-stop:
    backgroundColor: "{colors.vermilion}"
    textColor: "{colors.paper}"
    rounded: "{rounded.none}"
    padding: "0 24px"
    height: "64px"
  button-stop-hover:
    backgroundColor: "{colors.vermilion-deep}"
  button-quiet:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    padding: "0 16px"
    height: "44px"
  button-quiet-hover:
    backgroundColor: "{colors.indigo-wash}"
  button-disabled:
    backgroundColor: "{colors.rule}"
    textColor: "{colors.ink-soft}"
  label-sim:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.indigo}"
    typography: "{typography.chip}"
    padding: "2px 6px"
  label-demo:
    backgroundColor: "{colors.marigold-wash}"
    textColor: "{colors.ink}"
    typography: "{typography.chip}"
    padding: "2px 6px"
  label-live:
    backgroundColor: "{colors.leaf-wash}"
    textColor: "{colors.leaf}"
    typography: "{typography.chip}"
    padding: "2px 6px"
  stat-tile:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    padding: "10px 12px"
  top-bar:
    backgroundColor: "{colors.indigo}"
    textColor: "{colors.paper}"
    padding: "12px 16px"
  filter-tab-selected:
    backgroundColor: "{colors.indigo}"
    textColor: "{colors.paper}"
    padding: "4px 10px"
  filter-tab:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    padding: "4px 10px"
---

# Design System: KioskPulse

## Overview

**Creative North Star: "The Wax-Print Selvedge"**

Every paid interval prints one more repeat of the cloth; a session is measured out the way wax-print is sold by the yard. White cotton ground, an indigo shell and indigo figures, marigold and vermilion as the print's two inks, black ink rules. Surfaces are flat fields with square corners and 2px ink borders. The system is built for Operate mode outdoors in bright sun: high contrast, very large figures, no thin grey text, and state carried by form as well as colour.

Density is low on the customer phone (one giant Wh figure, two stat tiles, a fixed full-width action) and moderate on the booth tablet and operator console (two-column split, event log at body size so it reads on a demo video). One sans family at a fixed rem scale; tabular figures for every amount and energy value; mono only for hashes, hex and keys.

Status: this records the built direction (assigned world "wax-print selvedge", seed bd38488a6e3dd271); the direction decision page has not been answered by the user, so this is the current, not the confirmed, system.

**Key Characteristics:**
- Flat white-cotton ground, indigo shell bar on every screen.
- One repeat per settled interval in the selvedge band; numbered cells link to receipt lines.
- State by form: solid = settled, dashed resist outline = open or held, struck = cancelled or expired.
- Square corners and 2px ink borders everywhere outside the repeat motif.
- Anything simulated or demo carries a bordered uppercase label.

## Colors

A two-ink print on white cotton: indigo carries structure and figures, marigold and vermilion are the inks, leaf is reserved for live/on.

### Primary
- **Shell Indigo** (indigo): top bar, primary buttons, the Wh figure, field labels, links, selected filter tab. **Indigo Deep** (indigo-deep) is its hover/active state only.

### Secondary
- **Marigold Ink** (marigold): the repeat's field, the focus ring and text selection, payment events in the console. Never used for text.
- **Vermilion Ink** (vermilion): the repeat's eye, the Stop button, error banners, security events and the "relay daemon offline" line. **Vermilion Deep** (vermilion-deep) is Stop's hover/active.

### Tertiary
- **Leaf** (leaf): outlet ON, the "Live" stream badge and live labels, relay events. Only ever means "live / powered".

### Neutral
- **Cotton Ground** (cloth): page background and sticky action trays.
- **Paper White** (paper): tiles, tables, chips, the selvedge band, QR background.
- **Ink Black** (ink): body text, 2px borders, the 3px band rules.
- **Soft Ink** (ink-soft): secondary notes and hash times; a dark slate (about 10:1 on cloth), never a light grey.
- **Rule Stone** (rule): 1px table row dividers, disabled buttons, skeleton blocks.
- **Washes** (indigo-wash, marigold-wash, vermilion-wash, leaf-wash): banner and label fills paired with a full-strength border of the same hue; hover fill on quiet controls (indigo-wash).

### Named Rules
**The Two Inks Rule.** Marigold and vermilion appear as print inks and alarms, never as text colour on cloth or paper. Text is ink, indigo, leaf or paper.

**The Leaf Means Live Rule.** Green is used only for powered, live or connected states.

## Typography

**Display Font:** system sans stack (Segoe UI, Noto Sans, Roboto, Helvetica Neue, Arial, system-ui)
**Body Font:** same stack
**Label/Mono Font:** ui-monospace, Cascadia Mono, Roboto Mono, Consolas (hashes, hex, keys, URLs, timestamps in the console)

**Character:** One heavy-weighted sans doing all the work at a fixed rem scale; weight (600 to 800) rather than size changes carries most hierarchy.

### Hierarchy
- **Figure** (800, 5.5rem kiosk / 3.75rem phone, line-height 1, tight tracking, tabular, indigo): the one live Wh figure per screen, unit set at 1.875rem bold beside it.
- **Headline** (800, 1.875rem; 2.25rem on Home; 3rem on the kiosk idle invitation; balanced wrap): page titles.
- **Title** (800, 1.5rem to 1.875rem, tabular): stat-tile values, outlet state, available balance.
- **Body** (400, 1.125rem lead / 1rem default, max-width prose): explanations, banners, empty states.
- **Label** (700, 0.875rem, uppercase, indigo): field and tile labels, table headers.
- **Chip** (700, 0.75rem, uppercase, 0.025em tracking): SIMULATED / DEMO / LIVE labels and cell numbers.
- **Mono** (600, 0.875rem; 0.8rem on receipt proof rows, break-all): hashes, pubkeys, channel ids, the URL under the QR.

### Named Rules
**The One Figure Rule.** One giant figure per screen; every other number sits at title size or below.

**The Tabular Money Rule.** Every CKB, Wh and fee value is tabular; per-interval amounts and fees show a fixed 5 decimals, right-aligned in tables.

**The Mono-For-Hex Rule.** Mono is only for hashes, hex, keys and machine strings; sentences around them stay sans bold (the band inscription sets only the hash in mono).

## Layout

Single centred column on phone (max-width 42rem on session and onboarding, 48rem on receipt and Home, 72rem in the top bar and console), 16px side padding. The customer session stacks: label + Wh figure, simulated-meter note, selvedge band (full-bleed between 3px ink rules), two stat tiles in a 2-column grid with 8px gap, outlet row, payment table, then a sticky bottom tray on cloth with a 2px ink top rule holding the full-width 64px action. The booth tablet splits at 768px into a left column (18 to 26rem: chips, QR, price line, booth facts pinned to the bottom) and a right live pane; the operator console opens as a right-hand drawer over it. The console page shows a 2-column (5 at 1024px) fact strip above the event log. Spacing runs on a 4px base, mostly 8, 12 and 16px; definition rows switch from stacked to an 8.5 to 11rem label column at 640px.

## Elevation & Depth

Flat. Depth is carried by borders (2px ink on tiles, 3px ink rules around the selvedge band and the drawer edge) and by the paper-on-cloth tone step. The single shadow is the kiosk console drawer, which overlays live content.

### Shadow Vocabulary
- **Drawer** (`box-shadow: -12px 0 24px rgb(17 17 17 / 0.18)`): only the console overlay on the kiosk screen.

### Named Rules
**The Ink Border Rule.** Separation is drawn, not lifted: a 2px ink border or a rule line, never a shadow, for anything resting on the page.

## Shapes

Square corners everywhere (0 radius) on containers, buttons, chips, tiles, banners, the QR frame and console tone marks. The only curves are inside the repeat motif: a square marigold (or indigo, alternating) field with a round indigo disc and a round vermilion eye. Borders are 2px solid; dashed borders mean "not yet printed" (open invoice, held payment, empty state); a 45-degree strike means cancelled or expired. Icons are one authored 2px stroke family with square caps and mitred joins. Security events use a diamond (square rotated 45 degrees) instead of a square mark.

## Components

### Buttons
Heavy, full-width, decisive.
- **Shape:** square (0), 2px border matching the fill.
- **Primary:** indigo fill, paper text, 700 weight, 64px min height and 1.25rem text at large size; 44px and 1rem at medium.
- **Stop:** vermilion fill, same geometry; the only button on the session screen while charging, in the sticky bottom tray.
- **Quiet:** paper fill, ink text and border; indigo-wash on hover.
- **Hover / Focus:** fill steps to the deep tone over 150ms; focus is a 3px marigold outline offset 2px. Disabled is rule fill with soft-ink text; busy sets aria-busy and disables.

### Chips (labels)
- **Style:** 2px border, 0.75rem bold uppercase. Simulated: indigo border and text on paper. Demo: ink on marigold-wash. Live: leaf on leaf-wash.
- **Use:** every simulated meter, relay, custodial wallet and demo booth reference, on phones too.

### Cards / Containers (stat tiles, outlet row)
- **Corner Style:** square.
- **Background:** paper on cloth.
- **Shadow Strategy:** none (see Elevation).
- **Border:** 2px ink.
- **Internal Padding:** 10px 12px; uppercase indigo label, tabular 800 value, soft-ink note.

### Banners
Error: vermilion border on vermilion-wash, role alert. Warn: ink on marigold-wash. Info: indigo on indigo-wash. 16px padding, 1.125rem bold title, optional action below.

### Navigation
The indigo top bar on every screen: the repeat motif at 28px as logo, "KioskPulse" 800, then the screen title in indigo-wash (line-clamped to two lines so demo labels survive on phones), actions right. Console filters are square tabs: indigo fill when selected, paper with ink border otherwise.

### Selvedge Band (signature)
A paper strip between 3px ink rules. Top line, the inscription: "Paid repeat N · amount CKB · hash · fee" in 0.875rem sans bold, hash in mono, wrapping rather than truncating. Below, one repeat per interval in sequence order (32px on phone, 44px on kiosk and receipt), each numbered from 1 underneath; settled cells link to their receipt line, others are labelled images. Older repeats beyond the limit collapse into a "+N" cell on indigo-wash. New repeats land with the print-in move: 160ms, two steps, no easing, 4px drop; removed under reduced motion. The same repeat at 16px marks each row of the payment table, and at 28px is the logo.

### Payment table and event log
Tabular, 1rem, 2px ink header rule, 1px rule rows; amounts right-aligned. The console log is one line per step at 1.125rem bold title plus mono time, with a 12px square tone mark (marigold payment, leaf relay, indigo session, vermilion diamond security, soft ink system).

## Do's and Don'ts

### Do:
- **Do** print exactly one repeat per settled interval, numbered from 1 and linked to its receipt line.
- **Do** carry state by form as well as colour: solid settled, dashed open or held, struck cancelled or expired.
- **Do** keep every money and energy value tabular, with per-interval amounts and fees at a fixed 5 decimals.
- **Do** label every simulated or demo element with a bordered uppercase chip, on every viewport.
- **Do** use 2px ink borders and square corners for every container and control.
- **Do** keep secondary text at soft ink (#3d3d4a) or darker, at 0.875rem or larger.

### Don't:
- **Don't** use gradients, rounded containers or resting shadows; the drawer is the only shadow.
- **Don't** set text in marigold or vermilion on light grounds.
- **Don't** use green for anything but live, powered or connected.
- **Don't** set sentences in mono; mono is for hashes, hex, keys and machine strings only.
- **Don't** ease the print move; repeats land in two steps.
