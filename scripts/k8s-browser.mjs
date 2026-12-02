/**
 * Browser half of the cluster integration test. Runs under Node (Playwright's
 * native runtime) and is spawned by scripts/k8s-e2e.ts.
 *
 *   VIBE_E2E_BASE      http://127.0.0.1:3199
 *   VIBE_E2E_API_KEY   access key configured on the server
 *   VIBE_E2E_SHOTS     directory for screenshots
 *   VIBE_E2E_CDP       optional; connect to a running Chromium instead of launching
 */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";

const BASE = process.env.VIBE_E2E_BASE ?? "http://127.0.0.1:3199";
const API_KEY = process.env.VIBE_E2E_API_KEY ?? "";
const SHOTS = process.env.VIBE_E2E_SHOTS ?? join("homologacao", "cluster");
const CDP = process.env.VIBE_E2E_CDP;

const failures = [];
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures.push(name);
}

await mkdir(SHOTS, { recursive: true });
const browser = CDP ? await chromium.connectOverCDP(CDP) : await chromium.launch();

try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    locale: "pt-BR",
    colorScheme: "dark",
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => console.error("[browser] pageerror:", error.message));

  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1_500);
  await page.screenshot({ path: join(SHOTS, "01-login.png") });
  check("login screen renders", (await page.getByLabel("Chave de acesso").count()) > 0);

  await page.getByLabel("Chave de acesso").fill(API_KEY);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await page.locator(".rw-root").waitFor({ timeout: 30_000 });
  await page.waitForTimeout(2_000);
  await page.screenshot({ path: join(SHOTS, "02-workspace.png") });
  check("access key opens the workspace", true);

  await page.getByRole("button", { name: "Configurações" }).first().click();
  await page.getByRole("button", { name: /Modelos/ }).first().click();
  await page.locator(".rw-doctor-list").waitFor({ timeout: 40_000 });
  await page.screenshot({ path: join(SHOTS, "03-modelos.png") });
  const catalog = await page.locator(".rw-doctor-row").allInnerTexts();
  check("opencode doctor renders in settings", catalog.length >= 3, `${catalog.length} checks`);

  await page.getByRole("button", { name: /Notificações/ }).first().click();
  await page.waitForTimeout(1_000);
  await page.screenshot({ path: join(SHOTS, "04-notificacoes.png") });
  check(
    "notifications settings render",
    (await page.getByRole("heading", { name: "Avisos no dispositivo" }).count()) > 0
  );

  await context.close();
} finally {
  await browser.close();
}

if (failures.length > 0) {
  console.error(`[browser] ${failures.length} failed: ${failures.join(", ")}`);
  process.exit(1);
}
