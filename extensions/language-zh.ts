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
		const out = execFileSync(ATOOLS_LANG, ["lang", "evaluate"], {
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
/** 漂移判定: 去掉代码后 CJK+拉丁字母 >= 60, 且 CJK 占比 < 10%(正常中文思考实测 30%-70%, 漂移 0%-9%)。 */
const DRIFT_MIN_LETTERS = 60;
const DRIFT_MAX_CJK_RATIO = 0.1;

/** 去掉围栏代码块与行内代码, 避免代码/路径/标识符把中文占比拉低。 */
function stripCode(text: string): string {
	return text.replace(/```[\s\S]*?```/g, "").replace(/`[^`]*`/g, "");
}

export function cjkStats(text: string): { cjk: number; latin: number; ratio: number } {
	const t = stripCode(text);
	let cjk = 0;
	let latin = 0;
	for (const ch of t) {
		const cp = ch.codePointAt(0)!;
		if (cp >= 0x4e00 && cp <= 0x9fff) cjk++;
		else if ((cp >= 0x41 && cp <= 0x5a) || (cp >= 0x61 && cp <= 0x7a)) latin++;
	}
	const n = cjk + latin;
	return { cjk, latin, ratio: n ? cjk / n : 1 };
}

export function isDrifted(thinking: string): boolean {
	const { cjk, latin, ratio } = cjkStats(thinking);
	return cjk + latin >= DRIFT_MIN_LETTERS && ratio < DRIFT_MAX_CJK_RATIO;
}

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

/** 从 pi 会话消息重建共享核心状态；turn 按 assistant 序号推进。 */
function deriveState(msgs: any[], lastIdx: number) {
	let turn = 0;
	let consecutive = 0;
	let reminded = false;
	let reminders = 0;
	for (let i = 0; i <= lastIdx; i++) {
		const m = msgs[i];
		if (m?.role === "assistant") {
			turn += 1;
			const txt = thinkingText(m);
			if (txt && !isDrifted(txt)) {
				consecutive = 0;
				reminded = false;
				reminders = 0;
			} else if (i < lastIdx && txt && isDrifted(txt)) {
				consecutive += 1;
			}
		} else if (i !== lastIdx && m?.role === "custom" && m?.customType === DRIFT_CUSTOM_TYPE) {
			reminded = true;
			reminders += 1;
		}
	}
	const seen = Math.max(1, turn);
	return {
		turn: seen + 1,
		core: {
			reminded_turn: reminded ? seen : null,
			consecutive_drift: consecutive,
			last_seen_turn: seen,
			reminders,
		},
	};
}

export default function languageZh(pi: ExtensionAPI) {
	let lastNotice = 0;
	pi.on("context", (event, ctx) => {
		const msgs: any[] = (event as any).messages;
		if (!Array.isArray(msgs)) return;
		let lastIdx = -1;
		for (let i = msgs.length - 1; i >= 0; i--) {
			if (msgs[i]?.role === "assistant") {
				lastIdx = i;
				break;
			}
		}
		if (lastIdx < 0) return;
		const reasoning = thinkingText(msgs[lastIdx]);
		if (!isDrifted(reasoning)) return;
		// 尾部已是提醒则不重复堆叠。
		const tail = msgs[msgs.length - 1];
		if (tail?.role === "custom" && tail.customType === DRIFT_CUSTOM_TYPE) return;
		const st = deriveState(msgs, lastIdx);
		const r = evaluateShared({ turn: st.turn, reasoning, base_hint: DRIFT_REMINDER, state: st.core });
		if (!r || !r.inject) return;
		const c = ctx as any;
		if (c?.hasUI && Date.now() - lastNotice > 60_000) {
			lastNotice = Date.now();
			c.ui.notify("检测到思考语言漂移, 已在对话尾部注入中文提醒", "warning");
		}
		return { messages: [...msgs, { ...driftMessage(), content: String(r.text || DRIFT_REMINDER) }] };
	});
}
