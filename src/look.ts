// How sacredgpt looks in the terminal: the startup logo, the working line, the meters in the footer.
// The colours follow the site: warm gold on a dark ground.
import type {Theme} from "@earendil-works/pi-coding-agent";
import {backgroundAnsi, type Color, rgbColor, stripTerminalSequences, visibleWidth} from "@earendil-works/pi-tui";

type Rgb = readonly [number, number, number];
const DEEP: Rgb = [138, 101, 34];
const GOLD: Rgb = [219, 184, 110];
const HI: Rgb = [240, 220, 168];
const SHINE: Rgb = [255, 248, 228];
const mix = (a: Rgb, b: Rgb, k: number) => a.map((v, i) => Math.round(v + (b[i] - v) * k));

/** Paints text at a brightness from 0 (deep gold) to 1 (highlight). */
export type Tone = (level: number, text: string) => string;

/** The gold at a brightness from 0 (deep) to 1 (highlight). */
export function gold(level: number): Color {
  const k = Math.min(1, Math.max(0, level));
  const [r, g, b] = k < 0.5 ? mix(DEEP, GOLD, k * 2) : k < 0.85 ? mix(GOLD, HI, (k - 0.5) / 0.35) : mix(HI, SHINE, (k - 0.85) / 0.15);
  return rgbColor(r, g, b);
}

/** The surfaces of the dark look, as in themes/sacred.json. A light terminal keeps the theme's own roles instead. */
export const PALETTE = {
  surface: rgbColor(0x19, 0x18, 0x16),
  panel: rgbColor(0x1d, 0x1b, 0x18),
  raised: rgbColor(0x24, 0x22, 0x1e),
  gold: rgbColor(0xdb, 0xb8, 0x6e),
  line: rgbColor(0x3a, 0x37, 0x33),
  green: rgbColor(0x7f, 0xcf, 0x9f),
  red: rgbColor(0xe8, 0x73, 0x5c),
  orange: rgbColor(0xf0, 0x95, 0x4a),
  blue: rgbColor(0x8f, 0xb4, 0xd8),
  added: rgbColor(0x1c, 0x2e, 0x22),
  addedWord: rgbColor(0x2d, 0x55, 0x3a),
  removed: rgbColor(0x33, 0x1d, 0x18),
  removedWord: rgbColor(0x66, 0x2e, 0x24),
} as const;

/** Whether the brand surfaces apply: they are drawn for a dark ground only. */
export const dark = (theme: Theme) => theme.appearance === "dark";

export function tone(theme: Theme): Tone {
  // Brand gold needs a dark ground; on a light one the theme's own roles keep the contrast right.
  if (!dark(theme)) return (level, text) => theme.fg(level < 0.3 ? "dim" : level > 0.9 ? "text" : "accent", text);
  // theme.style brings it down to the 256-colour palette where the terminal has no 24-bit colour.
  return (level, text) => theme.style(text, {fg: gold(level)});
}

// A 5x8 pixel font; two stacked pixels make one terminal cell, so a letter is four rows tall.
const GLYPHS: Record<string, string[]> = {
  S: [".###.", "#...#", "#....", ".###.", "....#", "....#", "#...#", ".###."],
  A: [".###.", "#...#", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  C: [".###.", "#...#", "#....", "#....", "#....", "#....", "#...#", ".###."],
  R: ["####.", "#...#", "#...#", "####.", "#.#..", "#..#.", "#...#", "#...#"],
  E: ["#####", "#....", "#....", "####.", "#....", "#....", "#....", "#####"],
  D: ["####.", "#...#", "#...#", "#...#", "#...#", "#...#", "#...#", "####."],
  G: [".###.", "#...#", "#....", "#....", "#.###", "#...#", "#...#", ".###."],
  P: ["####.", "#...#", "#...#", "####.", "#....", "#....", "#....", "#...."],
  T: ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "..#..", "..#.."],
};
export const LOGO: string[] = [0, 1, 2, 3].map((row) =>
  [..."SACREDGPT"]
    .map((letter) =>
      [0, 1, 2, 3, 4]
        .map((col) => {
          const top = GLYPHS[letter][row * 2][col] === "#";
          const bottom = GLYPHS[letter][row * 2 + 1][col] === "#";
          return top && bottom ? "█" : top ? "▀" : bottom ? "▄" : " ";
        })
        .join(""),
    )
    .join(" "),
);
export const LOGO_WIDTH = LOGO[0].length;

const REVEAL_MS = 900;
const SHINE_MS = 800;
export const LOGO_MS = REVEAL_MS + SHINE_MS;
const GRAIN = ["·", "░", "▒", "▓"];
// The effects travel along diagonals; this is how many of them the logo has, plus room for the front to leave.
const SPAN = LOGO_WIDTH + 12;

