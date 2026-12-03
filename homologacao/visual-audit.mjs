/**
 * Visual and functional audit of the workspace, screen by screen.
 *
 * Runs against a real server + Vite pair, in desktop (1440x900) and narrow
 * phone (390x844) viewports. For every step it captures the screen, measures
 * layout defects (horizontal overflow, clipped content, fixed bars out of the
 * viewport) and runs axe-core (the terminal is excluded: xterm paints with its
 * own ANSI palette).
 *
 *   VIBE_AUDIT_API_KEY=audit-key node homologacao/visual-audit.mjs
 *
 * Output: homologacao/audit/report.json, report.md and screenshots.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";

const BASE = process.env.VIBE_AUDIT_BASE ?? "http://localhost:5199";
const API_KEY = process.env.VIBE_AUDIT_API_KEY ?? "audit-key";
const OUT = process.env.VIBE_AUDIT_OUT ?? join("homologacao", "audit");
const CDP = process.env.VIBE_AUDIT_CDP ?? "http://127.0.0.1:9222";
const AXE = join(process.cwd(), "node_modules", "axe-core", "axe.min.js");
const SESSIONS = JSON.parse(process.env.VIBE_AUDIT_SESSIONS ?? "{}");
const ONLY = process.env.VIBE_AUDIT_ONLY?.split(",").filter(Boolean);

const VIEWPORTS = [
  { id: "desktop", width: 1440, height: 900 },
  { id: "phone", width: 390, height: 844 },
];

/** The phone keeps navigation in a drawer; open it before touching nav items. */
async function openNav(page) {
  const toggle = page.getByRole("button", { name: "Abrir navegação" });
  if (await toggle.count()) await toggle.first().click();
  await page.waitForTimeout(250);
}

async function signedOut(page) {
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForTimeout(700);
}

