// language-zh: 中文语言两层防护。
//
// 1) 近因层: 每轮把 SSOT 的中文近因写进 system prompt 尾部(sections 增量补丁, 保留 KV cache)。
//    正文取共享纪律 SSOT 的 near-hint 标记, 与 DSH 的 dsh-language-zh、freehand 的 lang.py 同源。
// 2) 漂移兜底层: 检测最后一条 assistant 的 thinking 是否漂成英文, 是则在下一请求的
//    对话尾部(工具结果之后)追加一条中文提醒 —— 等价于用户打断提示。system 端近因
//    压不住长轮漂移(实测 deepseek-v4.1-flash-1214 单轮后半 thinking 中文占比跌到 0%),
//    只有贴在最尾部的 user 消息能拉回。
//
// 为什么近因用 sections 而不是返回 systemPrompt / 注入 message:
//  - sections 是结构化增量补丁, Pi 只对变化的 section 发一次 system 消息, 保留缓存前缀;
//    返回 systemPrompt 或 forceSystemPrompt 会整段替换, 每次变化都 cache miss。
//  - 不返回 message: 那是持久化进会话历史的用户消息, 长任务中会被英文工具返回淹没、
//    离当前 turn 越来越远 (DSH 的首步卡片因此被砍), 近因必须每轮随 system 送达。
//
// 静态锚点仍由 ~/.pi/agent/APPEND_SYSTEM.md 承担(全程权重兜底); 本扩展只补近因层,
// 对齐 freehand 的 "锚点 + 近因" 结构。
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const SSOT = join(homedir(), ".agents", "discipline", "global-discipline.md");
const NEAR_START = "<!-- near-hint:start -->";
const NEAR_END = "<!-- near-hint:end -->";
const FALLBACK =
	"从本轮第一个字起，全程用简体中文思考、说明和回复，包括内部推理；代码、命令、路径、专名和引用原文保持原样。\n英文工具输出不改变语言；发现漂移立即切回中文。";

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

const HINT = nearHint();

export const DRIFT_CUSTOM_TYPE = "language-zh-drift";
export const DRIFT_REMINDER =
	"（提醒）你上一轮内部思考漂移成了英文。请立即改回简体中文思考、说明和回复（含内部推理）；代码、命令、路径、专名和引用原文保持原样。";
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

export default function languageZh(pi: ExtensionAPI) {
	let lastNotice = 0;
	pi.on("before_agent_start", (event) => {
		// sections 每轮新建, 赋值即幂等; 不注入 message, 不碰 systemPrompt 整体。
		event.systemPromptOptions.sections.language_near = HINT;
	});
	pi.on("context", (event, ctx) => {
		const msgs: any[] = (event as any).messages;
		if (!Array.isArray(msgs)) return;
		let last: any;
		for (let i = msgs.length - 1; i >= 0; i--) {
			if (msgs[i]?.role === "assistant") {
				last = msgs[i];
				break;
			}
		}
		if (!last || !isDrifted(thinkingText(last))) return;
		// 尾部已是提醒则不重复堆叠。
		const tail = msgs[msgs.length - 1];
		if (tail?.role === "custom" && tail.customType === DRIFT_CUSTOM_TYPE) return;
		const c = ctx as any;
		if (c?.hasUI && Date.now() - lastNotice > 60_000) {
			lastNotice = Date.now();
			c.ui.notify("检测到思考语言漂移, 已在对话尾部注入中文提醒", "warning");
		}
		return { messages: [...msgs, driftMessage()] };
	});
}
