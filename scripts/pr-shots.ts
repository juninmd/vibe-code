/**
 * Captures the real UI at desktop (1440x900) and phone (390x844) widths.
 *
 * Used to attach before/after screenshots to a pull request. It talks to a
 * running server + web pair, so every pixel comes from the app itself: no
 * fixtures, no request interception.
 *
 *   VIBE_SHOTS_BASE=http://localhost:5199 \
 *   VIBE_SHOTS_SERVER=http://localhost:3123 \
 *   VIBE_SHOTS_OUT=docs/screenshots/pr/my-change \
 *   bun scripts/pr-shots.ts
 */

import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium, type Page } from "playwright";

const BASE = process.env.VIBE_SHOTS_BASE ?? "http://localhost:5199";
const SERVER = process.env.VIBE_SHOTS_SERVER ?? "http://localhost:3123";
const OUT = process.env.VIBE_SHOTS_OUT ?? join("docs", "screenshots", "pr", "current");
const ONLY = process.env.VIBE_SHOTS_ONLY?.split(",")
  .map((item) => item.trim())
  .filter(Boolean);

await mkdir(OUT, { recursive: true });

async function get<T>(path: string): Promise<T | null> {
  try {
    const response = await fetch(`${SERVER}${path}`);
    if (!response.ok) return null;
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

async function shot(page: Page, name: string, fullPage = false): Promise<void> {
  if (ONLY && !ONLY.some((item) => name.includes(item))) return;
  const path = join(OUT, `${name}.png`);
  await page.screenshot({ path, fullPage });
  console.log(`[shots] ${path}`);
}

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(600);
}

async function clickIfPresent(
  page: Page,
  role: "button" | "link",
  name: string | RegExp
): Promise<boolean> {
  const target = page.getByRole(role, { name }).first();
  if ((await target.count()) === 0) return false;
  await target.click({ timeout: 5_000 }).catch(() => {});
  await page.waitForTimeout(500);
  return true;
}

/** Scrolls a heading into view so the card it titles is inside the shot. */
async function focusHeading(page: Page, name: RegExp): Promise<void> {
  const heading = page.getByRole("heading", { name }).first();
  if ((await heading.count()) === 0) return;
  await heading.scrollIntoViewIfNeeded().catch(() => {});
  await page.waitForTimeout(300);
}

const repos = await get<{ data: { id: string; name: string; status: string }[] }>("/api/repos");
const readyRepo = repos?.data.find((repo) => repo.status === "ready");
if (!readyRepo) console.log("[shots] no ready repository; empty states will be captured");

const browser = process.env.VIBE_SHOTS_CDP
  ? await chromium.connectOverCDP(process.env.VIBE_SHOTS_CDP)
  : await chromium.launch();

try {
  for (const [label, viewport] of [
    ["desktop", { width: 1440, height: 900 }],
    ["phone", { width: 390, height: 844 }],
  ] as const) {
    const context = await browser.newContext({
      viewport,
      deviceScaleFactor: 2,
      locale: "pt-BR",
      colorScheme: "dark",
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => console.error(`[shots:${label}] pageerror`, error.message));

    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await settle(page);

    if (label === "phone") await clickIfPresent(page, "button", "Abrir navegação");
    await shot(page, `${label}-00-workspace`);

    if (await clickIfPresent(page, "button", "Nova sessão")) {
      await shot(page, `${label}-01-nova-sessao`);
      await clickIfPresent(page, "button", "Cancelar");
      await page.keyboard.press("Escape").catch(() => {});
      await page.waitForTimeout(300);
    }

    if (await clickIfPresent(page, "button", "Configurações")) {
      await shot(page, `${label}-02-configuracoes`);
      for (const section of ["Modelos", "Notificações", "Agentes", "Interface"]) {
        if (await clickIfPresent(page, "button", new RegExp(section))) {
          if (section === "Modelos") {
            await focusHeading(page, /Integra..o com o OpenCode/);
            await page
              .locator(".rw-doctor-list, [role=alert]")
              .first()
              .waitFor({ timeout: 30_000 })
              .catch(() => {});
          }
          await shot(page, `${label}-03-config-${section.toLowerCase()}`);
        }
      }
    }

    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await settle(page);
    if (await clickIfPresent(page, "button", "Busca rápida")) {
      await shot(page, `${label}-04-paleta`);
      await page.keyboard.press("Escape").catch(() => {});
    }

    await context.close();
  }
} finally {
  await browser.close();
}
