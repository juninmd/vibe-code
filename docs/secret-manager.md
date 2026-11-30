# Google Secret Manager (default MCP + onboarding)

- **MCP** `secretmanager` (`packages/server/scripts/secret-manager-mcp.mjs`): tools `secrets_list` (names only), `secrets_read`, `secrets_create`. On by default once a project is set (Settings → Começar, or `GOOGLE_CLOUD_PROJECT`); `mcp_default_secretmanager_enabled=false` turns it off; `SECRET_MANAGER_READ_ONLY=true` hides create.
- **Auth**: Application Default Credentials — `GOOGLE_APPLICATION_CREDENTIALS` (service account or authorized user), gcloud ADC file, or the metadata server. No key is stored by vibe-code.
- **Onboarding** (Settings → Começar, backed by `/api/integrations/onboarding`; steps: project and prefix, credentials, ready check): secrets named `<prefix><id>` (default `vibe-code-github-token`, `-gitlab-token`, `-anthropic-api-key`, `-openai-api-key`, `-gemini-api-key`, `-context7-api-key`) are imported into settings; a pasted credential can be mirrored back as a secret. Responses carry names and status, never values.
- **Never leaks**: values are not logged, listed or echoed by the API; `secrets_read` returns the value only to the agent that asked for it (tool description tells it not to print it in messages, commits or PRs; the pre-push gitleaks guard still applies).
- Prints: `docs/screenshots/onboarding/`.
