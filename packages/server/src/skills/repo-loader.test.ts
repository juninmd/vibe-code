import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import * as child_process from "node:child_process";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import * as actualFs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RepoSkillsLoader } from "./repo-loader";

const originalReaddir = actualFs.readdir;
const originalReadFile = actualFs.readFile;
type ReadFilePath = Parameters<typeof actualFs.readFile>[0];
const normalizePath = (path: string) => path.replace(/\\/g, "/");

beforeEach(() => {
  spyOn(actualFs, "readdir").mockImplementation((async (path, options) => {
    const dir = path;
    if (typeof dir !== "string") {
      return originalReaddir(path, options as never);
    }

    const normalized = normalizePath(dir);
    if (normalized.endsWith("/.vibe-code/skills")) {
      return ["my-skill"];
    }
    if (normalized.endsWith("/.vibe-code/rules")) {
      return ["my-rule.instructions.md", "ignore-me.txt"];
    }
    if (normalized.endsWith("/.vibe-code/agents")) {
      return ["my-agent.agent.md"];
    }
    if (normalized.endsWith("/.vibe-code/workflows")) {
      return ["my-workflow.prompt.md"];
    }
    if (normalized.endsWith("trigger-readdir-error")) {
      throw new Error("readdir error");
    }
    return originalReaddir(path, options as never);
  }) as typeof actualFs.readdir);

  spyOn(actualFs, "readFile").mockImplementation((async (path: ReadFilePath, options?: unknown) => {
    const filePath = path;
    if (typeof filePath !== "string") {
      return originalReadFile(path, options as never);
    }

    const normalized = normalizePath(filePath);
    if (normalized.endsWith("my-skill/SKILL.md")) {
      return `---
name: "My Skill"
description: 'A skill'
---
Skill content`;
    }
    if (normalized.endsWith("my-rule.instructions.md")) {
      return `---
name: My Rule
description: A rule
applyTo: "*.ts"
---
Rule content`;
    }
    if (normalized.endsWith("my-agent.agent.md")) {
      return `---
name: My Agent
description: An agent
---
Agent content`;
    }
    if (normalized.endsWith("my-workflow.prompt.md")) {
      return `---
name: My Workflow
description: A workflow
---
Workflow content`;
    }
    if (normalized.endsWith("bad.md")) {
      return `---
broken frontmatter
name: Bad
---
bad`;
    }
    if (normalized.endsWith("no-frontmatter.md")) {
      return `just text without frontmatter`;
    }
    if (normalized.endsWith("missing-end-frontmatter.md")) {
      return `---
name: Missing end
and the content continues but never ends`;
    }
    if (normalized.endsWith(".agents/AGENTS.md")) {
      return `Agents worktree content`;
    }
    if (normalized.endsWith(".agents/CLAUDE.md")) {
      throw new Error("File not found");
    }
    // Added files to handle the "unreadable" skip cases in safeReaddir loop
    if (normalized.endsWith("skills/bad-skill/SKILL.md")) {
      throw new Error("cannot read skill file");
    }
    if (normalized.endsWith("rules/bad-rule.instructions.md")) {
      throw new Error("cannot read rule file");
    }
    if (normalized.endsWith("agents/bad-agent.agent.md")) {
      throw new Error("cannot read agent file");
    }
    if (normalized.endsWith("workflows/bad-workflow.prompt.md")) {
      throw new Error("cannot read workflow file");
    }

    return originalReadFile(path, options as never);
  }) as typeof actualFs.readFile);
});

afterEach(() => {
  mock.restore();
});

