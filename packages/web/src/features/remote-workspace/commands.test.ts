import { afterEach, describe, expect, it } from "vitest";
import {
  type Command,
  filterCommands,
  formatShortcut,
  isModalOpen,
  isTerminalTarget,
  matchShortcut,
  SHORTCUTS,
} from "./commands";

const key = (init: Partial<KeyboardEvent>) => ({
  key: "",
  code: "",
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...init,
});

describe("matchShortcut", () => {
  it("maps mod to ⌘ on Apple and Ctrl elsewhere", () => {
    expect(matchShortcut(key({ key: "k", metaKey: true }), "mod+k", true)).toBe(true);
    expect(matchShortcut(key({ key: "k", ctrlKey: true }), "mod+k", true)).toBe(false);
    expect(matchShortcut(key({ key: "K", ctrlKey: true }), "mod+k", false)).toBe(true);
  });

  it("requires the exact modifiers, so mod+k does not fire on mod+shift+k", () => {
    expect(matchShortcut(key({ key: "k", ctrlKey: true, shiftKey: true }), "mod+k", false)).toBe(
      false
    );
  });

  it("rejects an extra platform modifier on shortcuts using mod", () => {
    const both = key({ key: "k", ctrlKey: true, metaKey: true });
    expect(matchShortcut(both, "mod+k", true)).toBe(false);
    expect(matchShortcut(both, "mod+k", false)).toBe(false);
  });

  it("matches alt+digit on the physical key, since macOS rewrites the character", () => {
    expect(matchShortcut(key({ key: "¡", code: "Digit1", altKey: true }), "alt+1", true)).toBe(
      true
    );
    expect(matchShortcut(key({ key: "1", code: "Digit1" }), "alt+1", true)).toBe(false);
  });

  it("ignores a stray Ctrl on Apple for plain shortcuts", () => {
    expect(matchShortcut(key({ key: "?", shiftKey: true, ctrlKey: true }), "shift+?", true)).toBe(
      false
    );
  });

  it("matches session navigation and sidebar shortcuts", () => {
    expect(matchShortcut(key({ key: "ArrowUp", altKey: true }), SHORTCUTS.prevSession, false)).toBe(
      true
    );
    expect(
      matchShortcut(key({ key: "ArrowDown", altKey: true }), SHORTCUTS.nextSession, true)
    ).toBe(true);
    expect(matchShortcut(key({ key: "b", metaKey: true }), SHORTCUTS.toggleSidebar, true)).toBe(
      true
    );
    expect(
      matchShortcut(key({ key: "F", ctrlKey: true, shiftKey: true }), SHORTCUTS.focusSearch, false)
    ).toBe(true);
  });
});

describe("formatShortcut", () => {
  it("uses platform symbols and arrow glyphs", () => {
    expect(formatShortcut("mod+shift+o", true)).toBe("⌘⇧O");
    expect(formatShortcut("mod+shift+o", false)).toBe("Ctrl+Shift+O");
    expect(formatShortcut(SHORTCUTS.prevSession, true)).toBe("⌥↑");
    expect(formatShortcut(SHORTCUTS.nextSession, false)).toBe("Alt+↓");
  });
});

describe("focus and modal guards", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("detects open dialogs and alertdialogs", () => {
    expect(isModalOpen()).toBe(false);
    const dialog = document.createElement("dialog");
    document.body.appendChild(dialog);
    expect(isModalOpen()).toBe(false);
    dialog.setAttribute("open", "");
    expect(isModalOpen()).toBe(true);
    dialog.remove();

    const alert = document.createElement("div");
    alert.setAttribute("role", "alertdialog");
    document.body.appendChild(alert);
    expect(isModalOpen()).toBe(true);
  });

  it("detects terminal targets", () => {
    const plain = document.createElement("button");
    const term = document.createElement("div");
    term.className = "xterm";
    const inner = document.createElement("textarea");
    term.appendChild(inner);
    document.body.append(plain, term);

    expect(isTerminalTarget(plain)).toBe(false);
    expect(isTerminalTarget(inner)).toBe(true);
    expect(isTerminalTarget(null)).toBe(false);
  });
});

describe("filterCommands", () => {
  const command = (
    id: string,
    title: string,
    section: Command["section"],
    keywords = "",
    secondary = false
  ): Command => ({
    id,
    title,
    section,
    keywords,
    secondary,
    run: () => {},
  });
  const all = [
    command("s1", "Corrigir login", "Sessões", "fixture"),
    command("nav", "Configurações", "Navegação"),
    command("new", "Nova sessão", "Ações"),
  ];

  it("groups by section when there is no query", () => {
    expect(filterCommands(all, " ").map((c) => c.id)).toEqual(["new", "nav", "s1"]);
  });

  it("ignores accents and case and needs every word", () => {
    expect(filterCommands(all, "configuracoes").map((c) => c.id)).toEqual(["nav"]);
    expect(filterCommands(all, "login fixture").map((c) => c.id)).toEqual(["s1"]);
    expect(filterCommands(all, "login outro")).toEqual([]);
  });

  it("ranks titles that start with the query first", () => {
    const list = [command("a", "Abrir sessão nova", "Ações"), command("b", "Nova sessão", "Ações")];
    expect(filterCommands(list, "nova").map((c) => c.id)).toEqual(["b", "a"]);
  });

  it("restricts to Ações when query starts with >", () => {
    const list = [
      command("s1", "Nova conversa", "Sessões"),
      command("nav", "Nova janela", "Navegação"),
      command("act", "Nova sessão", "Ações"),
    ];
    expect(filterCommands(list, ">").map((c) => c.id)).toEqual(["act"]);
    expect(filterCommands(list, "> nova").map((c) => c.id)).toEqual(["act"]);
    expect(filterCommands(list, "  >sessao").map((c) => c.id)).toEqual(["act"]);
  });

  it("demotes secondary commands below primary matches", () => {
    const list = [
      command("cur", "Corrigir login", "Sessões", "", true),
      command("other", "Corrigir login mobile", "Sessões", "", false),
    ];
    expect(filterCommands(list, "corrigir").map((c) => c.id)).toEqual(["other", "cur"]);
    expect(filterCommands(list, "").map((c) => c.id)).toEqual(["other", "cur"]);
  });
});
