import { describe, expect, it } from "bun:test";
import { stopProcessGroup } from "./process";

describe("stopProcessGroup", () => {
  it("signals the whole group, then force-kills what outlived the grace period", async () => {
    if (process.platform === "win32") return;
    // A wrapper whose child ignores SIGTERM, like a CLI shim around the real server.
    const proc = Bun.spawn(["sh", "-c", "sh -c 'trap \"\" TERM; sleep 30' & echo $!; wait"], {
      stdout: "pipe",
      detached: true,
    });
    const reader = proc.stdout.getReader();
    const { value } = await reader.read();
    const child = Number(new TextDecoder().decode(value).trim());
    // A killed orphan can linger as a zombie until init reaps it; that counts as gone.
    const alive = (pid: number) => {
      try {
        process.kill(pid, 0);
      } catch {
        return false;
      }
      const stat = Bun.spawnSync(["ps", "-o", "stat=", "-p", String(pid)]).stdout.toString();
      return stat.trim() !== "" && !stat.trim().startsWith("Z");
    };
    expect(alive(child)).toBe(true);
    stopProcessGroup(proc);
    await proc.exited;
    // The grandchild ignored SIGTERM: only the group SIGKILL reaches it.
    await Bun.sleep(1300);
    expect(alive(child)).toBe(false);
  });

  it("falls back to the process itself when it leads no group", () => {
    const sent: string[] = [];
    stopProcessGroup(
      { pid: 42, kill: (sig?: number | NodeJS.Signals) => void sent.push(`self:${sig}`) },
      () => {
        throw new Error("ESRCH");
      }
    );
    expect(sent).toEqual(["self:SIGTERM"]);
  });
});
