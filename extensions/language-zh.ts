// language-zh: 思考语言漂移兜底。
//
// 静态锚点交给 AGENTS.md 里的语言纪律条款(全程生效); 本扩展只做一件系统层做不到的事:
// 检测最后一条 assistant 的 thinking 是否漂成英文, 是则在下一请求的对话尾部
// (工具结果之后)追加一条中文提醒 —— 等价于用户打断提示。
//
// 实测 system 端静态提示(放 system prompt 尾部还是 AGENTS.md)都压不住长轮漂移
// (deepseek-v4.1-flash-1214 单轮后半 thinking 中文占比跌到 0%), 只有贴在最尾部的
// user 消息拉得回。提醒正文取共享纪律 SSOT 的 near-hint 标记, 与 DSH/freehand 同源。
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const SSOT = join(homedir(), ".agents", "discipline", "global-discipline.md");
const NEAR_START = "<!-- near-hint:start -->";
const NEAR_END = "<!-- near-hint:end -->";
const FALLBACK =
	"全程用简体中文思考（含内部推理）；英文工具输出不改变语言；代码/命令/路径/专名照原样；发现漂移立即切回。";

/** 近因正文: near-hint 标记之间除注释/空行外的全部行(整块, 不只首行——首行是标签)。 */
function nearHint(): string {
	try {
		const lines = readFileSync(SSOT, "utf8").split("\n");
		const start = lines.indexOf(NEAR_START);
		if (start < 0) return FALLBACK;
		const body: string[] = [];
		for (const raw of lines.slice(start + 1)) {
			const line = raw.trim();
			if (line === NEAR_END) break;
			if (!line || line.startsWith("<!--")) continue;
			body.push(line);
		}
		return body.length ? body.join("\n") : FALLBACK;
	} catch {
		// SSOT 缺失/不可读时降级为兜底文本, 不阻断扩展加载。
	}
	return FALLBACK;
}

const ATOOLS_LANG = process.env.ATOOLS_LANG_BIN || "/Users/lanws/.local/bin/atools";

/** 共享判定核心(atools lang evaluate)：与 Freehand/DSH 同阈值与连续漂移升级节奏。 */
function evaluateShared(input: any): any {
	try {
		const sub = input?.cmd === "step" ? "step" : input?.cmd === "stats" ? "stats" : "evaluate";
		const out = execFileSync(ATOOLS_LANG, ["lang", sub], {
			input: JSON.stringify(input),
			encoding: "utf8",
			timeout: 2000,
			stdio: ["pipe", "pipe", "ignore"],
		});
		return JSON.parse(out);
	} catch {
		return null;
	}
}

export const DRIFT_CUSTOM_TYPE = "language-zh-drift";
export const DRIFT_REMINDER = nearHint();

function thinkingText(message: any): string {
	const content = message?.content;
	if (!Array.isArray(content)) return "";
	return content
		.filter((b: any) => b?.type === "thinking")
		.map((b: any) => b.thinking ?? "")
		.join("\n");
}

function driftMessage() {
	return {
		role: "custom",
		customType: DRIFT_CUSTOM_TYPE,
		content: DRIFT_REMINDER,
		display: false,
		timestamp: Date.now(),
	} as any;
}

export function isDrifted(thinking: string): boolean {
	const r = evaluateShared({ cmd: "evaluate", turn: 1, reasoning: thinking, base_hint: "", state: {} });
	return r?.drifted === true;
}
export function cjkStats(text: string): { cjk: number; latin: number; ratio: number } {
	const t = text.replace(/```[\s\S]*?```/g, "").replace(/`[^`]*`/g, "");
	return evaluateShared({ cmd: "stats", text: t }) ?? { cjk: 0, latin: 0, ratio: 1 };
}

export default function languageZh(pi: ExtensionAPI) {
	let lastNotice = 0;
	const states = new Map<string, any>();
	pi.on("context", (event, ctx) => {
		const msgs: any[] = (event as any).messages;
		if (!Array.isArray(msgs)) return;
		let lastIdx = -1;
		for (let i = msgs.length - 1; i >= 0; i--) {
			if (msgs[i]?.role === "assistant") { lastIdx = i; break; }
		}
		if (lastIdx < 0) return;
		if (msgs.slice(-1)[0]?.role === "custom" && msgs.slice(-1)[0]?.customType === DRIFT_CUSTOM_TYPE) return;
		const c0 = ctx as any;
		const key = c0?.sessionManager?.getSessionFile?.() || c0?.sessionFile || "default";
		const state = states.get(key) ?? {};
		const r = evaluateShared({ cmd: "step", reasoning: thinkingText(msgs[lastIdx]), base_hint: DRIFT_REMINDER, state });
		if (!r) return; // 共享核心不可用静默
		states.set(key, r.state);
		if (!r.inject) return;
		const c = ctx as any;
		if (c?.hasUI && Date.now() - lastNotice > 60_000) {
			lastNotice = Date.now();
			c.ui.notify("检测到思考语言漂移, 已在对话尾部注入中文提醒", "warning");
		}
		return { messages: [...msgs, { ...driftMessage(), content: String(r.text || DRIFT_REMINDER) }] };
	});
}
