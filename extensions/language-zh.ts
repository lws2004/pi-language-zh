// language-zh: 每轮把中文近因注入 system prompt 尾部(section 增量补丁, 保留 KV cache)。
//
// 与 DSH 的 dsh-language-zh、freehand 的 lang.py 同源: 正文从共享纪律 SSOT 的
// near-hint 标记读取, 三套 agent 共用一份文本, 改一处即同步。
//
// 为什么用 sections 而不是返回 systemPrompt / 注入 message:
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
const FALLBACK = "请用中文进行全部思考与回复(包括内部推理),不要用英文句子或英文推理;代码、命令、路径、专名、数字除外。";

function nearHint(): string {
	try {
		const lines = readFileSync(SSOT, "utf8").split("\n");
		const start = lines.indexOf(NEAR_START);
		if (start < 0) return FALLBACK;
		for (const raw of lines.slice(start + 1)) {
			const line = raw.trim();
			if (line === NEAR_END) break;
			if (!line || line.startsWith("<!--")) continue;
			return line;
		}
	} catch {
		// SSOT 缺失/不可读时降级为兜底文本, 不阻断扩展加载。
	}
	return FALLBACK;
}

const HINT = nearHint();

export default function languageZh(pi: ExtensionAPI) {
	pi.on("before_agent_start", (event) => {
		// sections 每轮新建, 赋值即幂等; 不注入 message, 不碰 systemPrompt 整体。
		event.systemPromptOptions.sections.language_near = HINT;
	});
}
