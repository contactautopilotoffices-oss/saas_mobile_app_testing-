---
name: design-handoff
description: Generate comprehensive component spec sheets, anatomy breakdowns, design tokens, responsive mobile constraints, and state matrices for React Native / Expo developers.
---

# Mobile Component Design Handoff (`design-handoff`)

Use this skill whenever generating developer-ready specifications from mobile UI mockups, Figma frames, or component prototypes.

---

## Required Handoff Sections

Every design handoff spec must include these 6 core sections:

### 1. Component Overview & Anatomy
- **Purpose**: High-level explanation of what the component does.
- **Anatomy Breakdown**: Numbered callout list identifying every element:
  1. Icon / Graphic (dimensions, tint)
  2. Primary Title / Typography scale
  3. Status Pill / Badge (variants: success, warning, neutral, danger)
  4. Content Body / Numerical value
  5. Interactive controls (buttons, toggles, chevrons)
  6. Container / Surface card background

### 2. Design Tokens Used
Always provide both **Light** and **Dark** mode values for colors, along with semantic names:

| Token Name | Light Value | Dark Value | Role / Usage |
| :--- | :--- | :--- | :--- |
| `color-surface-card` | `#FFFFFF` | `#1E1F23` | Card background surface |
| `color-surface-elevated`| `#F8F9FA` | `#2A2C32` | Nested rows, inner containers |
| `color-text-primary` | `#111827` | `#F9FAFB` | Main headline and amount |
| `color-text-secondary`| `#6B7280` | `#9CA3AF` | Supporting labels and timestamps |
| `color-brand-accent` | `#3B82F6` | `#60A5FA` | Primary action button and highlight |
| `radius-card` | `16px` (`rounded-2xl`) | `16px` | Container border radius |

### 3. Sizing, Spacing & Mobile Touch Targets
- **Minimum Touch Targets**: Ensure all interactive elements have at least **44 × 44 pt** (iOS) or **48 × 48 dp** (Android) bounding boxes, using `hitSlop` if visual size is smaller:
  ```typescript
  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
  ```
- **Safe Area Insets**: Explicitly state how the component handles top (status bar / notch) and bottom (home indicator) safe areas (`react-native-safe-area-context`).
- **Internal Padding**: Document horizontal padding (e.g., `px-4` / `16px`) and vertical padding (e.g., `py-3` / `12px`).

### 4. Component States Matrix
Document behavior and visual changes across all states:
- **Default / Rest**: Standard view.
- **Pressed / Active**: Opacity dimming (`activeOpacity={0.7}`) or scale reduction.
- **Loading / Skeleton**: Shimmer effect or activity spinner placement.
- **Disabled**: Lower contrast, muted text, pointer events blocked.
- **Empty / Null**: Fallback copy or placeholder graphic when no data exists.
- **Error / Offline**: Inline alert or error badge treatment.

### 5. TypeScript Props Interface
Provide the ready-to-use TypeScript contract for mobile engineers:

```typescript
export interface CardProps {
  title: string;
  amount: number | string;
  currency?: string;
  trendPercentage?: number;
  status?: 'active' | 'pending' | 'failed';
  isLoading?: boolean;
  onPress?: () => void;
  testID?: string;
}
```

### 6. Accessibility & Localization (i18n)
- `accessibilityRole`: (e.g. `'button'`, `'header'`, `'summary'`).
- `accessibilityLabel` & `accessibilityHint`: Explicit screen-reader announcements.
- Dynamic Type & font scaling: Text containers must accommodate large font settings without truncation (`numberOfLines` + `ellipsizeMode="tail"` where appropriate).
