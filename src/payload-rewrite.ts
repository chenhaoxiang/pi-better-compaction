import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { Api, Model } from "@earendil-works/pi-ai";
import {
	buildSessionProjection,
	type BranchSummaryEntry,
	type CustomMessageEntry,
	type SessionEntry,
	type SessionMessageEntry,
} from "@earendil-works/pi-coding-agent";
import type { ResponsesCompatibleRequestPayload } from "./runtime";
import type { NativeCompactionEntry } from "./types";
import {
	compareResponsesInputParity,
	serializeMessagesToResponsesInput,
	type ResponsesInputContentItem,
	type ResponsesInputItem,
	type ResponsesInputMessageItem,
} from "./serializer";

export type FreshAuthoritativePreamble = {
	instructions?: string;
	leadingInput: ResponsesInputMessageItem[];
	trailingInput: ResponsesInputMessageItem[];
};

export type SerializedReplaySlice = {
	entries: SessionEntry[];
	messages: AgentMessage[];
	input: ResponsesInputItem[];
};

export type NativeReplaySegments = {
	boundaryIndex: number;
	firstKeptEntryIndex: number;
	instructions?: string;
	freshPreamble: ResponsesInputMessageItem[];
	trailingPreamble: ResponsesInputMessageItem[];
	compactionSummary: ResponsesInputItem[];
	preCompactionKeptWindow: SerializedReplaySlice;
	compactedWindow: unknown[];
	postCompactionTail: SerializedReplaySlice;
	originalPiReplayInput: ResponsesInputItem[];
	replayInput: unknown[];
};

export type NativeReplayPayloadRewrite = {
	ok: true;
	segments: NativeReplaySegments;
	rewrittenPayload: ResponsesCompatibleRequestPayload;
};

export type NativeReplayPayloadRewriteFailureReason =
	| "compaction-boundary-not-found"
	| "first-kept-entry-not-found"
	| "unsupported-instructions"
	| "invalid-compacted-window"
	| "native-history-edited-after-checkpoint"
	| "unexpected-compaction-after-boundary"
	| "expected-pi-replay-mismatch";

export type NativeReplayPayloadRewriteFailure = {
	ok: false;
	reason: NativeReplayPayloadRewriteFailureReason;
	parity?: {
		actual: string[];
		expected: string[];
		mismatches: string[];
	};
};

export type NativeReplayPayloadRewriteResult =
	| NativeReplayPayloadRewrite
	| NativeReplayPayloadRewriteFailure;

function isRecord(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value);
}

function isResponsesInputContentItem(value: unknown): value is ResponsesInputContentItem {
	if (!isRecord(value) || typeof value.type !== "string") {
		return false;
	}

	if (value.type === "input_text") {
		return typeof value.text === "string";
	}

	if (value.type === "input_image") {
		return value.detail === "auto" && typeof value.image_url === "string";
	}

	return false;
}

function isResponsesInputMessageRole(value: unknown): value is ResponsesInputMessageItem["role"] {
	return value === "user" || value === "developer" || value === "system";
}

function isPreambleRole(value: ResponsesInputMessageItem["role"]): value is "developer" | "system" {
	return value === "developer" || value === "system";
}

function isResponsesInputMessageItem(value: unknown): value is ResponsesInputMessageItem {
	if (!isRecord(value) || !isResponsesInputMessageRole(value.role)) {
		return false;
	}

	const { content } = value;
	return typeof content === "string" || (Array.isArray(content) && content.every(isResponsesInputContentItem));
}

function cloneResponsesInputContentItem(item: ResponsesInputContentItem): ResponsesInputContentItem {
	return item.type === "input_text"
		? {
			type: "input_text",
			text: item.text,
		}
		: {
			type: "input_image",
			detail: "auto",
			image_url: item.image_url,
		};
}

function cloneResponsesInputMessageItem(item: ResponsesInputMessageItem): ResponsesInputMessageItem {
	return {
		role: item.role,
		content: typeof item.content === "string" ? item.content : item.content.map(cloneResponsesInputContentItem),
	};
}

function cloneStructuredValue(value: unknown): unknown {
	if (
		value === undefined ||
		value === null ||
		typeof value === "string" ||
		typeof value === "number" ||
		typeof value === "boolean"
	) {
		return value;
	}

	if (Array.isArray(value)) {
		return value.map(cloneStructuredValue);
	}

	if (isRecord(value)) {
		const clone: Record<string, unknown> = {};
		for (const [key, nested] of Object.entries(value)) {
			clone[key] = cloneStructuredValue(nested);
		}
		return clone;
	}

	throw new Error(`Unsupported structured value: ${typeof value}`);
}

