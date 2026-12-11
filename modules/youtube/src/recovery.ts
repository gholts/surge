const HOT_FLAGS_VERSION = 1;
function hotFlagsKey(platform: Platform) {
    return platform + "HotFlags";
}
function keyCandidates(stored: StoredKeys | undefined): StoredKeys[] {
    if (!stored) return [];
    return [
        stored,
        ...(Array.isArray(stored.previous) ? stored.previous.slice(0, 3) : []),
    ].filter(
        (pair) =>
            pair &&
            typeof pair.clientKey === "string" &&
            typeof pair.encryptKey === "string" &&
            pair.clientKey.length > 0 &&
            pair.clientKey.length <= 5500 &&
            pair.encryptKey.length > 0 &&
            pair.encryptKey.length <= 5500,
    );
}

function clearKeys(
    platform: Platform | undefined,
    expected: unknown,
    purge = false,
) {
    if (platform === undefined || expected === undefined) return;
    const config = readConfig();
    if (!Object.hasOwn(config, platform)) return;
    if (JSON.stringify(config[platform]) === JSON.stringify(expected)) {
        const current = expected as StoredKeys;
        const previous = purge
            ? []
            : keyCandidates(current)
                  .slice(0, 3)
                  .map(({ clientKey, encryptKey }) => ({
                      clientKey,
                      encryptKey,
                  }));
        if (previous.length) {
            if (
                current.clientKey === undefined &&
                current.encryptKey === undefined
            )
                return;
            config[platform] = { previous };
        } else delete config[platform];
        return writeConfig(config);
    }
}
