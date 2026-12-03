/**
 * Captures the session surfaces (conversation, changes, context) at desktop and
 * phone widths for a UI review. Talks to a running server + web pair.
 *
 *   VIBE_UI_SESSION=<taskId> VIBE_UI_OUT=... bun scripts/ui-shots.ts
 */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";

const BASE = process.env.VIBE_UI_BASE ?? "http://localhost:5199";
const SESSION = process.env.VIBE_UI_SESSION ?? "";
const OUT = process.env.VIBE_UI_OUT ?? join("homologacao", "ui");
const CDP = process.env.VIBE_UI_CDP;

await mkdir(OUT, { recursive: true });

const browser = CDP ? await chromium.connectOverCDP(CDP) : await chromium.launch();
try {
  for (const [label, viewport] of [
    ["desktop", { width: 1440, height: 900 }],
    ["phone", { width: 390, height: 844 }],
  ]) {
    const context = await browser.newContext({
      viewport,
      deviceScaleFactor: 2,
      locale: "pt-BR",
      colorScheme: "dark",
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => console.error(`[ui:${label}]`, error.message));
    await page.goto(SESSION ? `${BASE}/?session=${SESSION}` : BASE, {
      waitUntil: "domcontentloaded",
    });
    await page.waitForTimeout(3_000);
    await page.screenshot({ path: join(OUT, `${label}-01-conversa.png`) });

    for (const [tab, name] of [
      ["Alterações", "02-alteracoes"],
      ["Contexto", "03-contexto"],
    ]) {
      const button = page.getByRole("tab", { name: tab, exact: true }).first();
      if ((await button.count()) === 0) continue;
      await button.click();
      await page.waitForTimeout(1_500);
      await page.screenshot({ path: join(OUT, `${label}-${name}.png`) });
    }
    await context.close();
  }
} finally {
  await browser.close();
}
