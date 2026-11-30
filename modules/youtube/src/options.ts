function readOptions(defaults: Options = {}): Options {
    if (typeof $argument !== "string") return defaults;
    const raw = $argument.trim();
    if (!raw) return defaults;
    if (raw.startsWith("{")) {
        if (raw.includes("{{{")) return defaults;
        return { ...defaults, ...(JSON.parse(raw) as Options) };
    }
    const parsed: Record<string, boolean> = {};
    for (const part of raw.split("&")) {
        const eq = part.indexOf("=");
        if (eq <= 0) continue;
        const key = part.slice(0, eq).trim();
        const value = part.slice(eq + 1).trim();
        if (!key || value.includes("{{{")) continue;
        if (value === "true") parsed[key] = true;
        else if (value === "false") parsed[key] = false;
    }
    return { ...defaults, ...(parsed as Options) };
}