const steps = [
  {
    id: "01-login",
    label: "Login (chave de acesso)",
    fresh: true,
    run: async (page) => {
      await signedOut(page);
    },
  },
  {
    id: "02-login-erro",
    label: "Login com chave inválida",
    fresh: true,
    run: async (page) => {
      await signedOut(page);
      await page.getByLabel("Chave de acesso").fill("chave-errada");
      await page.getByRole("button", { name: "Entrar", exact: true }).click();
      await page.getByRole("alert").first().waitFor({ timeout: 15_000 }).catch(() => {});
    },
  },
  {
    id: "03-nova-sessao",
    label: "Workspace sem sessão aberta",
    run: async (page) => {
      await openNav(page);
      await page.getByRole("button", { name: "Nova sessão", exact: true }).click();
    },
  },
  {
    id: "04-conversa",
    label: "Conversa com dados",
    run: async (page) => page.goto(`${BASE}/?session=${SESSIONS.data ?? ""}`),
  },
  {
    id: "05-conversa-vazia",
    label: "Conversa sem mensagens",
    run: async (page) => page.goto(`${BASE}/?session=${SESSIONS.empty ?? ""}`),
  },
  {
    id: "06-conversa-falha",
    label: "Conversa com turno falho",
    run: async (page) => page.goto(`${BASE}/?session=${SESSIONS.failed ?? ""}`),
  },
  {
    id: "07-alteracoes",
    label: "Alterações com diff",
    run: async (page) => {
      await page.goto(`${BASE}/?session=${SESSIONS.data ?? ""}`);
      await page.getByRole("tab", { name: "Alterações", exact: true }).click();
    },
  },
  {
    id: "08-alteracoes-vazia",
    label: "Alterações sem diff",
    run: async (page) => {
      await page.goto(`${BASE}/?session=${SESSIONS.empty ?? ""}`);
      await page.getByRole("tab", { name: "Alterações", exact: true }).click();
    },
  },
  {
    id: "09-terminal",
    label: "Terminal da sessão",
    run: async (page) => {
      await page.goto(`${BASE}/?session=${SESSIONS.data ?? ""}`);
      await page.getByRole("tab", { name: "Terminal", exact: true }).click();
      await page.waitForTimeout(1_200);
    },
  },
  {
    id: "10-contexto",
    label: "Painel de contexto",
    run: async (page) => {
      await page.goto(`${BASE}/?session=${SESSIONS.data ?? ""}`);
      const toggle = page.getByRole("button", { name: /Contexto/ }).first();
      if (await toggle.count()) await toggle.click();
    },
  },
  {
    id: "11-quadro",
    label: "Quadro (kanban)",
    run: async (page) => {
      await openNav(page);
      await page.getByRole("button", { name: "Quadro", exact: true }).click();
    },
  },
  {
    id: "12-terminais",
    label: "Sessões e terminais",
    run: async (page) => {
      await openNav(page);
      await page.getByRole("button", { name: /Sessões e terminais/ }).click();
    },
  },
  {
    id: "13-escritorio",
    label: "Escritório 3D",
    run: async (page) => {
      await openNav(page);
      await page.getByRole("button", { name: /Sessões e terminais/ }).click();
      await page.getByRole("button", { name: /Escrit/ }).first().click();
      await page.waitForTimeout(2_500);
    },
  },
  {
    id: "14-paleta",
    label: "Paleta de comandos",
    run: async (page) => {
      await page.getByRole("button", { name: "Busca rápida" }).first().click();
    },
  },
  {
    id: "15-personalizacao",
    label: "Personalização: Skills",
    run: async (page) => {
      await openNav(page);
      await page.getByRole("button", { name: /Personaliza/ }).click();
    },
  },
  {
    id: "16-plugins",
    label: "Plugins remotos",
    run: async (page) => {
      await openNav(page);
      await page.getByRole("button", { name: /Personaliza/ }).click();
      await page.getByRole("button", { name: "Plugins remotos", exact: true }).click();
    },
  },
  {
    id: "17-agentes",
    label: "Agentes especializados",
    run: async (page) => {
      await openNav(page);
      await page.getByRole("button", { name: /Personaliza/ }).click();
      await page.getByRole("button", { name: "Agentes", exact: true }).click();
    },
  },
  {
    id: "18-config-comecar",
    label: "Configurações: Começar",
    run: async (page) => {
      await page.getByRole("button", { name: "Configurações" }).first().click();
    },
  },
  {
    id: "19-config-modelos",
    label: "Configurações: Modelos",
    run: async (page) => {
      await page.getByRole("button", { name: "Configurações" }).first().click();
      await page.getByRole("button", { name: /Modelos/ }).first().click();
      await page.locator(".rw-doctor-list").waitFor({ timeout: 45_000 }).catch(() => {});
    },
  },
  {
    id: "20-config-notificacoes",
    label: "Configurações: Notificações",
    run: async (page) => {
      await page.getByRole("button", { name: "Configurações" }).first().click();
      await page.getByRole("button", { name: /Notifica/ }).first().click();
    },
  },
  {
    id: "21-config-mcp",
    label: "Configurações: MCPs conectados",
    run: async (page) => {
      await page.getByRole("button", { name: "Configurações" }).first().click();
      await page.getByRole("button", { name: /MCPs conectados/ }).first().click();
    },
  },
  {
    id: "22-config-marketplace",
    label: "Configurações: Marketplace MCP",
    run: async (page) => {
      await page.getByRole("button", { name: "Configurações" }).first().click();
      await page.getByRole("button", { name: /Marketplace/ }).first().click();
      await page.waitForTimeout(1_500);
    },
  },
  {
    id: "23-config-projetos",
    label: "Configurações: Projetos",
    run: async (page) => {
      await page.getByRole("button", { name: "Configurações" }).first().click();
      await page.getByRole("button", { name: /Projetos/ }).first().click();
    },
  },
  {
    id: "24-config-interface",
    label: "Configurações: Interface",
    run: async (page) => {
      await page.getByRole("button", { name: "Configurações" }).first().click();
      await page.getByRole("button", { name: /Interface/ }).first().click();
    },
  },
  {
    id: "25-erro-lista",
    label: "Sessões com API indisponível (erro simulado)",
    run: async (page) => {
      await page.route("**/api/tasks*", (route) => route.abort("failed"));
      await page.goto(BASE);
      await page.waitForTimeout(2_000);
    },
  },
  {
    id: "26-erro-historico",
    label: "Conversa com histórico indisponível (erro simulado)",
    run: async (page) => {
      await page.route("**/api/tasks/*/runs*", (route) => route.abort("failed"));
      await page.goto(`${BASE}/?session=${SESSIONS.data ?? ""}`);
      await page.waitForTimeout(2_000);
    },
  },
  {
    id: "27-erro-diff",
    label: "Alterações com diff indisponível (erro simulado)",
    run: async (page) => {
      await page.route("**/api/tasks/*/diff*", (route) => route.abort("failed"));
      await page.goto(`${BASE}/?session=${SESSIONS.data ?? ""}`);
      await page.getByRole("tab", { name: "Alterações", exact: true }).click();
      await page.waitForTimeout(2_000);
    },
  },
];

