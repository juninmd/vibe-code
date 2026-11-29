# Authentication Feature

## Overview

Presents login methods enabled by the server and displays login failures.

## Interface

- `LoginScreen.tsx` (`LoginScreen`): GitHub/Google OAuth buttons, optional API-key form, retry, and auth error messaging. [LoginScreen.tsx: `LoginScreen`]

## Invariants

- Available methods are derived from `AuthStatus`; a rejected stored key is reported without exposing its value. [LoginScreen.tsx: `LoginScreen`]
- An OAuth callback error is read once and removed from browser history. [LoginScreen.tsx: `takeLoginError`]

## Side Effects

- Redirects the browser to OAuth start paths; stores the entered key with `setApiKey` and asks the app to reload auth state. [LoginScreen.tsx: `LoginScreen`]

## Verification

- Run `bun run --filter @vibe-code/web typecheck` from the repository root.
