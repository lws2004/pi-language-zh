import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import languageZh from "../extensions/language-zh.ts";

const SSOT = join(homedir(), ".agents", "discipline", "global-discipline.md");

function ssotNearHint(): string {
  const lines = readFileSync(SSOT, "utf8").split("\n");
  const start = lines.indexOf("<!-- near-hint:start -->");
  for (const raw of lines.slice(start + 1)) {
    const line = raw.trim();
    if (line === "<!-- near-hint:end -->") break;
    if (!line || line.startsWith("<!--")) continue;
    return line;
  }
  return "";
}

function loadExtension() {
  let handler: ((event: any, ctx: any) => any) | undefined;
  languageZh({
    on(evt: string, fn: any) {
      if (evt === "before_agent_start") handler = fn;
      return () => {};
    },
  } as any);
  return handler;
}

test("导出为默认函数, 注册 before_agent_start hook", () => {
  assert.equal(typeof languageZh, "function");
  assert.equal(typeof loadExtension(), "function");
});

test("hook 把 SSOT 近因写入 sections.language_near", () => {
  const handler = loadExtension()!;
  const event: any = { systemPromptOptions: { sections: {} } };
  handler(event, {});
  const expected = ssotNearHint() || "请用中文进行全部思考与回复(包括内部推理),不要用英文句子或英文推理;代码、命令、路径、专名、数字除外。";
  assert.equal(event.systemPromptOptions.sections.language_near, expected);
  assert.ok(event.systemPromptOptions.sections.language_near.includes("中文"));
});

test("hook 不注入 message、不替换 systemPrompt(避免历史漂移与 cache miss)", () => {
  const handler = loadExtension()!;
  const event: any = { systemPromptOptions: { sections: {} } };
  const ret = handler(event, {});
  assert.equal(ret, undefined, "handler 应无返回值");
  assert.deepEqual(Object.keys(event.systemPromptOptions.sections), ["language_near"]);
  assert.equal((event as any).message, undefined);
});

test("hook 幂等: 重复触发 sections 仍只有一个键", () => {
  const handler = loadExtension()!;
  const event: any = { systemPromptOptions: { sections: {} } };
  handler(event, {});
  handler(event, {});
  assert.equal(Object.keys(event.systemPromptOptions.sections).length, 1);
});