function cloneOpaqueCompactedWindow(compactedWindow: readonly unknown[]): unknown[] | undefined {
	const cloned: unknown[] = [];

	for (const item of compactedWindow) {
		if (!isRecord(item)) {
			return undefined;
		}

		try {
			cloned.push(cloneStructuredValue(item));
		} catch {
			return undefined;
		}
	}

	return cloned;
}

function cloneResponsesInputSlice(items: readonly unknown[]): ResponsesInputItem[] | undefined {
	const cloned: ResponsesInputItem[] = [];

	for (const item of items) {
		try {
			cloned.push(cloneStructuredValue(item) as ResponsesInputItem);
		} catch {
			return undefined;
		}
	}

	return cloned;
}

function areEquivalentValues(left: unknown, right: unknown): boolean {
	if (Object.is(left, right)) {
		return true;
	}

	if (Array.isArray(left) || Array.isArray(right)) {
		if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
			return false;
		}

		for (let index = 0; index < left.length; index++) {
			if (!areEquivalentValues(left[index], right[index])) {
				return false;
			}
		}

		return true;
	}

	if (isRecord(left) || isRecord(right)) {
		if (!isRecord(left) || !isRecord(right)) {
			return false;
		}

		const leftKeys = Object.keys(left).sort();
		const rightKeys = Object.keys(right).sort();
		if (!areEquivalentValues(leftKeys, rightKeys)) {
			return false;
		}

		for (const key of leftKeys) {
			if (!areEquivalentValues(left[key], right[key])) {
				return false;
			}
		}

		return true;
	}

	return false;
}

/**
 * Pi 1.7 marks replayed function/custom tool calls as completed. Older Pi
 * converters (including the pinned development SDK) omit that input-only
 * status, so accept only this additive, closed compatibility field during
 * replay alignment. Pi can also switch a grammar-constrained call between
 * function_call and custom_tool_call; that conversion is accepted only when
 * the custom input is exactly the sole string argument wrapped by the older
 * function-call shape. Other type or field changes remain fail-closed.
 */
function isReplayCallType(value: unknown): value is "function_call" | "custom_tool_call" {
	return value === "function_call" || value === "custom_tool_call";
}

function isReplayOutputType(value: unknown): value is "function_call_output" | "custom_tool_call_output" {
	return value === "function_call_output" || value === "custom_tool_call_output";
}

function isReplayStatusCompatible(left: Record<string, unknown>, right: Record<string, unknown>): boolean {
	const leftStatus = left.status;
	const rightStatus = right.status;
	return leftStatus === rightStatus ||
		(leftStatus === undefined && rightStatus === "completed") ||
		(leftStatus === "completed" && rightStatus === undefined);
}

function areReplayEquivalentToolCalls(left: Record<string, unknown>, right: Record<string, unknown>): boolean {
	if (!isReplayCallType(left.type) || !isReplayCallType(right.type)) return false;
	if (!isReplayStatusCompatible(left, right)) return false;

	if (left.type === right.type) {
		const leftWithoutStatus = { ...left };
		const rightWithoutStatus = { ...right };
		delete leftWithoutStatus.status;
		delete rightWithoutStatus.status;
		return areEquivalentValues(leftWithoutStatus, rightWithoutStatus);
	}

	const functionCall = left.type === "function_call" ? left : right;
	const customToolCall = left.type === "custom_tool_call" ? left : right;
	const terminalStatus = (value: unknown) => value === undefined || value === "completed";
	if (!terminalStatus(functionCall.status) || !terminalStatus(customToolCall.status) ||
		functionCall.call_id !== customToolCall.call_id || functionCall.name !== customToolCall.name ||
		typeof functionCall.arguments !== "string" || typeof customToolCall.input !== "string") return false;

	const functionId = functionCall.id;
	const customId = customToolCall.id;
	if (functionId !== undefined && (typeof functionId !== "string" || !functionId.startsWith("fc_"))) return false;
	if (customId !== undefined && (typeof customId !== "string" || !customId.startsWith("ctc_"))) return false;
	if (functionId !== undefined && customId !== undefined && !areEquivalentValues(functionId, customId)) return false;

	let argumentsValue: unknown;
	try {
		argumentsValue = JSON.parse(functionCall.arguments);
	} catch {
		return false;
	}
	if (!isRecord(argumentsValue)) return false;
	const argumentKeys = Object.keys(argumentsValue);
	if (argumentKeys.length !== 1 || typeof argumentsValue[argumentKeys[0]!] !== "string" ||
		argumentsValue[argumentKeys[0]!] !== customToolCall.input) return false;

	const normalizedFunctionCall = { ...functionCall };
	const normalizedCustomToolCall = { ...customToolCall };
	delete normalizedFunctionCall.type;
	delete normalizedCustomToolCall.type;
	delete normalizedFunctionCall.id;
	delete normalizedCustomToolCall.id;
	delete normalizedFunctionCall.status;
	delete normalizedCustomToolCall.status;
	delete normalizedFunctionCall.arguments;
	delete normalizedCustomToolCall.input;
	return areEquivalentValues(normalizedFunctionCall, normalizedCustomToolCall);
}

