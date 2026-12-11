// Keeps the computer from going to sleep while the agent works: a laptop that dozes off mid-run loses the run.
import {spawn, type ChildProcess} from "node:child_process";

/** Short runs never start a helper: the user is most likely still at the keyboard. */
export const AWAKE_AFTER_MS = 30_000;

/** The helper that holds the computer awake until it exits, and exits by itself once `pid` is gone. */
export function awakeCommand(pid: number, platform = process.platform): [string, string[]] | undefined {
  if (platform === "win32") {
    // ES_CONTINUOUS | ES_SYSTEM_REQUIRED (0x80000001) holds for as long as the thread that set it lives; written
    // in decimal because PowerShell reads 0x80000001 as a negative Int32. A failure ends the helper (Stop).
    const script = [
      `$ErrorActionPreference = 'Stop'`,
      `$t = Add-Type -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);' -Name Awake -Namespace SacredGPT -PassThru`,
      `[void]$t::SetThreadExecutionState([uint32]2147483649)`,
      `while (Get-Process -Id ${pid} -ErrorAction SilentlyContinue) { Start-Sleep -Seconds 20 }`,
    ].join("; ");
    return ["powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script]];
  }
  if (platform === "darwin") return ["caffeinate", ["-i", "-w", String(pid)]];
  if (platform === "linux") return ["systemd-inhibit", ["--what=idle:sleep", "--who=SacredGPT TUI", "--why=The agent is working", "tail", `--pid=${pid}`, "-f", "/dev/null"]];
  return undefined;
}

/** Starts holding the computer awake after AWAKE_AFTER_MS; the returned function lets it sleep again. */
export function keepAwake(): () => void {
  let child: ChildProcess | undefined;
  const timer = setTimeout(() => {
    const command = awakeCommand(process.pid);
    if (!command) return;
    // A missing helper (no systemd in a container) only means the computer may sleep, as it would anyway.
    child = spawn(command[0], command[1], {stdio: "ignore", windowsHide: true});
    child.on("error", () => {});
    child.unref();
  }, AWAKE_AFTER_MS);
  timer.unref();
  return () => {
    clearTimeout(timer);
    child?.kill();
    child = undefined;
  };
}
