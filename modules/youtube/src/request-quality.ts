function setQuality(
    bytes: Uint8Array,
    fields: WireField[],
    quality: SelectedQuality | undefined,
) {
    // Manual selection + sticky resolution prevent ABR downgrades.
    // Without a matching catalogue, keep the higher-quality preference.
    const values = new Map(
            quality
                ? [
                      [13, 0],
                      [14, 2],
                      [16, quality.height],
                      [21, quality.height],
                      [26, 3],
                      [30, 0],
                  ]
                : [
                      [16, 4320],
                      [26, 1],
                      [30, 0],
                  ],
        ),
        seen = new Set<number>(),
        chunks: Uint8Array[] = [];
    let changed = false;
    for (const field of fields) {
        const value = field.wire === 0 ? values.get(field.no) : undefined;
        if (value !== undefined) {
            if (readInteger(field.data) === value) chunks.push(field.raw);
            else {
                chunks.push(varint(field.no * 8), varint(value));
                changed = true;
            }
            seen.add(field.no);
        } else chunks.push(field.raw);
    }
    for (const [no, value] of values)
        if (!seen.has(no)) {
            chunks.push(varint(no * 8), varint(value));
            changed = true;
        }
    return changed ? concatBytes(chunks) : bytes;
}
function shouldPreserveQuality(fields: WireField[]) {
    for (const field of fields) {
        if (field.wire !== 0) continue;
        // Field 40: enabledTrackTypesBitfield (bit 1 = video; 1 = audio-only).
        if (field.no === 40 && (readInteger(field.data) & 2) === 0) return true;
        // Field 34: visibility (5 = muted inline feed preview).
        if (field.no === 34 && readInteger(field.data) === 5) return true;
    }
    return false;
}
function preferInitialQuality(bytes: Uint8Array) {
    // Edit ClientAbrState (field 2); preserve encrypted data and signed config.
    const fields = wireFields(bytes);
    const states = fields.filter((field) => field.no === 2);
    const state = states[0];
    if (states.length !== 1 || state.wire !== 2) return bytes;
    const abr = wireFields(state.data);
    if (shouldPreserveQuality(abr)) return bytes;
    const output = setQuality(state.data, abr, undefined);
    return output === state.data
        ? bytes
        : concatBytes(
              fields.map((field) =>
                  field === state
                      ? concatBytes([varint(18), varint(output.length), output])
                      : field.raw,
              ),
          );
}

function selectQuality(
    fields: WireField[],
    url: string,
): SelectedQuality | undefined {
    try {
        const match = /[?&]id=([^&]+)/.exec(url);
        if (!match) return;
        const config = fields.find(
            (field) => field.no === 5 && field.wire === 2,
        );
        if (!config) return;
        const quality = readConfig(QUALITY_KEY, QUALITY_LIMIT)[
            decodeURIComponent(match[1])
        ];
        if (!validQuality(quality)) return;
        const signed = bytesField(config.data, 1, true);
        if (!signed?.length) return;
        // Copy complete allowed IDs; preserve signed config.
        const formats: Uint8Array[] = [],
            premium: Uint8Array[] = [];
        for (const field of wireFields(signed, 6)) {
            if (field.wire !== 2) continue;
            const itag = wireFields(field.data, 1).find((f) => f.wire === 0);
            if (!itag) continue;
            const id = readInteger(itag.data);
            if (!quality.itags.includes(id)) continue;
            formats.push(field.data);
            if (quality.premiumItags?.includes(id)) premium.push(field.data);
        }
        return formats.length
            ? {
                  height: quality.height,
                  formats: premium.length ? premium : formats,
              }
            : undefined;
    } catch {
        return undefined;
    }
}
function forceHighestQuality(bytes: Uint8Array, url: string) {
    const fields = wireFields(bytes);
    // Respect explicit manual quality picks on the active video.
    if (fields.some((field) => field.no === 17 && field.wire === 2))
        return bytes;
    const states = fields.filter((field) => field.no === 1);
    const state = states[0];
    if (states.length > 1 || (state && state.wire !== 2)) return bytes;
    const stateBytes = state?.data ?? new Uint8Array();
    const abr = wireFields(stateBytes);
    if (shouldPreserveQuality(abr)) return bytes;
    const quality = selectQuality(fields, url);
    const output = setQuality(stateBytes, abr, quality);
    if (!quality && output === stateBytes) return bytes;
    const chunks: Uint8Array[] = [];
    for (const field of fields) {
        if (field === state && output !== stateBytes)
            chunks.push(varint(10), varint(output.length), output);
        else chunks.push(field.raw);
    }
    if (!state) chunks.push(varint(10), varint(output.length), output);
    if (quality)
        for (const format of quality.formats)
            chunks.push(varint(17 * 8 + 2), varint(format.length), format);
    return concatBytes(chunks);
}
