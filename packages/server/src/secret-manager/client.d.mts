export function isProjectId(value: unknown): boolean;
export function isSecretName(value: unknown): boolean;
export function credentialSource(
  env?: Record<string, string | undefined>
): "service-account" | "authorized-user" | "metadata" | null;
export interface SecretManagerClient {
  list(
    project: string,
    options?: { pageSize?: number; pageToken?: string; filter?: string }
  ): Promise<{
    secrets: { name: string; createTime?: string; labels: Record<string, string> }[];
    nextPageToken?: string;
  }>;
  access(project: string, name: string, version?: string): Promise<string>;
  create(project: string, name: string, value: string): Promise<{ version?: string }>;
}
export function createSecretManagerClient(options?: {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
}): SecretManagerClient;
