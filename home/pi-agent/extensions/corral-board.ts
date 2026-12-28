/**
 * corral-board — low-frequency, cache-friendly Corral Board awareness for Pi.
 *
 * Injects a compact snapshot of open Corral Board cards (active repo + unscoped
 * manual cards) as a hidden tail message ONLY when:
 *   1. A session starts (first user turn),
 *   2. Context was compacted (`session_compact`), or
 *   3. Relevant board content changed since the last injection.
 *
 * Tail-message injection keeps earlier conversation prompt cache intact, and
 * silent failure guarantees a missing/mid-write board.json never breaks a session.
 *
 * Command: /corral [--all]
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { homedir } from "node:os";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export interface CorralAgent {
	address?: string;
	name?: string;
	app?: string;
}

export interface CorralTask {
	id: string;
	title?: string;
	notes?: string;
	column?: string;
	repo?: string;
	branch?: string;
	agents?: CorralAgent[];
}

export interface CorralBoard {
	version?: number;
	columns?: Array<{ id: string; name?: string }>;
	tasks?: CorralTask[];
}

export interface TerminalState {
	state?: string;
	status?: string | { state?: string } | null;
}

const COLUMN_ORDER = ["doing", "others", "review", "build", "todo"];
const MAX_CARDS = 12;

function safeRealpath(p: string): string {
	try {
		return realpathSync(p);
	} catch {
		return p;
	}
}

export function boardPath(env: NodeJS.ProcessEnv = process.env): string {
	const home = env.HERDR_APP_HOME || join(homedir(), ".config", "herdr-app");
	return join(home, "corral", "board.json");
}

function detectRepoRoot(cwd: string): string | null {
	try {
		const common = execFileSync("git", ["-C", cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"], {
			encoding: "utf8",
			timeout: 1500,
			stdio: ["ignore", "pipe", "ignore"],
		}).trim();
		if (!common) return null;
		const resolved = safeRealpath(common);
		if (basename(resolved) === ".git") return dirname(resolved);
		const top = execFileSync("git", ["-C", cwd, "rev-parse", "--show-toplevel"], {
			encoding: "utf8",
			timeout: 1500,
			stdio: ["ignore", "pipe", "ignore"],
		}).trim();
		return top ? safeRealpath(top) : null;
	} catch {
		return null;
	}
}

function readHcTerminals(): Map<string, TerminalState> {
	const map = new Map<string, TerminalState>();
	try {
		const raw = execFileSync("hc", ["ls", "--all", "--json"], {
			encoding: "utf8",
			timeout: 1500,
			stdio: ["ignore", "pipe", "ignore"],
		});
		const parsed = JSON.parse(raw);
		const items = Array.isArray(parsed) ? parsed : (parsed?.terminals ?? []);
		for (const t of items) {
			if (t && typeof t.address === "string") {
				map.set(t.address, { state: t.state, status: t.status });
			}
		}
	} catch {
		// Best-effort only
	}
	return map;
}

export function parseChecklist(notes?: string): { done: number; total: number; nextUnchecked?: string } {
	let done = 0;
	let total = 0;
	let nextUnchecked: string | undefined;
	for (const line of (notes ?? "").split(/\r?\n/)) {
		const s = line.trimStart();
		if (s.startsWith("- [ ] ")) {
			total++;
			if (!nextUnchecked) nextUnchecked = s.slice(6).trim();
		} else if (s.startsWith("- [x] ") || s.startsWith("- [X] ")) {
			total++;
			done++;
		}
	}
	return { done, total, nextUnchecked };
}

export function renderBoardSnapshot(
	board: CorralBoard,
	activeRepo: string | null,
	terminals: Map<string, TerminalState> = new Map(),
	showAll = false,
): string | null {
	const tasks = Array.isArray(board.tasks) ? board.tasks : [];
	const normActive = activeRepo ? safeRealpath(activeRepo) : null;

	const open: CorralTask[] = [];
	let otherRepoOpen = 0;

	for (const t of tasks) {
		const col = t.column ?? "todo";
		if (col === "done" || col === "parked") continue;
		const matches =
			showAll ||
			!normActive ||
			!t.repo ||
			safeRealpath(t.repo) === normActive;
		if (matches) {
			open.push(t);
		} else {
			otherRepoOpen++;
		}
	}

	if (open.length === 0) return null;

	const rank = (col?: string) => {
		const i = COLUMN_ORDER.indexOf(col ?? "todo");
		return i === -1 ? COLUMN_ORDER.length : i;
	};
	open.sort((a, b) => rank(a.column) - rank(b.column));

	const shown = open.slice(0, MAX_CARDS);
	const scope = !showAll && normActive ? `${basename(normActive)} (+unscoped)` : "all repos";
	const lines: string[] = [
		`[CORRAL BOARD SNAPSHOT — ${scope}]`,
		"Keep this board current: use `corral-board move/check/note/link` on real transitions, and re-check `corral-board next` + `pr-gate list` before declaring done.",
	];

	for (const t of shown) {
		const col = t.column ?? "todo";
		const title = (t.title ?? "").trim() || "(untitled)";
		const tags: string[] = [];
		const cl = parseChecklist(t.notes);
		if (cl.total > 0) tags.push(`todo:${cl.done}/${cl.total}`);
		if (!t.repo) tags.push("unscoped");
		else if (normActive && safeRealpath(t.repo) !== normActive) tags.push(`repo:${basename(t.repo)}`);
		if (t.branch) tags.push(`br:${t.branch}`);

		const linked = (t.agents ?? []).filter((a) => a.address);
		let hasLive = false;
		if (linked.length > 0) {
			const parts = linked.map((a) => {
				const addr = a.address!;
				const info = terminals.get(addr);
				if (info?.state === "live") {
					hasLive = true;
					const st = typeof info.status === "object" && info.status ? info.status.state : info.status;
					return `${addr}(${st || "live"})`;
				}
				return `${addr}(ended)`;
			});
			tags.push(`agents:${parts.join(",")}`);
		}
		if (col === "doing" && !hasLive) tags.push("STALE:no-live-agent");

		const meta = tags.length ? ` [${tags.join(" | ")}]` : "";
		lines.push(`- ${t.id} [${col}] ${title}${meta}`);
		if (cl.nextUnchecked) {
			lines.push(`    next: ${cl.nextUnchecked}`);
		}
	}

	if (open.length > shown.length) {
		lines.push(`(+${open.length - shown.length} more open card(s); run \`corral-board next\`)`);
	}
	if (otherRepoOpen > 0) {
		lines.push(`(${otherRepoOpen} open card(s) in other repos hidden; run \`corral-board next --all\`)`);
	}
	return lines.join("\n");
}

function loadBoardSafe(file: string): CorralBoard | null {
	try {
		if (!existsSync(file)) return null;
		const parsed = JSON.parse(readFileSync(file, "utf8"));
		return parsed && typeof parsed === "object" ? (parsed as CorralBoard) : null;
	} catch {
		return null;
	}
}

export default function (pi: ExtensionAPI) {
	const repoCache = new Map<string, string | null>();
	let lastBoardStat: string | null = null;
	let lastInjectedDigest: string | null = null;

	function getRepo(cwd: string): string | null {
		if (!repoCache.has(cwd)) repoCache.set(cwd, detectRepoRoot(cwd));
		return repoCache.get(cwd) ?? null;
	}

	function statKey(file: string): string | null {
		try {
			const s = statSync(file);
			return `${s.mtimeMs}:${s.size}`;
		} catch {
			return null;
		}
	}

	function buildSnapshot(cwd: string, showAll = false): string | null {
		const board = loadBoardSafe(boardPath());
		if (!board) return null;
		const hasLinkedAgents = (board.tasks ?? []).some((t) => (t.agents ?? []).length > 0);
		const terms = hasLinkedAgents ? readHcTerminals() : new Map<string, TerminalState>();
		return renderBoardSnapshot(board, getRepo(cwd), terms, showAll);
	}

	pi.on("session_start", () => {
		lastBoardStat = null;
		lastInjectedDigest = null;
	});

	pi.on("session_compact", () => {
		lastBoardStat = null;
		lastInjectedDigest = null;
	});

	pi.on("before_agent_start", (event, ctx) => {
		if (event.messageType !== "user") return;
		const file = boardPath();
		const currentStat = statKey(file);
		if (lastInjectedDigest !== null && currentStat === lastBoardStat) return;
		lastBoardStat = currentStat;

		const snapshot = buildSnapshot(ctx.cwd, false);
		if (!snapshot) {
			const hadOpen = lastInjectedDigest !== null && lastInjectedDigest !== "empty";
			lastInjectedDigest = "empty";
			if (!hadOpen) return;
			return {
				message: {
					customType: "corral-board-snapshot",
					content: "[CORRAL BOARD SNAPSHOT] No open actionable tasks remain for this repo.",
					display: false,
				},
			};
		}

		const digest = createHash("sha256").update(snapshot).digest("hex");
		if (digest === lastInjectedDigest) return;
		lastInjectedDigest = digest;
		return {
			message: {
				customType: "corral-board-snapshot",
				content: snapshot,
				display: false,
			},
		};
	});

	pi.registerCommand("corral", {
		description: "Show open Corral Board tasks for this repo (--all for all repos)",
		handler: async (args, ctx) => {
			const showAll = (args ?? "").trim().split(/\s+/).includes("--all");
			const snapshot = buildSnapshot(ctx.cwd, showAll);
			ctx.ui.notify(snapshot ?? "Corral Board: no open actionable tasks.", "info");
		},
	});
}
