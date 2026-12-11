// Client-side ChangeAppIconCommand (YTICommand ext 2266) via inline Elements sheet.
const APP_ICON_ITEM_ID = 581;
const APP_ICON_BASE =
    "https://www.gstatic.com/youtube/img/premium/app_icon/app_icon_";
const APP_ICON_CHOICES = [
    [1, "default_v2", "Default"],
    [3, "icon2_v2", "Icon 2"],
    [2, "icon1", "Icon 3"],
    [4, "icon3_v3", "Icon 4"],
    [8, "icon7_v2", "Icon 5"],
    [6, "icon5", "Icon 6"],
    [5, "icon4_v2", "Icon 7"],
    [7, "icon6_v2", "Icon 8"],
] as const;
const APP_ICONS_PER_ROW = 4;

function nativeFloat(no: number, value: number) {
    const data = new Uint8Array(4);
    new DataView(data.buffer).setFloat32(0, value, true);
    return concatBytes([varint(no * 8 + 5), data]);
}

function elmPoints(value: number) {
    return concatBytes([nativeFloat(1, value), nativeField(2, 1)]);
}

function elmText(
    text: string,
    size: number,
    weight: number,
    margin: Uint8Array,
) {
    const attributed = concatBytes([
        nativeField(1, text),
        nativeField(3, 3),
        nativeField(
            6,
            concatBytes([
                nativeField(1, 0),
                nativeField(2, text.length),
                nativeFloat(4, size),
                nativeField(5, 0xff8e8e93),
                nativeField(8, weight),
            ]),
        ),
    ]);
    return concatBytes([
        nativePath([1, 158796380, 1], attributed),
        nativePath([2, 168772996, 8], margin),
    ]);
}

function elmAppIconOption(iconId: number, asset: string, label: string) {
    const image = concatBytes([
        nativeField(
            1,
            concatBytes([
                nativeField(1, APP_ICON_BASE + asset + "_256x256.png"),
                nativeField(4, 256),
                nativeField(5, 256),
            ]),
        ),
        nativeField(
            1,
            concatBytes([
                nativeField(1, APP_ICON_BASE + asset + "_128x128.png"),
                nativeField(4, 128),
                nativeField(5, 128),
            ]),
        ),
        nativeField(2, 2),
        nativePath([3, 154604025], nativeFloat(3, 16)),
    ]);
    const imageElement = concatBytes([
        nativePath([1, 158796345, 1], image),
        nativePath(
            [2, 168772996],
            concatBytes([
                nativeField(2, elmPoints(64)),
                nativeField(3, elmPoints(64)),
                nativeField(16, 4),
            ]),
        ),
    ]);
    const onTap = nativeField(
        170382688,
        concatBytes([
            nativePath([1, 225399221, 1], 1),
            nativePath([1, 169495254, 2266, 1], iconId),
        ]),
    );
    return concatBytes([
        nativePath([1, 160982084], new Uint8Array()),
        nativeField(
            2,
            concatBytes([
                nativeField(
                    168772996,
                    concatBytes([
                        nativePath([8, 7], elmPoints(8)),
                        nativePath([9, 8], elmPoints(8)),
                        nativeField(10, 3),
                        nativeField(12, 4),
                    ]),
                ),
                nativePath([168774585, 1], onTap),
            ]),
        ),
        nativeField(3, imageElement),
        nativeField(3, elmText(label, 12, 5, nativeField(1, elmPoints(8)))),
    ]);
}

function hasAppIconSetting(subSettings: Message<"SubSetting">[]) {
    return subSettings.some((sub) => {
        const raw = sub.settingActionRenderer;
        if (!raw) return false;
        try {
            return wireFields(raw, 13).some(
                (field) =>
                    field.wire === 0 &&
                    numberValue(field.data) === APP_ICON_ITEM_ID,
            );
        } catch {
            return false;
        }
    });
}

function elmAppIconRow(start: number) {
    return concatBytes([
        nativePath([1, 160982084], new Uint8Array()),
        nativePath(
            [2, 168772996],
            concatBytes([
                ...(start ? [nativePath([8, 1], elmPoints(16))] : []),
                nativeField(10, 1),
                nativeField(11, 5),
                nativeField(12, 4),
            ]),
        ),
        ...APP_ICON_CHOICES.slice(start, start + APP_ICONS_PER_ROW).map(
            ([id, asset, label]) =>
                nativeField(3, elmAppIconOption(id, asset, label)),
        ),
    ]);
}

function makeAppIconSetting() {
    const iconRows: Uint8Array[] = [];
    for (let i = 0; i < APP_ICON_CHOICES.length; i += APP_ICONS_PER_ROW)
        iconRows.push(nativeField(3, elmAppIconRow(i)));
    const rootElement = concatBytes([
        nativePath([1, 160982084], new Uint8Array()),
        nativePath(
            [2, 168772996],
            concatBytes([
                nativeField(
                    9,
                    concatBytes([
                        nativeField(1, elmPoints(20)),
                        nativeField(3, elmPoints(32)),
                        nativeField(7, elmPoints(16)),
                    ]),
                ),
                nativeField(10, 3),
                nativeField(12, 4),
            ]),
        ),
        nativeField(
            3,
            elmText("App icon", 18, 6, nativeField(3, elmPoints(16))),
        ),
        ...iconRows,
    ]);
    const showSheet = concatBytes([
        nativePath([1, 1, 441573002, 4, 153515154, 172660663], rootElement),
        nativeField(4, 1),
    ]);
    return concatBytes([
        nativePath([1, 1, 1], "App icon"),
        nativePath([3, 1, 1], "Customize your app icon"),
        nativePath([4, 443434441], showSheet),
        nativePath([8, 1], 221),
        nativeField(13, APP_ICON_ITEM_ID),
    ]);
}

function appIconBundle() {
    try {
        const bytes = decodeBase64(APP_ICON_BUNDLE_BASE64);
        const setting = bytesField(bytes, 1),
            resources = bytesField(bytes, 2),
            expiry = wireFields(bytes, 3)[0];
        if (
            setting &&
            resources &&
            expiry &&
            Date.now() / 1000 < numberValue(expiry.data)
        )
            return { setting, resources };
    } catch (error) {
        console.log("YouTube app icon: " + error);
    }
}

function addAppIconResources(
    message: Message<"Setting">,
    resources: Uint8Array,
) {
    const framework = message.frameworkUpdates;
    const updates = framework && binaryAt(framework, [2]);
    setField(
        message,
        "frameworkUpdates",
        framework && updates
            ? rewriteBinaryPath(framework, [2], () =>
                  concatBytes([updates, resources]),
              )
            : concatBytes([
                  ...(framework ? [framework] : []),
                  nativeField(
                      2,
                      concatBytes([
                          resources,
                          nativePath([3, 1], Math.floor(Date.now() / 1000)),
                      ]),
                  ),
              ]),
    );
}