const results = [];

async function auditPage(page) {
  const wall = await page.evaluate(() => {
    const doc = document.documentElement;
    const innerWidth = window.innerWidth;
    const innerHeight = window.innerHeight;
    const visible = (el) => {
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return (
        style.visibility !== "hidden" && style.display !== "none" && rect.width > 0 && rect.height > 0
      );
    };
    const clipped = [];
    for (const el of document.querySelectorAll("body *")) {
      if (!visible(el)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.right > innerWidth + 1 && rect.left < innerWidth) {
        let parent = el.parentElement;
        let scrollable = false;
        while (parent) {
          if (/(auto|scroll)/.test(getComputedStyle(parent).overflowX)) {
            scrollable = true;
            break;
          }
          parent = parent.parentElement;
        }
        if (scrollable) continue;
        clipped.push({
          tag: el.tagName.toLowerCase(),
          cls: String(el.className).slice(0, 60),
          right: Math.round(rect.right),
          text: (el.textContent ?? "").trim().slice(0, 40),
        });
      }
    }
    const fixed = [...document.querySelectorAll("body *")]
      .filter((el) => visible(el) && getComputedStyle(el).position === "fixed")
      .map((el) => {
        const rect = el.getBoundingClientRect();
        return {
          cls: String(el.className).slice(0, 50),
          top: Math.round(rect.top),
          bottom: Math.round(rect.bottom),
          left: Math.round(rect.left),
          right: Math.round(rect.right),
        };
      });
    return {
      horizontalOverflow: doc.scrollWidth - doc.clientWidth,
      clipped: clipped.slice(0, 6),
      fixed,
      innerWidth,
      innerHeight,
    };
  });

  const axe = await page.evaluate(async () => {
    if (!window.axe) return { error: "axe not injected" };
    const result = await window.axe.run(
      { exclude: [["svg"], [".xterm"]] },
      { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa"] } }
    );
    return {
      violations: result.violations.map((item) => ({
        id: item.id,
        impact: item.impact,
        nodes: item.nodes.length,
        help: item.help,
        targets: item.nodes.slice(0, 3).map((node) => node.target.join(" ")),
      })),
    };
  });

  const outOfViewport = wall.fixed.filter(
    (bar) => bar.bottom > wall.innerHeight + 1 || bar.top < -1 || bar.right > wall.innerWidth + 1
  );

  return {
    horizontalOverflow: wall.horizontalOverflow,
    clipped: wall.clipped,
    fixedOutOfViewport: outOfViewport,
    axe: axe.violations ?? [],
    axeError: axe.error,
  };
}

await mkdir(OUT, { recursive: true });
const browser = await chromium.connectOverCDP(CDP);

try {
  for (const viewport of VIEWPORTS) {
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
      deviceScaleFactor: 2,
      locale: "pt-BR",
      colorScheme: "dark",
      hasTouch: viewport.id === "phone",
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => console.error(`[${viewport.id}] pageerror`, error.message));

    const signIn = async () => {
      await page.goto(BASE);
      if (await page.getByLabel("Chave de acesso").count()) {
        await page.getByLabel("Chave de acesso").fill(API_KEY);
        await page.getByRole("button", { name: "Entrar", exact: true }).click();
        await page.locator(".rw-root").waitFor({ timeout: 25_000 }).catch(() => {});
      }
    };
    await signIn();

    for (const step of steps) {
      if (ONLY && !ONLY.some((item) => step.id.includes(item))) continue;
      if (step.skipOn?.includes(viewport.id)) {
        results.push({ screen: step.id, label: step.label, viewport: viewport.id, ok: true, issues: [], skipped: true });
        console.log(`SKIP [${viewport.id}] ${step.id}`);
        continue;
      }
      const row = { screen: step.id, label: step.label, viewport: viewport.id, ok: true, issues: [] };
      try {
        if (!step.fresh) {
          await page.goto(BASE, { waitUntil: "domcontentloaded" });
          await page.waitForTimeout(400);
          if (await page.getByLabel("Chave de acesso").count()) await signIn();
        }
        await step.run(page);
        await page.waitForTimeout(1_200);
        await page.addScriptTag({ path: AXE });

        const top = await auditPage(page);
        await page.screenshot({ path: join(OUT, `${viewport.id}-${step.id}-topo.png`) });

        await page.evaluate(() => {
          const scrollers = [...document.querySelectorAll("body *")].filter((el) =>
            /(auto|scroll)/.test(getComputedStyle(el).overflowY)
          );
          for (const el of scrollers) el.scrollTop = el.scrollHeight;
          window.scrollTo(0, document.body.scrollHeight);
        });
        await page.waitForTimeout(600);
        await page.screenshot({ path: join(OUT, `${viewport.id}-${step.id}-fim.png`) });
        const bottom = await auditPage(page);

        const clipped = [...top.clipped, ...bottom.clipped];
        if (top.horizontalOverflow > 1) row.issues.push(`overflow horizontal ${top.horizontalOverflow}px`);
        if (clipped.length) row.issues.push(`${clipped.length} elemento(s) cortado(s)`);
        if (top.fixedOutOfViewport.length) row.issues.push("controle fixo fora da viewport");
        if (top.axe.length)
          row.issues.push(`axe: ${top.axe.map((v) => `${v.id}(${v.nodes})`).join(", ")}`);
        row.clipped = clipped.slice(0, 5);
        row.axe = top.axe;
        row.ok = row.issues.length === 0;
      } catch (error) {
        row.ok = false;
        row.issues.push(`erro ao executar: ${error.message.split("\n")[0]}`);
      }
      results.push(row);
      console.log(`${row.ok ? "PASS" : "FAIL"} [${viewport.id}] ${step.id} ${row.issues.join(" · ")}`);
    }
    await context.close();
  }
} finally {
  await browser.close();
}

const failures = results.filter((row) => !row.ok);
await writeFile(join(OUT, "report.json"), JSON.stringify(results, null, 2));

const lines = ["# Matriz de homologação visual", "", `Execução: ${new Date().toISOString()}`, ""];
lines.push("| Tela | Desktop 1440 | Celular 390 |", "| --- | --- | --- |");
const byScreen = new Map();
for (const row of results) {
  if (!byScreen.has(row.screen)) byScreen.set(row.screen, { label: row.label });
  byScreen.get(row.screen)[row.viewport] = row;
}
for (const [screen, row] of byScreen) {
  const cell = (side) =>
    row[side] ? (row[side].ok ? "ok" : `⚠ ${row[side].issues.join("; ")}`) : "—";
  lines.push(`| ${screen}: ${row.label} | ${cell("desktop")} | ${cell("phone")} |`);
}
lines.push("", `Falhas: ${failures.length} de ${results.length}`);
await writeFile(join(OUT, "report.md"), lines.join("\n"));
console.log(`\n${results.length - failures.length}/${results.length} ok; relatório em ${OUT}`);
process.exit(failures.length ? 1 : 0);