describe("RepoSkillsLoader", () => {
  it("should load skills, rules, agents, and workflows from .vibe-code directory", async () => {
    const loader = new RepoSkillsLoader("/workdir");
    const index = await loader.load();

    expect(index.skills.length).toBe(1);
    expect(index.skills[0].name).toBe("My Skill");
    expect(index.skills[0].description).toBe("A skill");
    expect(index.skills[0].category).toBe("skill");
    expect(index.skills[0].scope).toBe("workspace");

    expect(index.rules.length).toBe(1);
    expect(index.rules[0].name).toBe("My Rule");
    expect(index.rules[0].description).toBe("A rule");
    expect(index.rules[0].applyTo).toBe("*.ts");
    expect(index.rules[0].category).toBe("rule");
    expect(index.rules[0].scope).toBe("workspace");

    expect(index.agents.length).toBe(1);
    expect(index.agents[0].name).toBe("My Agent");
    expect(index.agents[0].description).toBe("An agent");
    expect(index.agents[0].category).toBe("agent");
    expect(index.agents[0].scope).toBe("workspace");

    expect(index.workflows.length).toBe(1);
    expect(index.workflows[0].name).toBe("My Workflow");
    expect(index.workflows[0].description).toBe("A workflow");
    expect(index.workflows[0].category).toBe("workflow");
    expect(index.workflows[0].scope).toBe("workspace");
  });

  it("returns cached index on subsequent load calls and handles empty states", async () => {
    // We combine the cache and empty state tests to reduce duplicated arrangement blocks
    const loader = new RepoSkillsLoader("/workdir");
    const index1 = await loader.load();
    const index2 = await loader.load();
    expect(index1).toBe(index2);

    spyOn(actualFs, "readdir").mockRejectedValue(new Error("ENOENT"));
    const emptyLoader = new RepoSkillsLoader("/empty-repo");
    const emptyIndex = await emptyLoader.load();
    expect(emptyIndex.skills).toEqual([]);
  });

  it("loads manifests from worktrees and bare repos gracefully", async () => {
    // Combine worktree and bare repo manifest loading tests
    spyOn(actualFs, "readFile").mockImplementation(async (path: any) => {
      const p = path.toString();
      if (p.includes("AGENTS.md")) return "agents" as any;
      if (p.includes("CLAUDE.md")) return "claude" as any;
      throw new Error("ENOENT");
    });

    const loader = new RepoSkillsLoader("/tmp/repo");
    const execGitSpy = spyOn(loader as any, "execGit").mockImplementation(
      async (_p: string, args: string[]) => {
        if (args.includes("HEAD:AGENTS.md")) return "git-agents";
        throw new Error("Not found");
      }
    );

    const wtManifests = await loader.loadWorktreeManifests("/tmp/worktree");
    expect(wtManifests[".agents/AGENTS.md"]).toBe("agents");
    expect(wtManifests[".agents/GEMINI.md"]).toBeUndefined();

    const gitManifests = await loader.loadManifestsFromGit("/tmp/bare");
    expect(gitManifests["AGENTS.md"]).toBe("git-agents");
    expect(gitManifests["CLAUDE.md"]).toBeUndefined();
    expect(execGitSpy).toHaveBeenCalled();
  });

  it("should restrict getFileContent to paths within .vibe-code directory", async () => {
    const loader = new RepoSkillsLoader("/workdir");

    // Should pass for internal path
    const result = await loader.getFileContent("/workdir/.vibe-code/skills/my-skill/SKILL.md");
    expect(result).toContain("Skill content");

    // Should throw for external path
    expect(loader.getFileContent("/workdir/src/app.ts")).rejects.toThrow(
      "Access denied: path outside repo skills directory"
    );
    expect(loader.getFileContent("../../../etc/passwd")).rejects.toThrow(
      "Access denied: path outside repo skills directory"
    );
  });

  describe("loadManifestsFromGit", () => {
    it("should load available manifest files using git cat-file", async () => {
      const loader = new RepoSkillsLoader("/workdir");
      const execSpy = spyOn(child_process, "execFile").mockImplementation(((
        _file: string,
        args: string[],
        cb: any
      ) => {
        const cmd = args.join(" ");
        if (cmd.includes("AGENTS.md")) {
          cb(null, "git agents content", "");
        } else if (cmd.includes("CLAUDE.md")) {
          cb(null, "git claude content", "");
        } else {
          cb(new Error("not found"), "", "");
        }
        return {} as any;
      }) as any);

      const manifests = await loader.loadManifestsFromGit("/bare/repo");

      expect(manifests["AGENTS.md"]).toBe("git agents content");
      expect(manifests["CLAUDE.md"]).toBe("git claude content");
      expect(manifests["GEMINI.md"]).toBeUndefined(); // Missing file should be skipped

      execSpy.mockRestore();
    });

    it("passes the git dir as one argument (spaces and shell characters are not interpreted)", async () => {
      const root = mkdtempSync(join(tmpdir(), "vibe repo;echo pwned;"));
      const work = join(root, "work");
      const run = (...a: string[]) => execFileSync("git", a, { stdio: "ignore" });
      run("init", "-q", "-b", "main", work);
      writeFileSync(join(work, "AGENTS.md"), "real agents");
      run("-C", work, "add", "AGENTS.md");
      run("-C", work, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init");
      const bare = join(root, "my repo.git");
      run("clone", "-q", "--bare", work, bare);

      const manifests = await new RepoSkillsLoader(root).loadManifestsFromGit(bare);
      expect(manifests["AGENTS.md"]).toBe("real agents");
      expect(existsSync(join(process.cwd(), "pwned"))).toBe(false);
    });
  });

  describe("loadWorktreeManifests", () => {
    it("should load available manifest files from .agents/ directory", async () => {
      const loader = new RepoSkillsLoader("/workdir");

      const manifests = await loader.loadWorktreeManifests("/workdir");

      expect(manifests[".agents/AGENTS.md"]).toBe("Agents worktree content");
      expect(manifests[".agents/CLAUDE.md"]).toBeUndefined(); // Read failure should be skipped
    });
  });

  describe("Edge cases and error handling", () => {
    it("should skip unreadable files when loading index", async () => {
      // Temporarily override the mock for this test to yield both good and bad files
      spyOn(actualFs, "readdir").mockImplementation((async (path, options) => {
        const dir = path as string;
        const normalized = normalizePath(dir);
        if (normalized.endsWith("/.vibe-code/skills")) {
          return ["my-skill", "bad-skill"];
        }
        if (normalized.endsWith("/.vibe-code/rules")) {
          return ["my-rule.instructions.md", "bad-rule.instructions.md"];
        }
        if (normalized.endsWith("/.vibe-code/agents")) {
          return ["my-agent.agent.md", "bad-agent.agent.md"];
        }
        if (normalized.endsWith("/.vibe-code/workflows")) {
          return ["my-workflow.prompt.md", "bad-workflow.prompt.md"];
        }
        return originalReaddir(path, options as never);
      }) as typeof actualFs.readdir);

      const loader = new RepoSkillsLoader("/workdir");
      const index = await loader.load();

      // Only the good items should be loaded
      expect(index.skills.length).toBe(1);
      expect(index.rules.length).toBe(1);
      expect(index.agents.length).toBe(1);
      expect(index.workflows.length).toBe(1);
    });

    it("should safely handle readdir errors by returning empty arrays", async () => {
      const _loader = new RepoSkillsLoader("/workdir/trigger-readdir-error");
      // The basePath will now be /workdir/trigger-readdir-error/.vibe-code
      // Wait, let's just make the loader base path point to the exact trigger
      const customLoader = new RepoSkillsLoader("/some-path");
      (customLoader as any).basePath = "/workdir/trigger-readdir-error";

      const index = await customLoader.load();

      expect(index.skills).toEqual([]);
      expect(index.rules).toEqual([]);
      expect(index.agents).toEqual([]);
      expect(index.workflows).toEqual([]);
    });

    it("should handle files with no frontmatter", async () => {
      // Expose the parseFrontmatter equivalent behavior by adding a mock file response
      spyOn(actualFs, "readdir").mockImplementation((async (path, _options) => {
        const dir = path as string;
        const normalized = normalizePath(dir);
        if (normalized.endsWith("/.vibe-code/workflows")) {
          return ["no-frontmatter.prompt.md", "missing-end-frontmatter.prompt.md"];
        }
        return [];
      }) as typeof actualFs.readdir);

      spyOn(actualFs, "readFile").mockImplementation((async (
        path: ReadFilePath,
        _options?: unknown
      ) => {
        const normalized = normalizePath(path as string);
        if (normalized.endsWith("no-frontmatter.prompt.md")) {
          return "just text without frontmatter";
        }
        if (normalized.endsWith("missing-end-frontmatter.prompt.md")) {
          return "---\nname: Missing end\nand the content continues but never ends";
        }
        if (normalized.endsWith("unquoted.prompt.md")) {
          return "---\nname: 'Single Quotes'\ndescription: \"Double Quotes\"\n---\nbody";
        }
        return "";
      }) as typeof actualFs.readFile);

      const loader = new RepoSkillsLoader("/workdir");
      const index = await loader.load();

      expect(index.workflows.length).toBe(2); // The two above

      const noFm = index.workflows.find((w) => w.name === "no-frontmatter");
      expect(noFm).toBeDefined();

      const missingEnd = index.workflows.find((w) => w.name === "missing-end-frontmatter");
      expect(missingEnd).toBeDefined();
    });

    it("should parse frontmatter with unquoted and quoted strings correctly", async () => {
      spyOn(actualFs, "readdir").mockImplementation((async (path, _options) => {
        const dir = path as string;
        if (normalizePath(dir).endsWith("/.vibe-code/workflows")) {
          return ["quotes.prompt.md"];
        }
        return [];
      }) as typeof actualFs.readdir);

      spyOn(actualFs, "readFile").mockImplementation((async (
        path: ReadFilePath,
        _options?: unknown
      ) => {
        if (normalizePath(path as string).endsWith("quotes.prompt.md")) {
          return "---\nname: 'Single Quotes'\ndescription: \"Double Quotes\"\n---\nbody";
        }
        return "";
      }) as typeof actualFs.readFile);

      const loader = new RepoSkillsLoader("/workdir");
      const index = await loader.load();

      const quoted = index.workflows.find((w) => w.name === "Single Quotes");
      expect(quoted).toBeDefined();
      expect(quoted?.description).toBe("Double Quotes");
    });
  });
});
