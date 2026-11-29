# Web Theme

## Overview

Defines theme palettes, persists the selected theme, and integrates application sound settings.

## Interface

- `themes.ts`: theme identifiers and theme definitions. [themes.ts: exported declarations]
- `ThemeProvider.tsx` (`ThemeProvider`, `useTheme`): React context for current theme and updates. [ThemeProvider.tsx: exported declarations]
- `sonido.ts`: bridge for sound-provider configuration. [sonido.ts: exported declarations]

## Invariants

- A selected theme must be one of the declared themes; provider updates apply the corresponding CSS custom properties. [ThemeProvider.tsx: `ThemeProvider`, theme lookup]

## Side Effects

- Persists theme preference in local storage and updates document theme state; sound bridge delegates to the sonido package. [ThemeProvider.tsx: `ThemeProvider`; sonido.ts: exported declarations]

## Verification

- Run `bun run --filter @vibe-code/web test` from the repository root.
