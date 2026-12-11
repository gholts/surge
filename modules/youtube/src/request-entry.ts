function requestMain() {
    try {
        const path = $request.url.split("?")[0];
        let result: SurgeResult | undefined;
        if (path.endsWith("/player/ad_break")) result = emptyPlayback();
        else if (path.endsWith("/log_event"))
            result = prepareLogEvent($request);
        else if (path.endsWith("/initplayback")) {
            // Redirect discovery uses bodyless GETs.
            if ($request.method !== "GET" && $request.method !== "HEAD") {
                const body = binaryRequestBody($request);
                const encrypted = body?.length
                    ? bytesField(body, 3)
                    : undefined;
                const encryptKey = encrypted && bytesField(encrypted, 5);
                if (body?.length && encryptKey?.length) {
                    checkPlaybackKey(encryptKey, platformKey($request));
                    if (readOptions().autoHd !== false) {
                        const output = preferInitialQuality(body);
                        if (output !== body) result = { body: output };
                    }
                }
            }
        } else if (path.endsWith("/videoplayback")) {
            const options = readOptions();
            const body =
                options.autoHd === false
                    ? undefined
                    : binaryRequestBody($request);
            if (body?.length) {
                const output = forceHighestQuality(body, $request.url);
                if (output !== body) result = { body: output };
            }
        }
        $done(result);
    } catch (error) {
        console.log("YouTube request: " + error);
        $done();
    }
}
function binaryRequestBody(request: SurgeRequest) {
    const body = request.body as unknown;
    // JSC byte views may use another Uint8Array constructor.
    if (ArrayBuffer.isView(body))
        return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
    if (
        body instanceof ArrayBuffer ||
        Object.prototype.toString.call(body) === "[object ArrayBuffer]"
    )
        return new Uint8Array(body as ArrayBuffer);
    if (typeof body === "string" && body.length)
        throw new Error("YouTube requires binary-body-mode for request bodies");
    if (
        body != null &&
        typeof (body as { length?: unknown }).length === "number" &&
        (body as { length: number }).length > 0
    )
        throw new Error(
            "YouTube unsupported request body type: " +
                Object.prototype.toString.call(body),
        );
    const length = Object.entries(request.headers ?? {}).find(
        ([name]) => name.toLowerCase() === "content-length",
    )?.[1];
    if (Number(length) > 0)
        throw new Error(
            "YouTube request body unavailable; requires-body must be enabled (body=" +
                typeof body +
                ")",
        );
}
function emptyPlayback() {
    return {
        response: {
            status: 200,
            headers: { "Content-Type": "application/x-protobuf" },
            body: new Uint8Array(),
        },
    };
}
function prepareLogEvent(request: SurgeRequest): SurgeResult | undefined {
    const names = Object.keys(request.headers ?? {}).filter(
        (name) => name.toLowerCase() === "x-youtube-hot-hash-data",
    );
    if (!names.length) return;
    const platform = platformKey(request),
        config = readConfig();
    if (
        (config[platform] as StoredKeys | undefined)?.clientKey &&
        config[hotFlagsKey(platform)] === HOT_FLAGS_VERSION
    )
        return;
    const headers = { ...request.headers };
    for (const name of names) delete headers[name];
    return { headers };
}
function checkPlaybackKey(encryptKey: Uint8Array, platform: Platform) {
    const expected = readConfig()[platform] as StoredKeys | undefined;
    for (const pair of keyCandidates(expected)) {
        try {
            if (sameBytes(encryptKey, decodeBase64(pair.encryptKey as string)))
                return true;
        } catch {
            // Keep other in-flight keys when one entry is malformed.
        }
    }
    clearKeys(platform, expected);
    return false;
}