/** The logo `ms` after start: it develops out of a dot grid from the left, then a highlight runs across it once. */
export function logoFrame(ms: number, paint: Tone): string[] {
  const done = ms >= LOGO_MS;
  const front = (ms / REVEAL_MS) * SPAN;
  const shine = done || ms < REVEAL_MS ? Infinity : ((ms - REVEAL_MS) / SHINE_MS) * SPAN;
  return LOGO.map((line, row) =>
    [...line]
      .map((cell, col) => {
        const diagonal = col + row * 2;
        const age = front - diagonal;
        if (done || age >= GRAIN.length) {
          if (cell === " ") return " ";
          const glint = Math.max(0, 1 - Math.abs(shine - diagonal) / 5);
          return paint(Math.min(1, 0.8 - 0.3 * (diagonal / SPAN) + glint * 0.5), cell);
        }
        if (age < 0) return paint(0.1, "·");
        if (cell === " ") return age < 2 ? paint(0.2, "·") : " ";
        return paint(0.95, GRAIN[Math.floor(age)]);
      })
      .join(""),
  );
}

/**
 * The startup header. `animate` is for an empty chat only: redrawing lines that have scrolled above
 * a long history makes the terminal repaint everything.
 */
export function header(tui: {requestRender(): void}, theme: Theme, tagline: string, hints: string, animate: boolean, tip = "") {
  const start = Date.now();
  let timer: NodeJS.Timeout | undefined;
  const stop = () => {
    clearInterval(timer);
    timer = undefined;
  };
  if (animate) {
    timer = setInterval(() => {
      if (Date.now() - start >= LOGO_MS) stop();
      tui.requestRender();
    }, 40);
    timer.unref();
  }
  return {
    dispose: stop,
    invalidate() {},
    render(width: number): string[] {
      const paint = tone(theme);
      const cut = (text: string) => clip(text, width - 4);
      // An empty chat is a home screen with everything centred; above a history the header sits on the left.
      const place = (line: string) => " ".repeat(animate ? Math.max(2, Math.floor((width - visibleWidth(line)) / 2)) : 2) + line;
      if (width < LOGO_WIDTH + 4) return ["", place(paint(0.7, cut("SacredGPT TUI"))), place(theme.fg("dim", cut(tagline))), ""];
      const logo = logoFrame(timer ? Date.now() - start : LOGO_MS, paint);
      const tipLine = tip ? [place(`${paint(0.6, "✦ ")}${theme.fg("dim", clip(tip, width - 6))}`)] : [];
      return ["", ...logo.map(place), "", place(theme.fg("muted", cut(tagline))), place(theme.fg("dim", cut(hints))), ...tipLine, ""];
    },
  };
}

/** Frames for the working line: three dots swelling in a wave, and a highlight running through the label. */
export function workingFrames(label: string, paint: Tone): string[] {
  const letters = [...label];
  // A multiple of the dots' four-step cycle, so the loop has no seam.
  const count = Math.ceil((letters.length + 8) / 4) * 4;
  return Array.from({length: count}, (_, frame) => {
    const dots = [0, 1, 2].map((i) => {
      const size = [0, 1, 2, 1][(frame + 4 - i) % 4];
      return paint([0.25, 0.6, 1][size], ["·", "•", "●"][size]);
    });
    const text = letters.map((letter, i) => paint(0.45 + 0.55 * Math.max(0, 1 - Math.abs(i - (frame - 3)) / 3), letter));
    return `${dots.join("")} ${text.join("")}`;
  });
}

/**
 * How fast a reply streams, in tokens a second, counted from its first delta so the wait before it does not drag the
 * number down. Nothing for under a quarter of a second: too short to mean anything.
 */
export function tokensPerSecond(tokens: number, first: number, now: number): number | undefined {
  const seconds = (now - first) / 1000;
  return first > 0 && tokens > 0 && seconds >= 0.25 ? Math.round(tokens / seconds) : undefined;
}

/** A count the way a narrow column can hold it: 950, 4.1k, 126k, 1.0M. */
/** A share of the context as a percentage; a context in use never reads as an empty 0%. */
export const percent = (value: number) => (value > 0 && value < 1 ? "<1%" : `${Math.round(value)}%`);

export const short = (n: number): string => (n < 1000 ? String(Math.round(n)) : n < 999_500 ? `${(n / 1000).toFixed(n < 9950 ? 1 : 0)}k` : `${(n / 1e6).toFixed(1)}M`);

/** What a tool call is doing, in one short line: the tool and its first text argument. */
export function activity(tool: string, args: unknown): string {
  const first = Object.values((args ?? {}) as Record<string, unknown>).find((value) => typeof value === "string" && value) as string | undefined;
  const text = first ? `${tool} ${first.replace(/\s+/g, " ")}` : tool;
  return text.length > 44 ? `${text.slice(0, 43)}…` : text;
}