/**
 * Compare the two output item spellings used for ordinary and grammar tool calls.
 * The caller may replace output with undefined when comparing a pruned output run.
 */
function areReplayEquivalentValues(left: unknown, right: unknown): boolean {
	if (areEquivalentValues(left, right)) return true;
	if (!isRecord(left) || !isRecord(right)) return false;
	if (isReplayCallType(left.type) && isReplayCallType(right.type)) {
		return areReplayEquivalentToolCalls(left, right);
	}
	if (!isReplayOutputType(left.type) || !isReplayOutputType(right.type)) return false;
	if (left.type !== right.type &&
		!((left.type === "function_call_output" && right.type === "custom_tool_call_output") ||
			(left.type === "custom_tool_call_output" && right.type === "function_call_output"))) return false;
	const normalizedLeft = { ...left, type: "function_call_output" };
	const normalizedRight = { ...right, type: "function_call_output" };
	return areEquivalentValues(normalizedLeft, normalizedRight);
}

function isReplayOutputItem(value: unknown): value is Record<string, unknown> {
	return isRecord(value) && isReplayOutputType(value.type);
}

// Match pruned output runs by call ID; all other items must stay unchanged. -- PI/gpt-6-astra
/** @internal — exported for unit testing only */
export function alignPrunedInput(actual: readonly unknown[], expected: readonly unknown[]): number[] | undefined {
	const indices: number[] = [];
	let actualIndex = 0;
	for (let expectedIndex = 0; expectedIndex < expected.length;) {
		const item = expected[expectedIndex];
		if (isReplayOutputItem(item)) {
			const outputs = new Map<string, number>();
			while (expectedIndex < expected.length) {
				const output = expected[expectedIndex];
				if (!isReplayOutputItem(output)) break;
				if (typeof output.call_id !== "string" || outputs.has(output.call_id)) return undefined;
				outputs.set(output.call_id, expectedIndex++);
			}
			while (actualIndex < actual.length) {
				const output = actual[actualIndex];
				if (!isReplayOutputItem(output)) break;
				const index = typeof output.call_id === "string" ? outputs.get(output.call_id) : undefined;
				if (index === undefined || !areReplayEquivalentValues(
					{ ...output, output: undefined },
					{ ...(expected[index] as Record<string, unknown>), output: undefined },
				)) return undefined;
				outputs.delete(output.call_id as string);
				indices.push(index);
				actualIndex++;
			}
			if (outputs.size > 0) return undefined;
		} else {
			if (!areReplayEquivalentValues(actual[actualIndex], item)) return undefined;
			indices.push(expectedIndex++);
			actualIndex++;
		}
	}
	return actualIndex === actual.length ? indices : undefined;
}

/** Exact request-time pi-subagents provenance annotation; never a content wildcard. */
function withNoticeEnvelope(message: AgentMessage): AgentMessage {
	if (message.role !== "custom" || !/^subagent[-_][a-zA-Z0-9_-]+$/.test(message.customType) ||
		(Array.isArray(message.content) && message.content.length === 0)) return message;
	const open = `<pi_subagents_notice type="${message.customType}" origin="automated message from the pi-subagents extension, not typed by the user">`;
	return {
		...message,
		content: typeof message.content === "string"
			? `${open}\n${message.content}\n</pi_subagents_notice>`
			: [{ type: "text", text: `${open}\n` }, ...message.content, { type: "text", text: "\n</pi_subagents_notice>" }],
	};
}

function toBranchSummaryMessage(entry: BranchSummaryEntry): AgentMessage {
	return {
		role: "branchSummary",
		summary: entry.summary,
		fromId: entry.fromId,
		timestamp: new Date(entry.timestamp).getTime(),
	} as AgentMessage;
}

