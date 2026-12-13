import { expect, test } from "bun:test";
import { rewriteResponsesPayloadWithNativeReplay } from "./payload-rewrite";
import { serializeMessagesToResponsesInput } from "./serializer";
import { createNativeCompactionDetails, NATIVE_COMPACTION_FALLBACK_SUMMARY } from "./types";

const stamp = "2026-09-25T12:00:00.000Z";
const model = { provider: "openai", api: "openai-responses", id: "gpt-test", baseUrl: "https://example.invalid/v1", input: ["text"], reasoning: false };
const user = (id: string, parentId: string | null, text: string) => ({
	type: "message", id, parentId, timestamp: stamp,
	message: { role: "user", content: [{ type: "text", text }], timestamp: 1 },
});
const checkpoint = {
	type: "compaction", id: "checkpoint", parentId: "kept", timestamp: stamp,
	firstKeptEntryId: "kept", summary: NATIVE_COMPACTION_FALLBACK_SUMMARY, tokensBefore: 2000,
	details: createNativeCompactionDetails({
		provider: model.provider, api: model.api, model: model.id, baseUrl: model.baseUrl,
		compactedWindow: [{ type: "compaction", encrypted_content: "blob" }],
	}),
};
const summary = { role: "compactionSummary", summary: NATIVE_COMPACTION_FALLBACK_SUMMARY, tokensBefore: 2000, timestamp: 1 };
const preamble = { role: "system", content: "Current prompt" };

function replayPayload(messages: unknown[]) {
	return {
		model: model.id,
		input: [preamble, ...serializeMessagesToResponsesInput(model as never, messages as never)],
		instructions: "Current prompt",
	};
}

test("native replay aligns and keeps an edited post-checkpoint tail", () => {
	const old = user("old", null, "hidden old fact");
	const kept = user("kept", "old", "kept fact");
	const tail = user("tail", "checkpoint", "stale tail");
	const edit = { type: "context_edit", id: "edit", parentId: "tail", timestamp: stamp,
		targetId: "tail", replacement: { content: [{ type: "text", text: "edited tail" }] } };
	const editedTail = { ...tail.message, content: [{ type: "text", text: "edited tail" }] };
	const result = rewriteResponsesPayloadWithNativeReplay({
		model: model as never,
		payload: replayPayload([summary, kept.message, editedTail]),
		branchEntries: [old, kept, checkpoint, tail, edit] as never,
		compactionEntry: checkpoint as never,
	});
	expect(result.ok).toBe(true);
	if (result.ok) {
		expect(JSON.stringify(result.rewrittenPayload.input)).toContain("edited tail");
		expect(JSON.stringify(result.rewrittenPayload.input)).not.toContain("stale tail");
		expect(result.rewrittenPayload.input).toContainEqual({ type: "compaction", encrypted_content: "blob" });
	}
});

test("native replay does not resurrect an omitted post-checkpoint turn", () => {
	const old = user("old", null, "hidden old fact");
	const kept = user("kept", "old", "kept fact");
	const tail = user("tail", "checkpoint", "abandoned attempt");
	const edit = { type: "context_edit", id: "omit", parentId: "tail", timestamp: stamp,
		targetId: "tail", replacement: null };
	const result = rewriteResponsesPayloadWithNativeReplay({
		model: model as never,
		payload: replayPayload([summary, kept.message]),
		branchEntries: [old, kept, checkpoint, tail, edit] as never,
		compactionEntry: checkpoint as never,
	});
	expect(result.ok).toBe(true);
	if (result.ok) expect(JSON.stringify(result.rewrittenPayload.input)).not.toContain("abandoned attempt");
});

test("editing pre-checkpoint history after compaction cannot replay a stale opaque blob", () => {
	const old = user("old", null, "hidden old fact");
	const kept = user("kept", "old", "original kept fact");
	const edit = { type: "context_edit", id: "edit-kept", parentId: "checkpoint", timestamp: stamp,
		targetId: "kept", replacement: { content: [{ type: "text", text: "new kept fact" }] } };
	const editedKept = { ...kept.message, content: [{ type: "text", text: "new kept fact" }] };
	const result = rewriteResponsesPayloadWithNativeReplay({
		model: model as never,
		payload: replayPayload([summary, editedKept]),
		branchEntries: [old, kept, checkpoint, edit] as never,
		compactionEntry: checkpoint as never,
	});
	expect(result).toMatchObject({ ok: false, reason: "native-history-edited-after-checkpoint" });
});

test("native replay accepts Pi 1.7 completed status on a function call", () => {
	const old = user("old", null, "hidden old fact");
	const kept = user("kept", "old", "kept fact");
	const assistant = {
		type: "message", id: "assistant", parentId: "checkpoint", timestamp: stamp,
		message: {
			role: "assistant", provider: model.provider, api: model.api, model: model.id,
			stopReason: "toolUse", timestamp: 2,
			content: [{ type: "toolCall", id: "call_read|fc_read", name: "read", arguments: { path: "synthetic" } }],
		},
	};
	const tool = {
		type: "message", id: "tool", parentId: "assistant", timestamp: stamp,
		message: {
			role: "toolResult", toolCallId: "call_read|fc_read", toolName: "read", isError: false,
			content: [{ type: "text", text: "ok" }], timestamp: 3,
		},
	};
	const next = user("next", "tool", "continue");
	const payload = replayPayload([summary, kept.message, assistant.message, tool.message, next.message]);
	payload.input = payload.input.map((item) =>
		item && typeof item === "object" && (item as { type?: unknown }).type === "function_call"
			? { ...(item as Record<string, unknown>), status: "completed" }
			: item,
	);
	const result = rewriteResponsesPayloadWithNativeReplay({
		model: model as never,
		payload,
		branchEntries: [old, kept, checkpoint, assistant, tool, next] as never,
		compactionEntry: checkpoint as never,
	});
	expect(result.ok).toBe(true);
});

test("native replay accepts Pi grammar custom-tool conversion", () => {
	const old = user("old", null, "hidden old fact");
	const kept = user("kept", "old", "kept fact");
	const assistant = {
		type: "message", id: "assistant", parentId: "checkpoint", timestamp: stamp,
		message: {
			role: "assistant", provider: model.provider, api: model.api, model: model.id,
			stopReason: "toolUse", timestamp: 2,
			content: [{ type: "toolCall", id: "call_search|fc_search", name: "search", arguments: { input: JSON.stringify({ query: "pi" }) } }],
		},
	};
	const tool = {
		type: "message", id: "tool", parentId: "assistant", timestamp: stamp,
		message: {
			role: "toolResult", toolCallId: "call_search|fc_search", toolName: "search", isError: false,
			content: [{ type: "text", text: "ok" }], timestamp: 3,
		},
	};
	const next = user("next", "tool", "continue");
	const payload = replayPayload([summary, kept.message, assistant.message, tool.message, next.message]);
	payload.input = payload.input.map((item) => {
		if (!item || typeof item !== "object") return item;
		const typed = item as Record<string, unknown>;
		if (typed.type === "function_call") {
			const args = JSON.parse(String(typed.arguments)) as { input: string };
			return { type: "custom_tool_call", call_id: typed.call_id, name: typed.name, input: args.input, status: "completed" };
		}
		if (typed.type === "function_call_output") return { ...typed, type: "custom_tool_call_output" };
		return item;
	});
	const result = rewriteResponsesPayloadWithNativeReplay({
		model: model as never,
		payload,
		branchEntries: [old, kept, checkpoint, assistant, tool, next] as never,
		compactionEntry: checkpoint as never,
	});
	expect(result.ok).toBe(true);
});
