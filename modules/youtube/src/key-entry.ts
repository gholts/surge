const HOT_FLAGS = new Set([45889153, 45897703, 45903975]);
function enableHotFlags(groups: Uint8Array) {
    let changed = false;
    for (const group of wireFields(groups, 346648555)) {
        if (group.wire !== 2) continue;
        for (const entry of wireFields(group.data, 1)) {
            if (entry.wire !== 2) continue;
            const id = wireFields(entry.data, 1)[0],
                value = bytesField(entry.data, 2);
            if (
                id?.wire === 0 &&
                HOT_FLAGS.has(readInteger(id.data)) &&
                value?.length === 2 &&
                value[0] === 8 &&
                value[1] === 0
            ) {
                value[1] = 1;
                changed = true;
            }
        }
    }
    return changed;
}
function keyMain() {
    try {
        const endpoint = $request.url.split("?")[0].split("/youtubei/v1/")[1];
        if (
            (endpoint !== "config" && endpoint !== "log_event") ||
            !$response.body?.length
        )
            return $done();
        const hot = binaryAt($response.body, [1, 16, 7]);
        if (!hot) return $done();
        const changed = enableHotFlags(hot);
        const platform = platformKey($request),
            config = readConfig();
        let dirty = config[hotFlagsKey(platform)] !== HOT_FLAGS_VERSION;
        config[hotFlagsKey(platform)] = HOT_FLAGS_VERSION;
        const group = binaryAt(hot, [138536474, 146311580]);
        const clientKey = group && bytesField(group, 1, true),
            encryptKey = group && bytesField(group, 2, true);
        if (
            clientKey?.length &&
            encryptKey?.length &&
            clientKey.length <= 4096 &&
            encryptKey.length <= 4096
        ) {
            const current = config[platform] as StoredKeys | undefined;
            const value: StoredKeys = {
                clientKey: clientKey.toBase64(),
                encryptKey: encryptKey.toBase64(),
            };
            if (
                current?.clientKey !== value.clientKey ||
                current?.encryptKey !== value.encryptKey
            ) {
                const previous = keyCandidates(current)
                    .filter(
                        (pair) =>
                            pair.clientKey !== value.clientKey ||
                            pair.encryptKey !== value.encryptKey,
                    )
                    .slice(0, 3)
                    .map(({ clientKey, encryptKey }) => ({
                        clientKey,
                        encryptKey,
                    }));
                if (previous.length) value.previous = previous;
                config[platform] = value;
                dirty = true;
            }
        }
        if (dirty && !writeConfig(config))
            console.log("YouTube key write failed");
        $done(changed ? { body: $response.body } : undefined);
    } catch (error) {
        console.log("YouTube keys: " + error);
        $done();
    }
}