/** Tools that only look around: a call of one is drawn as a single row until it is expanded. */
export const LOOKING_TOOLS: Record<string, string> = {read: "→", ls: "→", grep: "✱", find: "✱", lsp: "◇", web_fetch: "%", web_search: "◈"};

/** A looking tool's call in one row: its mark, its arguments, then how many lines came back or the first line of an error. */
export function toolRow(tool: string, args: unknown, result?: {text: string; isError: boolean}): {mark: string; args: string; lines?: number; error?: string} {
  const values = Object.entries((args ?? {}) as Record<string, unknown>)
    .filter(([, value]) => typeof value === "string" && value)
    .map(([key, value]) => {
      const text = String(value).replace(/\s+/g, " ");
      return key === "pattern" || key === "query" ? `"${text}"` : text;
    });
  const text = result?.text.trim() ?? "";
  const row = {mark: LOOKING_TOOLS[tool] ?? "→", args: values.join("  ")};
  if (!result) return row;
  return result.isError ? {...row, error: (text.split("\n").find((line) => line.trim()) ?? "").trim()} : {...row, lines: text ? text.split("\n").length : 0};
}

/** A piece of a line: the text and what colours it. */
export type Seg = [paint: (text: string) => string, text: string];

/** A meter `cells` wide with `fraction` of it filled; anything above zero shows at least one cell. With `ramp` the fill brightens from left to right. */
export function bar(fraction: number, cells: number, fill: Seg[0], rest: Seg[0], ramp?: Tone): Seg[] {
  const filled = fraction > 0 ? Math.max(1, Math.round(Math.min(1, fraction) * cells)) : 0;
  const on: Seg[] = ramp ? Array.from({length: filled}, (_, i): Seg => [(text) => ramp(0.15 + (0.75 * i) / Math.max(1, cells - 1), text), "━"]) : [[fill, "━".repeat(filled)]];
  return [...on, [rest, "━".repeat(cells - filled)]];
}

const graphemes = new Intl.Segmenter();
/** Plain text cut to `room` terminal cells, ending in … when it is cut. Wide characters (CJK, emoji) take two cells. */
export function clip(text: string, room: number): string {
  if (visibleWidth(text) <= room) return text;
  if (room <= 0) return "";
  let out = "";
  let used = 0;
  for (const {segment} of graphemes.segment(text)) {
    const cells = visibleWidth(segment);
    if (used + cells > room - 1) break;
    out += segment;
    used += cells;
  }
  return `${out}…`;
}

/** Joins the pieces into a line no wider than `width` cells. The plain text is cut before the colour goes on: a line wider than the terminal breaks the layout. */
export function fit(width: number, segs: Seg[]): string {
  let room = width;
  let line = "";
  for (const [paint, text] of segs) {
    if (room <= 0) break;
    const shown = clip(text, room);
    if (shown) line += paint(shown);
    room -= visibleWidth(shown);
  }
  return line;
}

/** The status bar: both halves on one line when they fit in `width`, else the second half on a line of its own. */
export function statusLines(width: number, first: Seg[], second: Seg[]): string[] {
  const cells = (segs: Seg[]) => segs.reduce((sum, [, text]) => sum + visibleWidth(text), 0);
  const gap: Seg = [(text) => text, "   "];
  return cells(first) + cells([gap]) + cells(second) <= width ? [fit(width, [...first, gap, ...second])] : [fit(width, first), fit(width, [[(text) => text, " "], ...second])];
}

/** A line `width` cells wide on a background, which survives the colours inside it ending their own backgrounds. */
export function band(theme: Theme, color: Color, line: string, width: number): string {
  const open = backgroundAnsi(color, theme.getColorMode());
  return `${open}${line.replaceAll("\x1b[49m", `\x1b[49m${open}`)}${" ".repeat(Math.max(0, width - visibleWidth(line)))}\x1b[49m`;
}

/**
 * A row of pi's edit diff ("+12 text" / "-12 text") on a tinted background instead of the card's, with the changed
 * words on a brighter one of the same hue instead of inverse video. Any other row comes back as it was.
 */
export function tintDiff(line: string, cardBg: string, tints: {added: [row: string, word: string]; removed: [row: string, word: string]}): string {
  const text = stripTerminalSequences(line).trimStart();
  const kind = /^\+\d/.test(text) ? "added" : /^-\d/.test(text) ? "removed" : undefined;
  if (!kind || !cardBg) return line;
  const [row, word] = tints[kind];
  return line.replaceAll(cardBg, row).replaceAll("\x1b[7m", word).replaceAll("\x1b[27m", row);
}
