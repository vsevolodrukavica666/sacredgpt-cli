// Letting the user look away while the agent works: a progress mark on the terminal's tab or taskbar
// button, a spinner in the window title, and a notification with a bell when a long run is over.
import {spawn} from "node:child_process";

/** Runs shorter than this end without a notification: the user is most likely still watching. */
export const LONG_RUN_MS = 20_000;
export const notifyOn = () => process.env.SACREDGPT_NOTIFY !== "0" && Boolean(process.stdout.isTTY);

// OSC 9;4 is a progress bar in Windows Terminal, ConEmu and Ghostty; elsewhere OSC 9 can mean a notification.
const progressTerminal = () => Boolean(process.env.WT_SESSION || process.env.ConEmuPID || process.env.TERM_PROGRAM === "ghostty");

/** The spinning progress mark while the agent works; off clears it. */
export function progress(on: boolean): void {
  if (notifyOn() && progressTerminal()) process.stdout.write(on ? "\x1b]9;4;3;0\x07" : "\x1b]9;4;0;0\x07");
}

export const TITLE_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

/** A PowerShell command that shows a Windows toast; the texts are quoted for a single-quoted string. */
export function toastScript(title: string, body: string): string {
  // PowerShell ends a quoted string at a typographic quote too, so those are doubled as well.
  const quote = (text: string) => `'${text.replace(/['‘’‚‛]/g, "$&$&").replace(/[\r\n]+/g, " ")}'`;
  const ns = "Windows.UI.Notifications";
  return [
    `[${ns}.ToastNotificationManager, ${ns}, ContentType = WindowsRuntime] > $null`,
    `$xml = [${ns}.ToastNotificationManager]::GetTemplateContent([${ns}.ToastTemplateType]::ToastText02)`,
    `$t = @($xml.GetElementsByTagName('text')); $t[0].AppendChild($xml.CreateTextNode(${quote(title)})) > $null; $t[1].AppendChild($xml.CreateTextNode(${quote(body)})) > $null`,
    // PowerShell's own app id: an id Windows does not know shows nothing on Windows 10 and 11.
    `[${ns}.ToastNotificationManager]::CreateToastNotifier('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe').Show([${ns}.ToastNotification]::new($xml))`,
  ].join("; ");
}

/** How long a question waits for an answer before the user is called. */
export const ASK_NOTIFY_MS = 15_000;

/** A desktop notification where the terminal can show one, and a bell everywhere. */
export function notifyDone(title: string, body: string): void {
  if (!notifyOn()) return;
  const clean = (text: string) => text.replace(/[\x00-\x1f\x7f;]/g, " ");
  process.stdout.write("\x07");
  if (process.env.WT_SESSION) {
    const encoded = Buffer.from(toastScript(title, body), "utf16le").toString("base64");
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], {stdio: "ignore", windowsHide: true, detached: true});
    child.on("error", () => {});
    child.unref();
  } else if (process.env.KITTY_WINDOW_ID) process.stdout.write(`\x1b]99;i=1:d=0;${clean(title)}\x1b\\\x1b]99;i=1:p=body;${clean(body)}\x1b\\`);
  else if (process.env.TERM_PROGRAM === "iTerm.app") process.stdout.write(`\x1b]9;${clean(`${title}: ${body}`)}\x07`);
  else if (process.env.TERM_PROGRAM && /ghostty|WezTerm/i.test(process.env.TERM_PROGRAM)) process.stdout.write(`\x1b]777;notify;${clean(title)};${clean(body)}\x07`);
}