function toCustomMessage(entry: CustomMessageEntry): AgentMessage {
	return {
		role: "custom",
		customType: entry.customType,
		content: entry.content,
		display: entry.display,
		details: entry.details,
		timestamp: new Date(entry.timestamp).getTime(),
	} as AgentMessage;
}

function toSessionMessage(entry: SessionMessageEntry): AgentMessage {
	return entry.message;
}

function toReplayAgentMessage(entry: SessionEntry): AgentMessage | undefined {
	if (entry.type === "message") {
		return toSessionMessage(entry);
	}

	if (entry.type === "custom_message") {
		return toCustomMessage(entry);
	}

	if (entry.type === "branch_summary") {
		return toBranchSummaryMessage(entry);
	}

	return undefined;
}

function isPromptEnvelopeItem(item: unknown): item is ResponsesInputMessageItem {
	return isResponsesInputMessageItem(item) && isPreambleRole(item.role);
}

export function extractFreshAuthoritativePreamble(
	payload: ResponsesCompatibleRequestPayload,
): FreshAuthoritativePreamble | undefined {
	if (payload.instructions !== undefined && typeof payload.instructions !== "string") {
		return undefined;
	}

	// Developer/system items in Pi's Responses payload are prompt-level instructions,
	// not transcript entries from session history. Preserve them in the same leading
	// or trailing position that Pi authored so provider-added suffix prompts like
	// GPT-5's trailing developer "# Juice: 0 !important" survive replay unchanged.
	let leadingBoundary = 0;
	while (leadingBoundary < payload.input.length && isPromptEnvelopeItem(payload.input[leadingBoundary])) {
		leadingBoundary += 1;
	}

	let trailingBoundary = payload.input.length;
	while (trailingBoundary > leadingBoundary && isPromptEnvelopeItem(payload.input[trailingBoundary - 1])) {
		trailingBoundary -= 1;
	}

	for (let index = leadingBoundary; index < trailingBoundary; index++) {
		if (isPromptEnvelopeItem(payload.input[index])) {
			return undefined;
		}
	}

	return {
		...(typeof payload.instructions === "string" ? { instructions: payload.instructions } : {}),
		leadingInput: payload.input.slice(0, leadingBoundary).map((item) => cloneResponsesInputMessageItem(item as ResponsesInputMessageItem)),
		trailingInput: payload.input
			.slice(trailingBoundary)
			.map((item) => cloneResponsesInputMessageItem(item as ResponsesInputMessageItem)),
	};
}

function collectReplayMessages(entries: readonly SessionEntry[]): AgentMessage[] {
	const messages: AgentMessage[] = [];

	for (const entry of entries) {
		const message = toReplayAgentMessage(entry);
		if (message) {
			messages.push(message);
		}
	}

	return messages;
}

function createCompactionSummaryAgentMessage(entry: NativeCompactionEntry): AgentMessage {
	return {
		role: "compactionSummary",
		summary: entry.summary,
		tokensBefore: entry.tokensBefore,
		timestamp: new Date(entry.timestamp).getTime(),
	} as AgentMessage;
}

function createReplaySlice(
	entries: readonly SessionEntry[],
	messages: readonly AgentMessage[],
	input: readonly ResponsesInputItem[],
): SerializedReplaySlice {
	return {
		entries: [...entries],
		messages: [...messages],
		input: [...input],
	};
}

function findEntryIndexByIdBeforeBoundary(
	entries: readonly SessionEntry[],
	entryId: string,
	boundaryIndex: number,
): number | undefined {
	const index = entries.findIndex((entry, candidateIndex) => candidateIndex < boundaryIndex && entry.id === entryId);
	return index >= 0 ? index : undefined;
}

export function findCompactionBoundaryIndex(
	entries: readonly SessionEntry[],
	compactionEntryId: string,
): number | undefined {
	const boundaryIndex = entries.findIndex((entry) => entry.id === compactionEntryId);
	return boundaryIndex >= 0 ? boundaryIndex : undefined;
}

export function findEntriesStrictlyAfterCompactionBoundary(
	entries: readonly SessionEntry[],
	compactionEntryId: string,
): SessionEntry[] | undefined {
	const boundaryIndex = findCompactionBoundaryIndex(entries, compactionEntryId);
	if (boundaryIndex === undefined) {
		return undefined;
	}

	return entries.slice(boundaryIndex + 1);
}

