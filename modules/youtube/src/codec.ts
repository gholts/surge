const fieldSpecs: Partial<Record<MessageType, Map<number, FieldSpec>>> =
    Object.create(null);
const wireState = Symbol("wireState");
function markChanged(state: WireState | undefined, name: string) {
    while (state) {
        (state.changed ??= new Set<string>()).add(name);
        name = state.parentName!;
        state = state.parent;
    }
}
function readField(
    field: WireField,
    depth: number,
    state: WireState,
): ProtoValue {
    const [, name, kind] = field.spec!;
    return kind === "bytes"
        ? field.data
        : kind === "string"
          ? utf8.decode(field.data)
          : kind === "bool"
            ? numberValue(field.data) !== 0
            : kind === "uint"
              ? numberValue(field.data)
              : decodeMessage(
                    kind as MessageType,
                    field.data,
                    depth + 1,
                    state,
                    name,
                );
}
function decodeMessage(
    type: MessageType,
    bytes: Uint8Array,
    depth = 0,
    parent?: WireState,
    parentName?: string,
): ProtoNode {
    if (depth > 64) throw new Error("Protobuf nesting limit");
    const message: ProtoNode = {},
        fields = wireFields(bytes);
    const counts = fields.length > 1 ? new Map<string, number>() : null;
    const state: WireState = { bytes, fields, parent, parentName };
    const specs = (fieldSpecs[type] ??= new Map(
        schema[type].map((spec) => [spec[0], spec]),
    ));
    Object.defineProperty(message, wireState, { value: state });
    for (const [, name, , repeated] of schema[type])
        if (repeated) message[name] = [];
    if (counts)
        for (const field of fields) {
            const spec = specs.get(field.no);
            if (
                !spec ||
                field.wire !==
                    (spec[2] === "bool" || spec[2] === "uint" ? 0 : 2)
            )
                continue;
            field.spec = spec;
            if (!spec[3]) counts.set(spec[1], (counts.get(spec[1]) ?? 0) + 1);
        }
    let lazyNames: Set<string> | undefined;
    for (const field of fields) {
        const spec = counts ? field.spec : specs.get(field.no);
        if (
            !spec ||
            field.wire !== (spec[2] === "bool" || spec[2] === "uint" ? 0 : 2)
        )
            continue;
        field.spec = spec;
        const [, name, kind, repeated] = spec;
        if (!repeated && (counts?.get(name) ?? 0) > 1) {
            delete field.spec;
            continue;
        }
        // Decode present optional branches lazily; keep content eager.
        if ((schema as Schema)[kind] && !contentTypes.has(kind)) {
            if (lazyNames?.has(name)) continue;
            (lazyNames ??= new Set<string>()).add(name);
            state.type = type;
            state.deferred = true;
            Object.defineProperty(message, name, {
                enumerable: true,
                configurable: true,
                get() {
                    const value = repeated
                        ? fields
                              .filter((record) => record.spec?.[1] === name)
                              .map((record) => readField(record, depth, state))
                        : readField(field, depth, state);
                    Object.defineProperty(message, name, {
                        value,
                        enumerable: true,
                        writable: true,
                        configurable: true,
                    });
                    return value;
                },
            });
        } else {
            const value = readField(field, depth, state);
            if (repeated) (message[name] as ProtoValue[]).push(value);
            else message[name] = value;
        }
    }
    return message;
}
function setField<M extends ProtoNode, K extends keyof M & string>(
    message: M,
    name: K,
    value: M[K],
) {
    const previous = message[name];
    const same =
        Array.isArray(previous) && Array.isArray(value)
            ? previous.length === value.length &&
              previous.every((item, i) => item === value[i])
            : previous === value;
    if (same) return false;
    message[name] = value;
    if (message[wireState]) markChanged(message[wireState], name);
    return true;
}
type ProtoOutput = { chunks: Uint8Array[]; length: number };

function appendBytes(out: ProtoOutput, bytes: Uint8Array) {
    out.chunks.push(bytes);
    out.length += bytes.length;
}

function appendField(out: ProtoOutput, spec: FieldSpec, value: ProtoValue) {
    const [no, , kind] = spec;
    if (kind === "bool" || kind === "uint") {
        appendBytes(out, varint(no * 8));
        appendBytes(
            out,
            varint(kind === "bool" ? Number(!!value) : (value as number)),
        );
        return;
    }
    appendBytes(out, varint(no * 8 + 2));
    if (kind === "bytes" || kind === "string") {
        const bytes =
            kind === "bytes"
                ? (value as Uint8Array)
                : textEncoder.encode(value as string);
        appendBytes(out, varint(bytes.length));
        appendBytes(out, bytes);
        return;
    }
    // Reserve the length prefix. Children write directly to the same output.
    const prefix = out.chunks.length;
    out.chunks.push(EMPTY_BYTES);
    const start = out.length;
    appendMessage(out, kind as MessageType, value as ProtoNode);
    const length = varint(out.length - start);
    out.chunks[prefix] = length;
    out.length += length.length;
}

const EMPTY_BYTES = new Uint8Array();

