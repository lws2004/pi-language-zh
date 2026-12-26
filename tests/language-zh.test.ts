import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import languageZh, {
	DRIFT_CUSTOM_TYPE,
	DRIFT_REMINDER,
	isDrifted,
} from "../extensions/language-zh.ts";

const SSOT = join(homedir(), ".agents", "discipline", "global-discipline.md");

function ssotNearHint(): string {
	const lines = readFileSync(SSOT, "utf8").split("\n");
	const start = lines.indexOf("<!-- near-hint:start -->");
	const body: string[] = [];
	for (const raw of lines.slice(start + 1)) {
		const line = raw.trim();
		if (line === "<!-- near-hint:end -->") break;
		if (!line || line.startsWith("<!--")) continue;
		body.push(line);
	}
	return body.join("\n");
}

function loadExtension() {
	const hooks: Record<string, ((event: any, ctx: any) => any)[]> = {};
	languageZh({
		on(evt: string, fn: any) {
			(hooks[evt] ||= []).push(fn);
			return () => {};
		},
	} as any);
	return hooks;
}

function firstHook(hooks: Record<string, ((event: any, ctx: any) => any)[]>, name: string) {
	return hooks[name]?.[0];
}

const driftText = "Let me check the parser again. The current implementation seems wrong because it drops trailing tokens, and I need to verify how the caller handles the fallback path in that case.";
const okText = "我先看一下解析器的实现，当前看起来有问题：它会丢掉尾部 token。需要确认调用方在 fallback 路径下怎么处理，然后再决定改哪里。";

test("导出为默认函数, 只注册 context hook; 不再往 system prompt 注入(AGENTS.md 已有条款)", () => {
	assert.equal(typeof languageZh, "function");
	const hooks = loadExtension();
	assert.equal(typeof firstHook(hooks, "context"), "function");
	assert.equal(firstHook(hooks, "before_agent_start"), undefined, "不再碰 system prompt");
});

test("漂移提醒正文来自 SSOT near-hint 整块(不能只取首行标签)", () => {
	const expected = ssotNearHint();
	assert.equal(DRIFT_REMINDER, expected);
	assert.ok(DRIFT_REMINDER.includes("中文"), "提醒必须含中文指令");
	assert.ok(DRIFT_REMINDER.includes("漂移"), "提醒必须含漂移纠正句");
});

test("isDrifted: 英文思考判漂移, 中文思考不判, 简短文本不判, 代码占比高不误判", () => {
	assert.equal(isDrifted(driftText), true);
	assert.equal(isDrifted(okText), false);
	assert.equal(isDrifted("Check the file."), false, "短句不判");
	const codeHeavy = "看这个函数：\n```ts\nexport function veryLongEnglishNameForTesting(alpha: string, beta: number) { return alpha.repeat(beta); }\n```\n这里的逻辑不对，要核对调用方。";
	assert.equal(isDrifted(codeHeavy), false, "代码块去掉后仍是中文");
});

test("context: 最后一条 assistant 思考漂移时追加中文提醒; 正常时不追加", () => {
	const ctxHandler = firstHook(loadExtension(), "context")!;
	const drifted = {
		messages: [
			{ role: "user", content: "继续" },
			{ role: "assistant", content: [{ type: "thinking", thinking: driftText }, { type: "text", text: "ok" }] },
			{ role: "toolResult", content: [] },
		],
	};
	const ret = ctxHandler(drifted, { hasUI: false });
	assert.ok(ret && Array.isArray(ret.messages), "应返回 messages");
	assert.equal(ret.messages.length, 4);
	const added = ret.messages[3];
	assert.equal(added.role, "custom");
	assert.equal(added.customType, DRIFT_CUSTOM_TYPE);
	assert.equal(added.content, DRIFT_REMINDER);
	assert.ok(added.content.includes("中文"));

	const normal = {
		messages: [
			{ role: "user", content: "继续" },
			{ role: "assistant", content: [{ type: "thinking", thinking: okText }, { type: "text", text: "好" }] },
		],
	};
	assert.equal(ctxHandler(normal, { hasUI: false }), undefined, "正常思考不注入");
	assert.equal(ctxHandler({ messages: [{ role: "user", content: "hi" }] }, { hasUI: false }), undefined, "无 assistant 不注入");
});

test("context: 尾部已是漂移提醒时不重复堆叠", () => {
	const ctxHandler = firstHook(loadExtension(), "context")!;
	const msgs = [
		{ role: "user", content: "继续" },
		{ role: "assistant", content: [{ type: "thinking", thinking: driftText }] },
		{ role: "custom", customType: DRIFT_CUSTOM_TYPE, content: DRIFT_REMINDER, display: false, timestamp: 1 },
	];
	assert.equal(ctxHandler({ messages: msgs }, { hasUI: false }), undefined);
});

test("连续漂移走共享核心升级提醒", () => {
	let handler: any = null;
	const pi: any = { on: (evt: string, fn: any) => { if (evt === "context") handler = fn; } };
	languageZh(pi);
	const assistant = (thinking: string) => ({ role: "assistant", content: [{ type: "thinking", thinking }] });
	const drift = driftText;
	const custom = () => ({ role: "custom", customType: DRIFT_CUSTOM_TYPE, content: DRIFT_REMINDER });
	const base: any[] = [{ role: "user", content: "hi" }, assistant(drift)];
	const out1 = handler({ messages: base }, { hasUI: false });
	assert.equal(out1?.messages?.length, 3, "原始 2 条 + 首次提醒 1 条");
	const s2 = [...base, custom(), assistant(drift)];
	const out2 = handler({ messages: s2 }, { hasUI: false });
	assert.equal(out2, undefined, "首轮后隔两轮再升级");
	const s3 = [...s2, assistant(drift)];
	const out3 = handler({ messages: s3 }, { hasUI: false });
	assert.equal(out3?.messages?.length, 6, "原始 5 条 + 升级提醒 1 条");
	assert.match(out3.messages.at(-1).content, /连续/);
});
