function visitObjects(root: ProtoNode, callback: (object: ProtoNode) => void) {
    const stack: (ProtoValue | undefined)[] = [root];
    while (stack.length) {
        const object = stack.pop();
        if (!object || typeof object !== "object" || ArrayBuffer.isView(object))
            continue;
        callback(object as ProtoNode);
        stack.push(...Object.values(object));
    }
}
function responsePlayers(
    type: MessageType,
    message: ProtoNode,
): Message<"Player">[] {
    if (type === "Player") return [message as Message<"Player">];
    if (type === "Watch")
        return (message as Message<"Watch">).contents
            .map((content) => content.player)
            .filter(Boolean) as Message<"Player">[];
    if (type === "ResolveUrl") {
        const player = (message as Message<"ResolveUrl">).endpoint?.watch
            ?.embedded?.response?.player;
        return player ? [player] : [];
    }
    return [];
}
function removeShortsAds(message: Message<"Shorts">) {
    const keep = message.entries.filter(
        (entry) => !entry.command?.reelWatchEndpoint?.adClientParams?.isAd,
    );
    const changed = keep.length !== message.entries.length;
    if (changed) setField(message, "entries", keep);
    return changed;
}
function filterGuide(message: Message<"Guide">, parameters: Options) {
    const blocked = new Set(["SPunlimited"]);
    if (parameters.blockUpload) blocked.add("FEuploads");
    if (parameters.blockShorts) blocked.add("FEshorts");
    let changed = false;
    visitObjects(message, (object) => {
        const items = object.rendererItems as
            Message<"RendererItem">[] | undefined;
        if (!Array.isArray(items)) return;
        const keep = items.filter(
            (item) =>
                !blocked.has(
                    (item.iconRender?.browseId ?? item.labelRender?.browseId)!,
                ),
        );
        if (keep.length !== items.length) {
            setField(object, "rendererItems", keep);
            changed = true;
        }
    });
    return changed;
}
function isPremiumSettingUpsell(item: Message<"SettingItem">) {
    try {
        return unknownFields(item).some((field) => {
            if (field.no !== 61520386 || field.wire !== 2) return false;
            const id = binaryAt(field.data, [1, 48687626, 2]);
            return !!id && sameBytes(id, PREMIUM_BROWSE_ID);
        });
    } catch {
        return false;
    }
}
async function addPremiumSettings(message: Message<"Setting">) {
    let changed = false;
    for (const key of ["settingItems", "collectionItems"] as const) {
        const items = message[key];
        const keep = items.filter((item) => !isPremiumSettingUpsell(item));
        if (keep.length !== items.length) {
            setField(message, key, keep);
            changed = true;
        }
    }
    const endpoint = (enabled: boolean): Message<"ServiceEndpoint"> => ({
        setClientSettingEndpoint: {
            settingData: {
                clientSettingEnum: { item: 151 },
                boolValue: enabled,
            },
        },
    });
    // General (10005) and Playback (10135) hold PiP in settingItems; collectionItems keeps them empty.
    for (const item of message.settingItems) {
        const category = item.settingCategoryCollectionRenderer;
        if (
            !category ||
            (category.categoryId !== 10135 && category.categoryId !== 10005)
        )
            continue;
        let subSettings = category.subSettings;
        if (
            !subSettings.some(
                (sub) =>
                    sub.settingBooleanRenderer?.enableServiceEndpoint
                        ?.setClientSettingEndpoint?.settingData
                        ?.clientSettingEnum?.item === 151,
            )
        ) {
            subSettings = [
                ...subSettings,
                {
                    settingBooleanRenderer: {
                        itemId: 0,
                        enableServiceEndpoint: endpoint(true),
                        disableServiceEndpoint: endpoint(false),
                    },
                },
            ];
        }
        if (category.categoryId === 10005 && !hasAppIconSetting(subSettings)) {
            const bundle = await loadAppIconBundle();
            subSettings = [
                ...subSettings,
                {
                    settingActionRenderer:
                        bundle?.setting ?? makeAppIconSetting(),
                },
            ];
            if (bundle) addAppIconResources(message, bundle.resources);
        }
        if (subSettings !== category.subSettings) {
            changed = true;
            setField(category, "subSettings", subSettings);
        }
    }
    for (const key of ["settingItems", "collectionItems"] as const) {
        const items = message[key];
        if (key === "collectionItems" && !items.length) continue;
        const background = items.find(
            (item) => item.backgroundPlayBackSettingRenderer,
        )?.backgroundPlayBackSettingRenderer;
        if (background) {
            changed =
                setField(background, "backgroundPlayback", true) || changed;
        } else {
            changed = true;
            setField(message, key, [
                ...items,
                {
                    backgroundPlayBackSettingRenderer: {
                        backgroundPlayback: true,
                        icon: { iconType: 1093 },
                    },
                },
            ]);
        }
    }
    return changed;
}

function transformNavigation(
    message: Message<"ResolveUrl">,
    parameters: Options,
) {
    const player = message.endpoint?.watch?.embedded?.response?.player;
    return player ? transformPlayer(player, parameters) : false;
}