function appendMessage(
    out: ProtoOutput,
    type: MessageType,
    message: ProtoNode,
) {
    const state = message[wireState];
    if (state && !state.changed) return appendBytes(out, state.bytes);
    // Filter or append repeated values; preserve survivor order.
    const remaining = new Map<string, Map<ProtoValue, ProtoValue>>(),
        handled = new Set<string>();
    const identity = (value: ProtoValue, kind: string) =>
        (schema as Schema)[kind]
            ? ((value as ProtoNode)[wireState]?.bytes ?? value)
            : value;
    function values(spec: FieldSpec): ProtoValue[] {
        const [, name, , repeated] = spec;
        return repeated
            ? ((message[name] as ProtoValue[]) ?? [])
            : message[name] === undefined
              ? []
              : [message[name]];
    }
    for (const spec of schema[type]) {
        const [, name, kind, repeated] = spec;
        if (!repeated || !state?.changed?.has(name)) continue;
        remaining.set(
            name,
            new Map(
                values(spec).map((value) => [identity(value, kind), value]),
            ),
        );
    }
    for (const field of state?.fields ?? []) {
        if (!field.spec || !state!.changed!.has(field.spec[1])) {
            appendBytes(out, field.raw);
            continue;
        }
        const [, name, kind, repeated] = field.spec;
        handled.add(name);
        if (repeated) {
            const pending = remaining.get(name)!;
            if (!pending.has(field.data)) continue;
            const value = pending.get(field.data)!;
            pending.delete(field.data);
            if (
                !(schema as Schema)[kind] ||
                !(value as ProtoNode)[wireState]?.changed
            )
                appendBytes(out, field.raw);
            else appendField(out, field.spec, value);
        } else {
            const value = message[name];
            if (value === undefined) continue;
            if (
                identity(value, kind) === field.data &&
                (!(schema as Schema)[kind] ||
                    !(value as ProtoNode)[wireState]?.changed)
            )
                appendBytes(out, field.raw);
            else appendField(out, field.spec, value);
        }
    }
    for (const spec of schema[type]) {
        const [, name, , repeated] = spec;
        if (state && !state.changed!.has(name)) continue;
        if (repeated && remaining.has(name)) {
            for (const value of remaining.get(name)!.values())
                appendField(out, spec, value);
        } else if (!handled.has(name))
            for (const value of values(spec)) appendField(out, spec, value);
    }
}

function encodeChunks(type: MessageType, message: ProtoNode) {
    const out: ProtoOutput = { chunks: [], length: 0 };
    appendMessage(out, type, message);
    return out;
}
function sameOutput(out: ProtoOutput, original: Uint8Array) {
    if (out.length !== original.length) return false;
    let offset = 0;
    for (const chunk of out.chunks) {
        const start = offset;
        offset += chunk.length;
        if (
            chunk.buffer === original.buffer &&
            chunk.byteOffset === original.byteOffset + start
        )
            continue;
        if (!sameBytes(chunk, original.subarray(start, offset))) return false;
    }
    return true;
}
function encodeField(spec: FieldSpec, value: ProtoValue) {
    const out: ProtoOutput = { chunks: [], length: 0 };
    appendField(out, spec, value);
    return concatBytes(out.chunks);
}
function encodeMessage(type: MessageType, message: ProtoNode) {
    const state = message[wireState];
    if (state && !state.changed) return state.bytes;
    const out = encodeChunks(type, message);
    return state && sameOutput(out, state.bytes)
        ? state.bytes
        : concatBytes(out.chunks);
}
function codec<T extends MessageType>(type: T) {
    return {
        fromBinary: (bytes: Uint8Array) =>
            decodeMessage(type, bytes) as Message<T>,
        toBinary: (message: Message<T>) => encodeMessage(type, message),
    };
}
const EMPTY_FIELDS: WireField[] = [];
function unknownFields(message: ProtoNode): WireField[] {
    const state = message[wireState];
    if (!state) return EMPTY_FIELDS;
    if (state.unknown) return state.unknown;
    if (
        !state.fields.length ||
        (state.fields.length === 1 && state.fields[0].spec)
    )
        return EMPTY_FIELDS;
    let unknown: WireField[] | undefined;
    for (const field of state.fields)
        if (!field.spec) (unknown ??= []).push(field);
    return (state.unknown = unknown ?? EMPTY_FIELDS);
}

// Patch opaque fields without adding them to the content schema.
function rewriteUnknownField(
    message: ProtoNode,
    no: number,
    transform: (bytes: Uint8Array) => Uint8Array | undefined,
) {
    let edits: { field: WireField; data: Uint8Array | undefined }[] | undefined;
    for (const field of unknownFields(message)) {
        if (field.no !== no || field.wire !== 2) continue;
        const data = transform(field.data);
        if (data && sameBytes(data, field.data)) continue;
        (edits ??= []).push({ field, data });
    }
    if (!edits) return false;
    const state = message[wireState]!;
    for (const { field, data } of edits) {
        if (data) {
            field.data = data;
            field.raw = encodeField([no, "", "bytes"], data);
        } else {
            state.fields.splice(state.fields.indexOf(field), 1);
        }
    }
    state.unknown = undefined;
    // No declared field changed; propagate via parentName.
    markChanged(state, "");
    return true;
}

// Rewrite every length-delimited field `no`; undefined drops it.
// Preserve siblings and repeated fields.
function rewriteFields(
    bytes: Uint8Array,
    no: number,
    transform: (bytes: Uint8Array) => Uint8Array | undefined,
) {
    let changed = false;
    const chunks = wireFields(bytes).flatMap((field) => {
        if (field.no !== no || field.wire !== 2) return [field.raw];
        const data = transform(field.data);
        if (data && sameBytes(data, field.data)) return [field.raw];
        changed = true;
        return data ? [encodeField([no, "", "bytes"], data)] : [];
    });
    return changed ? concatBytes(chunks) : bytes;
}
function rewriteBinaryPath(
    bytes: Uint8Array,
    path: number[],
    transform: (bytes: Uint8Array) => Uint8Array,
): Uint8Array {
    return path.length
        ? rewriteFields(bytes, path[0], (data) =>
              rewriteBinaryPath(data, path.slice(1), transform),
          )
        : transform(bytes);
}