function projectLinearBranch(entries: readonly SessionEntry[]) {
	if (entries.length === 0) return [];
	// A caller may supply only the post-checkpoint tail. Reconnect that in-memory
	// slice so Pi applies its last-wins context_edit semantics before serialization.
	const linked = entries.map((entry, index) => ({
		...entry,
		parentId: index === 0 ? null : entries[index - 1]!.id,
	})) as SessionEntry[];
	return buildSessionProjection(linked).entries;
}

export function collectLiveTailMessages(entries: readonly SessionEntry[]): AgentMessage[] {
	return projectLinearBranch(entries).flatMap((entry) => entry.messages);
}

export function serializeLiveTailToResponsesInput<TApi extends Api>(args: {
	model: Model<TApi>;
	entries: readonly SessionEntry[];
}): ResponsesInputItem[] {
	return serializeMessagesToResponsesInput(args.model, collectLiveTailMessages(args.entries));
}

function buildNativeReplaySegmentsInternal<TApi extends Api>(args: {
	model: Model<TApi>;
	payload: ResponsesCompatibleRequestPayload;
	branchEntries: readonly SessionEntry[];
	compactionEntry: NativeCompactionEntry;
}): NativeReplayPayloadRewriteResult {
	const boundaryIndex = findCompactionBoundaryIndex(args.branchEntries, args.compactionEntry.id);
	if (boundaryIndex === undefined) {
		return {
			ok: false,
			reason: "compaction-boundary-not-found",
		};
	}

	const firstKeptEntryIndex = findEntryIndexByIdBeforeBoundary(
		args.branchEntries,
		args.compactionEntry.firstKeptEntryId,
		boundaryIndex,
	);
	if (firstKeptEntryIndex === undefined) {
		return {
			ok: false,
			reason: "first-kept-entry-not-found",
		};
	}

	const freshPreamble = extractFreshAuthoritativePreamble(args.payload);
	if (!freshPreamble) {
		return {
			ok: false,
			reason: "unsupported-instructions",
		};
	}

	const newerCompactionEntry = args.branchEntries
		.slice(boundaryIndex + 1)
		.some((entry) => entry.type === "compaction");
	if (newerCompactionEntry) {
		return {
			ok: false,
			reason: "unexpected-compaction-after-boundary",
		};
	}

	// A persisted blob cannot incorporate an edit to history it already sealed.
	const sealedIds = new Set(args.branchEntries.slice(0, boundaryIndex).map((entry) => entry.id));
	if (args.branchEntries.slice(boundaryIndex + 1).some((entry) =>
		entry.type === "context_edit" && sealedIds.has(entry.targetId),
	)) {
		return { ok: false, reason: "native-history-edited-after-checkpoint" };
	}

	const compactedWindow = cloneOpaqueCompactedWindow(args.compactionEntry.details.compactedWindow);
	if (!compactedWindow) {
		return {
			ok: false,
			reason: "invalid-compacted-window",
		};
	}

	const preCompactionEntries = args.branchEntries.slice(firstKeptEntryIndex, boundaryIndex);
	const postCompactionEntries = args.branchEntries.slice(boundaryIndex + 1);
	// Project the whole branch once so edits after the checkpoint can still
	// replace or omit kept and tail messages before parity/replay alignment.
	const projectedById = new Map(projectLinearBranch(args.branchEntries).map(({ sourceEntry, messages }) =>
		[sourceEntry.id, messages] as const,
	));
	const preCompactionKeptMessages = preCompactionEntries.flatMap((entry) => projectedById.get(entry.id) ?? []);
	const postCompactionTailMessages = postCompactionEntries.flatMap((entry) => projectedById.get(entry.id) ?? []);
	const compactionSummaryMessage = createCompactionSummaryAgentMessage(args.compactionEntry);
	const serializedPiHistoryInput = serializeMessagesToResponsesInput(args.model, [
		compactionSummaryMessage,
		...preCompactionKeptMessages,
		...postCompactionTailMessages,
	]);
	const originalPiReplayInput: ResponsesInputItem[] = [
		...freshPreamble.leadingInput,
		...serializedPiHistoryInput,
		...freshPreamble.trailingInput,
	];

	let originalIndices = alignPrunedInput(args.payload.input, originalPiReplayInput);
	if (!originalIndices) {
		// A context handler can add provenance to persisted custom notices. Accept
		// only its exact envelope around the unchanged raw body/type/blocks. Do not
		// discard arbitrary custom rewrites, omitted messages or human changes.
		const messages = [compactionSummaryMessage, ...preCompactionKeptMessages, ...postCompactionTailMessages];
		const enveloped = messages.map(withNoticeEnvelope);
		if (enveloped.some((message, index) => message !== messages[index])) {
			const envelopeInput = [
				...freshPreamble.leadingInput,
				...serializeMessagesToResponsesInput(args.model, enveloped),
				...freshPreamble.trailingInput,
			];
			if (envelopeInput.length === originalPiReplayInput.length && args.payload.input.length === envelopeInput.length) {
				const comparableInput = args.payload.input.map((item, index) =>
					areEquivalentValues(item, envelopeInput[index]) ? originalPiReplayInput[index] : item,
				);
				originalIndices = alignPrunedInput(comparableInput, originalPiReplayInput);
			}
		}
	}
	if (!originalIndices) {
		const parity = compareResponsesInputParity(args.payload.input, originalPiReplayInput);
		return {
			ok: false,
			reason: "expected-pi-replay-mismatch",
			parity: {
				actual: parity.actual,
				expected: parity.expected,
				mismatches: parity.mismatches,
			},
		};
	}

	const freshPreambleCount = freshPreamble.leadingInput.length;
	const trailingPreambleCount = freshPreamble.trailingInput.length;
	const compactionSummaryCount = serializeMessagesToResponsesInput(args.model, [compactionSummaryMessage]).length;
	const preCompactionKeptCount = serializeMessagesToResponsesInput(args.model, preCompactionKeptMessages).length;
	const tailStartIndex = freshPreambleCount + compactionSummaryCount + preCompactionKeptCount;
	const tailEndIndex = originalPiReplayInput.length - trailingPreambleCount;
	const actualSlice = (start: number, end: number) => cloneResponsesInputSlice(
		args.payload.input.filter((_, index) => originalIndices[index] >= start && originalIndices[index] < end),
	);
	const actualCompactionSummary = actualSlice(freshPreambleCount, freshPreambleCount + compactionSummaryCount);
	const actualPreCompactionKeptWindow = actualSlice(freshPreambleCount + compactionSummaryCount, tailStartIndex);
	const actualPostCompactionTail = actualSlice(tailStartIndex, tailEndIndex);
	if (!actualCompactionSummary || !actualPreCompactionKeptWindow || !actualPostCompactionTail) {
		return {
			ok: false,
			reason: "expected-pi-replay-mismatch",
		};
	}

	const preCompactionKeptWindow = createReplaySlice(
		preCompactionEntries,
		preCompactionKeptMessages,
		actualPreCompactionKeptWindow,
	);
	const postCompactionTail = createReplaySlice(
		postCompactionEntries,
		postCompactionTailMessages,
		actualPostCompactionTail,
	);

	return {
		ok: true,
		segments: {
			boundaryIndex,
			firstKeptEntryIndex,
			instructions: freshPreamble.instructions,
			freshPreamble: freshPreamble.leadingInput,
			trailingPreamble: freshPreamble.trailingInput,
			compactionSummary: actualCompactionSummary,
			preCompactionKeptWindow,
			compactedWindow,
			postCompactionTail,
			originalPiReplayInput,
			replayInput: [
				...freshPreamble.leadingInput,
				...compactedWindow,
				...actualPostCompactionTail,
				...freshPreamble.trailingInput,
			],
		},
		rewrittenPayload: {
			...args.payload,
			...(freshPreamble.instructions !== undefined ? { instructions: freshPreamble.instructions } : {}),
			input: [
				...freshPreamble.leadingInput,
				...compactedWindow,
				...actualPostCompactionTail,
				...freshPreamble.trailingInput,
			],
		},
	};
}

export function buildNativeReplaySegments<TApi extends Api>(args: {
	model: Model<TApi>;
	payload: ResponsesCompatibleRequestPayload;
	branchEntries: readonly SessionEntry[];
	compactionEntry: NativeCompactionEntry;
}): NativeReplayPayloadRewriteResult {
	return buildNativeReplaySegmentsInternal(args);
}

export function rewriteResponsesPayloadWithNativeReplay<TApi extends Api>(args: {
	model: Model<TApi>;
	payload: ResponsesCompatibleRequestPayload;
	branchEntries: readonly SessionEntry[];
	compactionEntry: NativeCompactionEntry;
}): NativeReplayPayloadRewriteResult {
	return buildNativeReplaySegmentsInternal(args);
}
