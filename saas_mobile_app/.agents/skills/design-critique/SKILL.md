---
name: design-critique
description: Conduct structured UX/UI audits, heuristic reviews, and design critiques for mobile screens with severity rankings, usability checks, and actionable remediation steps.
---

# Mobile Design Critique & Heuristic Review (`design-critique`)

Use this skill whenever evaluating a mobile screen design, Figma mockup, screenshot, or React Native UI implementation for usability, hierarchy, consistency, and mobile design standards.

---

## Evaluation Pillars

Every critique must evaluate screens across these 6 mobile pillars:

1. **Ergonomics & Thumb Zone**: Are primary actions within comfortable reach of one-handed thumb use (bottom third of screen)? Are destructive actions protected against accidental taps?
2. **Visual Hierarchy & Typography**: Does the eye move naturally from Primary -> Secondary -> Tertiary? Is font contrast distinct (e.g. bold headlines vs regular body)?
3. **Contrast & Legibility**: Do all text and interactive icons meet **WCAG AA** contrast requirements (4.5:1 for normal text, 3:1 for large text/icons)?
4. **Data & Math Consistency**: Do numbers, timestamps, percentages, and currencies add up mathematically? (e.g. holdings totaling card balance, positive/negative delta signs matching color)?
5. **Touch Targets & Crowding**: Are interactive targets at least 44×44 pt with adequate spacing between adjacent buttons?
6. **Edge Cases & System States**: Are long strings, zero states, network disconnects, keyboard overlaps, and offline banners accounted for?

---

## Critique Output Template

When providing a design critique, structure the output using this standard format:

### 1. Executive Summary & First Impression
A 2-3 sentence overview of the aesthetic appeal, brand alignment, and general effectiveness of the screen.

### 2. Structured Findings Table

Rank all issues by severity:
- 🔴 **Critical**: Usability blocker, broken math/copy, unreadable text, or severe touch overlap.
- 🟡 **Moderate**: Inconsistent hierarchy, missing loading/error state, edge-case clipping, or ambiguous microcopy.
- 🟢 **Minor**: Polish, subtle alignment offset, spacing irregularity, or slight icon sizing variation.

| Finding | Severity | Category | Impact | Recommended Solution |
| :--- | :--- | :--- | :--- | :--- |
| *e.g., CTA button positioned behind iPhone home indicator bar* | **Critical** 🔴 | Ergonomics / Safe Area | Users trigger OS app switcher instead of submitting form | Wrap screen in `SafeAreaView` with `edges={['bottom']}` and add `pb-4`. |
| *e.g., Currency sum on portfolio card doesn't match list items* | **Critical** 🔴 | Data Consistency | Erodes user trust in financial data | Align calculation logic so total equals sum of individual asset holdings. |
| *e.g., Action bar items cramped on smaller screens* | **Moderate** 🟡 | Layout / Density | Users accidentally tap adjacent button | Reduce row count or convert secondary items into a menu sheet. |
| *e.g., Chevron icon contrast too low in Dark Mode* | **Minor** 🟢 | Accessibility | Hard to distinguish clickable row | Update chevron color token to `color-text-secondary` (`#9CA3AF`). |

### 3. Immediate Action Plan
A bulleted checklist of the top 3-5 changes that will deliver the highest improvement in user experience.
