// Bundle two missing layouts; resolve shared components from the response.
function onTheGoResourceId(update: Uint8Array) {
    const resource =
        binaryAt(update, [196886555]) ?? binaryAt(update, [426171394]);
    const id = resource && bytesField(resource, 1, true);
    return id && utf8.decode(id);
}

function bindTemplateReferences(
    bytes: Uint8Array,
    replacements: [Uint8Array, Uint8Array][],
    depth = 0,
): Uint8Array {
    for (const [before, after] of replacements)
        if (sameBytes(bytes, before)) return after;
    if (depth === 96) return bytes;
    let fields: WireField[];
    try {
        fields = wireFields(bytes);
    } catch {
        return bytes; // Literal text and opaque data are not nested messages.
    }
    let changed = false;
    const chunks = fields.map((field) => {
        if (field.wire !== 2) return field.raw;
        const data = bindTemplateReferences(
            field.data,
            replacements,
            depth + 1,
        );
        if (data === field.data) return field.raw;
        changed = true;
        return nativeField(field.no, data);
    });
    return changed ? concatBytes(chunks) : bytes;
}

function prepareOnTheGoResources(message: Message<"Next">) {
    if (unknownFields(message).some((field) => field.no === 777)) return;
    const framework = message.frameworkUpdates;
    const updates = framework && binaryAt(framework, [2]);
    if (!updates) return;
    const available = new Set<string>(),
        defined = new Set<string>();
    for (const field of wireFields(updates, 1)) {
        if (field.wire !== 2) continue;
        const id = onTheGoResourceId(field.data);
        if (id) {
            available.add(id);
            defined.add(id);
        }
        const report = binaryAt(field.data, [328964737]);
        if (!report) continue;
        for (const item of wireFields(report, 1)) {
            if (item.wire !== 2) continue;
            const name = binaryAt(item.data, [1]);
            const status = wireFields(item.data, 2).find((f) => f.wire === 0);
            // 1 = client has it; 2 = attached to response.
            if (name && status && [1, 2].includes(numberValue(status.data)))
                available.add(utf8.decode(name));
        }
    }
    // Reuse a compatible native template when the client already has it.
    const rootPrefix = ON_THE_GO_BUNDLE_TEMPLATE.slice(
        0,
        ON_THE_GO_BUNDLE_TEMPLATE.indexOf("|") + 1,
    );
    const existing = rootPrefix
        ? [...available].filter((value) => value.startsWith(rootPrefix))
        : [];
    if (existing.length === 1)
        return { template: existing[0], framework: framework! };
    const bundled = wireFields(decodeBase64(ON_THE_GO_RESOURCES_BASE64));
    const templates: Uint8Array[] = [];
    const fragments = new Map<string, Uint8Array>();
    const bundledIds = new Set<string>();
    for (const entry of bundled) {
        const id = onTheGoResourceId(entry.data);
        if (!id) continue;
        bundledIds.add(id);
        const fragment = binaryAt(entry.data, [426171394]);
        if (fragment) fragments.set(id, fragment);
        else if (binaryAt(entry.data, [196886555])) templates.push(entry.data);
    }
    const missing: Uint8Array[] = [];
    const neededFragments: string[] = [];
    let template = ON_THE_GO_BUNDLE_TEMPLATE;
    for (const entry of templates) {
        let resource = binaryAt(entry, [196886555])!;
        let id = onTheGoResourceId(entry)!;
        const replacements: [Uint8Array, Uint8Array][] = [];
        for (const dep of wireFields(resource, 5).filter((f) => f.wire === 2)) {
            const name = utf8.decode(dep.data);
            if (available.has(name)) continue;
            if (fragments.has(name)) {
                neededFragments.push(name);
                continue;
            }
            if (bundledIds.has(name)) continue;
            // Match public component names; fragment IDs are version-specific.
            const prefix = name.slice(0, name.indexOf("|") + 1);
            const matches = prefix
                ? [...available].filter((value) => value.startsWith(prefix))
                : [];
            if (matches.length !== 1) return;
            replacements.push([dep.data, textEncoder.encode(matches[0])]);
        }
        if (replacements.length) {
            resource = bindTemplateReferences(resource, replacements);
            if (
                replacements.some(([before]) =>
                    containsMarker(resource, before),
                )
            )
                return;
            const bound = binaryAt(resource, [2])!;
            // Hash each rebound layout for its cache ID.
            let hash = 2166136261;
            for (const byte of bound) hash = Math.imul(hash ^ byte, 16777619);
            id = id.split("|")[0] + "|" + (hash >>> 0).toString(16);
            resource = concatBytes(
                wireFields(resource).flatMap((field) => {
                    if (field.no === 4) return [];
                    if (field.no === 1 && field.wire === 2)
                        return [nativeField(1, id)];
                    return [field.raw];
                }),
            );
            if (onTheGoResourceId(entry) === template) template = id;
        }
        if (!defined.has(id))
            missing.push(nativePath([1, 196886555], resource));
    }
    const attached = new Set<string>();
    for (let i = 0; i < neededFragments.length; i++) {
        const id = neededFragments[i];
        if (available.has(id) || attached.has(id)) continue;
        const fragment = fragments.get(id);
        if (!fragment) return;
        attached.add(id);
        for (const dep of wireFields(fragment, 3).filter((f) => f.wire === 2)) {
            const name = utf8.decode(dep.data);
            if (!available.has(name) && !attached.has(name))
                neededFragments.push(name);
        }
        if (!defined.has(id))
            missing.push(nativePath([1, 426171394], fragment));
    }
    return {
        template,
        framework: missing.length
            ? rewriteBinaryPath(framework!, [2], () =>
                  concatBytes([updates, ...missing]),
              )
            : framework!,
    };
}
