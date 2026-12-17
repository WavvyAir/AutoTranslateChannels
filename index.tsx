/*
 * Vencord, a Discord client mod
 * Copyright (c) 2025 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { ChatBarButtonFactory } from "@api/ChatButtons";
import { findGroupChildrenByChildId, NavContextMenuPatchCallback } from "@api/ContextMenu";
import * as DataStore from "@api/DataStore";
import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { Text } from "@components/Text";
import { settings as translateSettings } from "@plugins/translate/settings";
import { TranslateIcon } from "@plugins/translate/TranslateIcon";
import { translate, TranslationValue } from "@plugins/translate/utils";
import definePlugin, { OptionType } from "@utils/types";
import { Message } from "@vencord/discord-types";
import {
    ChannelStore,
    DraftStore,
    DraftType,
    GuildStore,
    Menu,
    MessageStore,
    Parser,
    React,
    Select,
    SelectedChannelStore,
    showToast,
    Tooltip,
    UserStore,
    useStateFromStores,
} from "@webpack/common";

const CHANNEL_STORE_KEYS = {
    incoming: "AutoTranslateChannels_channelIds",
    outgoing: "AutoTranslateChannels_outgoingChannelIds",
};

type ChannelDirection = keyof typeof CHANNEL_STORE_KEYS;

const TARGET_LANGUAGE_SETTINGS = {
    incoming: "targetLanguage",
    outgoing: "outgoingTargetLanguage",
} as const;

const languageOptions = [
    { label: "Russian", value: "ru" },
    { label: "English", value: "en" },
    { label: "Deutsch", value: "de" },
    { label: "Français", value: "fr" },
    { label: "Español", value: "es" },
    { label: "Italiano", value: "it" },
    { label: "Português", value: "pt" },
    { label: "Polski", value: "pl" },
    { label: "Українська", value: "uk" },
    { label: "Türkçe", value: "tr" },
    { label: "Nederlands", value: "nl" },
    { label: "Čeština", value: "cs" },
    { label: "Svenska", value: "sv" },
    { label: "中文", value: "zh-CN" },
    { label: "日本語", value: "ja" },
    { label: "한국어", value: "ko" },
];

const settings = definePluginSettings({
    targetLanguage: {
        type: OptionType.SELECT,
        displayName: "Incoming Target Language",
        description: "Language used to display translations of incoming messages",
        options: languageOptions.map(option => ({ ...option, default: option.value === "ru" })),
    },
    incomingChannels: {
        type: OptionType.COMPONENT,
        component: () => <ChannelManager direction="incoming" />,
    },
    outgoingTargetLanguage: {
        type: OptionType.SELECT,
        displayName: "Outgoing Target Language",
        description: "Language to translate your messages into before sending in selected channels",
        options: languageOptions.map(option => ({ ...option, default: option.value === "es" })),
    },
    outgoingChannels: {
        type: OptionType.COMPONENT,
        component: () => <ChannelManager direction="outgoing" />,
    },
    replaceOriginal: {
        type: OptionType.BOOLEAN,
        description: "Show the translation instead of the original message",
        default: false,
    },
    translatedBadgeColor: {
        type: OptionType.COMPONENT,
        default: "",
        component: TranslatedBadgeColorSetting,
    },
    translateOnlyForeignText: {
        type: OptionType.BOOLEAN,
        description: "Skip messages that appear to be in the target language",
        default: true,
    },
    minLength: {
        type: OptionType.NUMBER,
        description: "Do not translate messages shorter than this many characters",
        default: 5,
        min: 1,
        max: 100,
    },
    ignoreNonText: {
        type: OptionType.BOOLEAN,
        description: "Skip messages containing only numbers, punctuation, symbols or emoji",
        default: true,
    },
    maxConcurrent: {
        type: OptionType.SELECT,
        description: "Maximum number of translations running at once",
        options: [
            { label: "1 (most conservative)", value: 1 },
            { label: "2", value: 2 },
            { label: "3 (recommended)", value: 3, default: true },
            { label: "4", value: 4 },
            { label: "5 (fastest)", value: 5 },
        ],
    },
    persistentCache: {
        type: OptionType.BOOLEAN,
        description: "Keep translations between Discord restarts",
        default: true,
    },
    cacheLimit: {
        type: OptionType.NUMBER,
        description: "Maximum number of cached translations",
        default: 5000,
        min: 100,
        max: 20000,
    },
    onlyNewMessages: {
        type: OptionType.BOOLEAN,
        description: "Translate only messages sent after the plugin started",
        default: true,
    },
    translateOwnMessages: {
        type: OptionType.BOOLEAN,
        description: "Translate your own messages",
        default: false,
    },
    translateBots: {
        type: OptionType.BOOLEAN,
        description: "Translate messages from bots and webhooks",
        default: true,
    },
    showLabel: {
        type: OptionType.BOOLEAN,
        description: "Show the 'Translation' label when the original is visible",
        default: true,
    },
});

type ChannelTargets = Map<string, string>;

const channelTargets: Partial<Record<ChannelDirection, ChannelTargets>> = {};
const listeners = new Set<() => void>();
let channelTargetsLoad: Promise<void> | undefined;

function emitChange() {
    listeners.forEach(listener => listener());
}

function addListener(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}

function isEnabled(channelId: string, direction: ChannelDirection = "incoming") {
    return channelTargets[direction]?.has(channelId) ?? false;
}

function getTargetLanguage(channelId: string, direction: ChannelDirection) {
    return channelTargets[direction]?.get(channelId) || settings.store[TARGET_LANGUAGE_SETTINGS[direction]];
}

function getOutgoingTargetLanguage(channelId: string) {
    if (translateSettings.store.autoTranslate || !isEnabled(channelId, "outgoing")) return null;
    return getTargetLanguage(channelId, "outgoing");
}

function readChannelTargets(stored: ChannelTargets | string[] | undefined): ChannelTargets {
    if (stored instanceof Map) return stored;
    return new Map(Array.isArray(stored) ? stored.map(id => [id, ""]) : []);
}

function loadChannelTargets() {
    return channelTargetsLoad ??= DataStore.getMany<ChannelTargets | string[]>(
        [CHANNEL_STORE_KEYS.incoming, CHANNEL_STORE_KEYS.outgoing],
    ).then(([incoming, outgoing]) => {
        channelTargets.incoming = readChannelTargets(incoming);
        channelTargets.outgoing = readChannelTargets(outgoing);
        emitChange();
    }, () => {
        channelTargetsLoad = undefined;
        showToast({ text: "Could not load auto-translate channels.", variant: "critical" });
    });
}

function saveChannelTargets(direction: ChannelDirection, targets: ChannelTargets) {
    channelTargets[direction] = targets;
    void DataStore.set(CHANNEL_STORE_KEYS[direction], targets).catch(() => {
        showToast({ text: "Could not save auto-translate channels.", variant: "critical" });
    });
    emitChange();
}

function toggleChannel(channelId: string, direction: ChannelDirection) {
    const targets = channelTargets[direction];
    if (!targets) return;

    const next = new Map(targets);
    if (next.has(channelId)) next.delete(channelId);
    else next.set(channelId, "");
    saveChannelTargets(direction, next);
}

function setChannelTargetLanguage(channelId: string, direction: ChannelDirection, language: string) {
    const targets = channelTargets[direction];
    if (!targets?.has(channelId) || targets.get(channelId) === language) return;

    saveChannelTargets(direction, new Map(targets).set(channelId, language));
}

type CachedTranslation = {
    text: string;
    sourceLanguage: string;
    original: string;
    targetLanguage: string;
};

const CACHE_KEY = "AutoTranslateChannels_translationCache";
const cache = new Map<string, CachedTranslation>();
const pending = new Map<string, Promise<TranslationValue>>();
const queue: Array<{
    key: string;
    targetLanguage: string;
    content: string;
    resolve: (value: TranslationValue) => void;
    reject: (error: unknown) => void;
}> = [];
let activeTranslations = 0;
let pluginStartedAt = Date.now();

function cacheKey(message: Message, content: string, targetLanguage: string) {
    return `${message.id}:${content}:${targetLanguage}`;
}

async function loadTranslationCache() {
    if (!settings.store.persistentCache) return;

    const stored = await DataStore.get<Record<string, CachedTranslation>>(CACHE_KEY);
    if (!stored || typeof stored !== "object") return;

    const entries = Object.entries(stored).slice(-settings.store.cacheLimit);
    cache.clear();
    for (const [key, value] of entries) {
        if (value?.text && value.original) cache.set(key, value);
    }
}

function persistTranslationCache() {
    if (!settings.store.persistentCache) return;

    const entries = Array.from(cache.entries()).slice(-settings.store.cacheLimit);
    void DataStore.set(CACHE_KEY, Object.fromEntries(entries));
}

function putCache(key: string, value: TranslationValue, original: string, targetLanguage: string) {
    cache.delete(key);
    cache.set(key, {
        text: value.text,
        sourceLanguage: value.sourceLanguage,
        original,
        targetLanguage,
    });

    while (cache.size > settings.store.cacheLimit) {
        cache.delete(cache.keys().next().value!);
    }

    persistTranslationCache();
}

function getCached(key: string): TranslationValue | null {
    const value = cache.get(key);
    if (!value) return null;

    // Refresh LRU order.
    cache.delete(key);
    cache.set(key, value);

    return {
        text: value.text,
        sourceLanguage: value.sourceLanguage,
    };
}

type TargetLanguage = {
    code: string;
    label: string;
    script: "cyrillic" | "latin" | "greek" | "arabic" | "hebrew" | "cjk" | "japanese" | "korean";
    markers: string[];
    distinctive: RegExp;
};

const TARGET_LANGUAGE_INFO: Record<string, TargetLanguage> = {
    ru: {
        code: "ru",
        label: "Russian",
        script: "cyrillic",
        markers: [" и ", " в ", " не ", " на ", " что ", " это ", " как ", " для ", " но ", " или ", " уже ", " ещё ", " можно ", " нужно ", " будет ", " я ", " ты ", " мы ", " вы "],
        distinctive: /[ыэъё]/i,
    },
    uk: {
        code: "uk",
        label: "Українська",
        script: "cyrillic",
        markers: [" і ", " в ", " не ", " на ", " що ", " це ", " як ", " для ", " але ", " або ", " вже ", " можна ", " треба ", " буде ", " я ", " ти ", " ми ", " ви "],
        distinctive: /[іїєґ]/i,
    },
    pl: {
        code: "pl",
        label: "Polski",
        script: "latin",
        markers: [" i ", " nie ", " na ", " że ", " to ", " jak ", " dla ", " ale ", " lub ", " już ", " jest ", " można ", " trzeba ", " będzie ", " się "],
        distinctive: /[ąćęłńóśźż]/i,
    },
    cs: {
        code: "cs",
        label: "Čeština",
        script: "latin",
        markers: [" a ", " ne ", " na ", " že ", " to ", " jak ", " pro ", " ale ", " nebo ", " už ", " je ", " může ", " bude ", " se "],
        distinctive: /[čďěňřšťůž]/i,
    },
    de: {
        code: "de",
        label: "Deutsch",
        script: "latin",
        markers: [" und ", " nicht ", " der ", " die ", " das ", " ist ", " für ", " mit ", " auf ", " aber ", " oder ", " schon ", " kann ", " wird ", " ich ", " du ", " wir "],
        distinctive: /[äöüß]/i,
    },
    fr: {
        code: "fr",
        label: "Français",
        script: "latin",
        markers: [" et ", " pas ", " les ", " des ", " une ", " est ", " pour ", " avec ", " dans ", " mais ", " ou ", " déjà ", " peut ", " sera ", " je ", " tu ", " nous "],
        distinctive: /[àâçéèêëîïôùûüÿœ]/i,
    },
    es: {
        code: "es",
        label: "Español",
        script: "latin",
        markers: [" y ", " no ", " los ", " las ", " una ", " es ", " para ", " con ", " que ", " pero ", " o ", " ya ", " puede ", " será ", " yo ", " tú ", " nosotros "],
        distinctive: /[áéíóúüñ¿¡]/i,
    },
    it: {
        code: "it",
        label: "Italiano",
        script: "latin",
        markers: [" e ", " non ", " il ", " la ", " gli ", " una ", " è ", " per ", " con ", " che ", " ma ", " o ", " già ", " può ", " io ", " tu ", " noi "],
        distinctive: /[àèéìíîòóùú]/i,
    },
    pt: {
        code: "pt",
        label: "Português",
        script: "latin",
        markers: [" e ", " não ", " os ", " as ", " uma ", " é ", " para ", " com ", " que ", " mas ", " ou ", " já ", " pode ", " será ", " eu ", " você "],
        distinctive: /[ãõáàâçéêíóôú]/i,
    },
    nl: {
        code: "nl",
        label: "Nederlands",
        script: "latin",
        markers: [" en ", " niet ", " het ", " een ", " is ", " voor ", " met ", " van ", " maar ", " of ", " al ", " kan ", " zal ", " ik ", " jij ", " wij "],
        distinctive: /[ëï]/i,
    },
    sv: {
        code: "sv",
        label: "Svenska",
        script: "latin",
        markers: [" och ", " inte ", " det ", " en ", " ett ", " är ", " för ", " med ", " som ", " men ", " eller ", " redan ", " kan ", " jag ", " du ", " vi "],
        distinctive: /[åäö]/i,
    },
    tr: {
        code: "tr",
        label: "Türkçe",
        script: "latin",
        markers: [" ve ", " değil ", " bir ", " bu ", " için ", " ile ", " ama ", " veya ", " zaten ", " olabilir ", " ben ", " sen ", " biz "],
        distinctive: /[çğıİöşü]/i,
    },
    en: {
        code: "en",
        label: "English",
        script: "latin",
        markers: [" the ", " and ", " not ", " this ", " that ", " is ", " are ", " for ", " with ", " but ", " or ", " already ", " can ", " will ", " i ", " you ", " we "],
        distinctive: /(?:\b(?:the|and|this|that|with|would|could|should|there|they)\b)/i,
    },
    "zh-CN": {
        code: "zh-CN",
        label: "中文",
        script: "cjk",
        markers: ["的", "了", "是", "我", "你", "他", "她", "在", "不", "有", "这", "那", "和", "吗", "可以", "会", "就"],
        distinctive: /[\u3400-\u4dbf\u4e00-\u9fff]/,
    },
    ja: {
        code: "ja",
        label: "日本語",
        script: "japanese",
        markers: ["です", "ます", "でした", "ます", "これ", "それ", "ここ", "ない", "ある", "する", "して", "から", "まで", "でも", "私", "あなた"],
        distinctive: /[\u3040-\u309f\u30a0-\u30ff]/,
    },
    ko: {
        code: "ko",
        label: "한국어",
        script: "korean",
        markers: ["은", "는", "이", "가", "을", "를", "에", "의", "입니다", "있다", "하다", "그리고", "하지만", "안", "저", "나", "너"],
        distinctive: /[\uac00-\ud7af]/,
    },
};

function countLetters(text: string): number {
    return (text.match(/\p{L}/gu) ?? []).length;
}

function normalizeForLanguageDetection(text: string): string {
    return ` ${text.toLowerCase().replace(/\s+/g, " ").trim()} `;
}

function looksLikeTargetLanguage(text: string, targetLanguage: string): boolean {
    const info = TARGET_LANGUAGE_INFO[targetLanguage];
    if (!info) return false;

    const letters = countLetters(text);
    if (!letters) return false;

    if (info.script === "cjk") {
        const cjk = (text.match(/[\u3400-\u4dbf\u4e00-\u9fff]/g) ?? []).length;
        return cjk / letters >= 0.35;
    }

    if (info.script === "japanese") {
        const kana = (text.match(/[\u3040-\u309f\u30a0-\u30ff]/g) ?? []).length;
        return kana >= 1 && kana / letters >= 0.15;
    }

    if (info.script === "korean") {
        const hangul = (text.match(/[\uac00-\ud7af]/g) ?? []).length;
        return hangul / letters >= 0.35;
    }

    if (info.script === "cyrillic") {
        const cyrillic = (text.match(/[\u0400-\u04ff]/g) ?? []).length;
        if (cyrillic / letters < 0.55) return false;
    } else if (info.script === "latin") {
        const latin = (text.match(/[A-Za-zÀ-ÖØ-öø-ÿĀ-ž]/g) ?? []).length;
        if (latin / letters < 0.55) return false;
    }

    const lower = normalizeForLanguageDetection(text);
    const markerScore = info.markers.reduce(
        (score, marker) => score + (lower.includes(marker) ? 1 : 0),
        0,
    );

    // For longer text, one strong marker or two ordinary markers are enough.
    // Distinctive letters/words can identify a language even when punctuation
    // or short sentence structure hides the markers.
    return markerScore >= 2 || (markerScore >= 1 && info.distinctive.test(text));
}

function isUsefulText(text: string): boolean {
    const normalized = text.trim();
    if (normalized.length < settings.store.minLength) return false;

    if (!settings.store.ignoreNonText) return true;

    // At least one letter is required. This rejects "123", "!!!", "😂😂😂",
    // "+10%", etc. without rejecting normal messages containing punctuation.
    return /[\p{L}]/u.test(normalized);
}

function shouldTranslateMessage(message: Message, content: string, targetLanguage: string): boolean {
    if (!isUsefulText(content)) return false;

    if (
        settings.store.onlyNewMessages &&
        new Date(message.timestamp).getTime() < pluginStartedAt
    ) return false;

    if (
        settings.store.translateOnlyForeignText &&
        looksLikeTargetLanguage(content, targetLanguage)
    ) return false;

    const currentUser = UserStore.getCurrentUser();
    if (!settings.store.translateOwnMessages && currentUser?.id === message.author.id) return false;
    if (!settings.store.translateBots && message.author.bot) return false;

    return true;
}

function runQueue() {
    while (activeTranslations < settings.store.maxConcurrent && queue.length) {
        const job = queue.shift()!;
        activeTranslations++;

        doTranslation(job.content, job.key, job.targetLanguage)
            .then(job.resolve, job.reject)
            .finally(() => {
                activeTranslations--;
                runQueue();
            });
    }
}

function requestTranslation(kind: "received" | "sent", content: string, targetLanguage: string): Promise<TranslationValue> {
    const { service } = translateSettings.store;
    const isDeepL = !IS_WEB && (service === "deepl" || service === "deepl-pro");
    const output = isDeepL
        ? ({ en: "en-us", pt: "pt-pt", "zh-CN": "zh-hans" }[targetLanguage] ?? targetLanguage)
        : !IS_WEB && service === "kagi" && targetLanguage === "zh-CN" ? "zh_cn" : targetLanguage;
    const outputKey = `${kind}Output` as const;
    const previousOutput = translateSettings.store[outputKey];

    // Translate captures the language synchronously before returning its promise.
    try {
        translateSettings.store[outputKey] = output;
        return translate(kind, content);
    } finally {
        if (translateSettings.store.service === service) {
            translateSettings.store[outputKey] = previousOutput;
        }
    }
}

async function doTranslation(content: string, key: string, targetLanguage: string) {
    const result = await requestTranslation("received", content, targetLanguage);
    putCache(key, result, content, targetLanguage);
    return result;
}

function getTranslation(key: string, content: string, targetLanguage: string) {
    const cached = getCached(key);
    if (cached) return Promise.resolve(cached);

    const existing = pending.get(key);
    if (existing) return existing;

    const promise = new Promise<TranslationValue>((resolve, reject) => {
        queue.push({
            key,
            targetLanguage,
            content,
            resolve,
            reject,
        });
        runQueue();
    }).finally(() => {
        pending.delete(key);
    });

    pending.set(key, promise);
    return promise;
}

function getContent(message: Message): string {
    return message.content?.trim() ?? "";
}

function invalidateMessageTranslations(messageId: string) {
    for (const key of cache.keys()) {
        if (
            key.startsWith(`${messageId}:`) ||
            key.startsWith(`embed:${messageId}:`)
        ) {
            cache.delete(key);
        }
    }
    persistTranslationCache();
}

function handleMessageUpdate({ message }: { message?: Message }) {
    if (!message?.id) return;

    // Always bump the revision. An edit can also move a message out of the
    // translation scope (for example, it becomes Russian or too short), so
    // an older in-flight translation must never be allowed to paint again.
    bumpMessageRevision(message.id);

    if (!isEnabled(message.channel_id)) return;

    // The cache key contains the message content, but removing old versions
    // keeps the persistent cache from retaining stale edits indefinitely.
    invalidateMessageTranslations(message.id);
    originalVisibility.delete(message.id);
}

function handleMessageDelete({ id, channelId }: { id?: string; channelId?: string }) {
    if (!id) return;

    bumpMessageRevision(id);
    invalidateMessageTranslations(id);
    originalVisibility.delete(id);
    messageRevisions.delete(id);

    if (channelId) {
        for (const key of pending.keys()) {
            if (key.startsWith(`${id}:`)) {
                pending.delete(key);
            }
        }
    }
}

function handleMessageDeleteBulk({ ids, channelId }: { ids?: string[]; channelId?: string }) {
    ids?.forEach(id => handleMessageDelete({ id, channelId }));
}


const originalVisibility = new Map<string, boolean>();
const replaceOriginalListeners = new Set<() => void>();
const replacementBodies = new Map<string, number>();

const translationFilters = [
    "translateOwnMessages",
    "translateBots",
    "minLength",
    "translateOnlyForeignText",
    "ignoreNonText",
    "onlyNewMessages",
] as const;

function emitReplaceOriginalChange() {
    replaceOriginalListeners.forEach(listener => listener());
}

function addReplaceOriginalListener(listener: () => void) {
    replaceOriginalListeners.add(listener);
    return () => { replaceOriginalListeners.delete(listener); };
}

function registerReplacementBody(messageId: string) {
    replacementBodies.set(messageId, (replacementBodies.get(messageId) ?? 0) + 1);
    emitReplaceOriginalChange();

    return () => {
        const remaining = (replacementBodies.get(messageId) ?? 1) - 1;
        if (remaining) replacementBodies.set(messageId, remaining);
        else replacementBodies.delete(messageId);
        emitReplaceOriginalChange();
    };
}

function toggleOriginal(message: Message) {
    const messageId = message.id;
    originalVisibility.set(messageId, !(originalVisibility.get(messageId) ?? false));
    emitReplaceOriginalChange();
}

function getReplacementText(message: Message, targetLanguage: string) {
    const content = getContent(message);
    const text = cache.get(cacheKey(message, content, targetLanguage))?.text;
    if (!text?.trim() || text.trim() === content || !shouldTranslateMessage(message, content, targetLanguage)) return null;
    return text;
}

function TranslatedBadgeColorSetting() {
    const { translatedBadgeColor } = settings.use(["translatedBadgeColor"]);

    return (
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <Text tag="span" weight="semibold">Translated Badge Color</Text>
                <input
                    type="color"
                    value={translatedBadgeColor || "#5865f2"}
                    onChange={event => { settings.store.translatedBadgeColor = event.currentTarget.value; }}
                />
            </label>
            <Button
                size="small"
                variant="secondary"
                disabled={!translatedBadgeColor}
                onClick={() => { settings.store.translatedBadgeColor = ""; }}
            >
                Use Default
            </Button>
        </div>
    );
}

function getTranslationBadgeStyle(color: string): React.CSSProperties {
    return {
        display: "inline-block",
        padding: "1px 5px",
        borderRadius: 4,
        fontFamily: "var(--font-primary)",
        fontSize: "0.75rem",
        fontWeight: 600,
        lineHeight: "normal",
        color: color
            ? `color-mix(in srgb, ${color} 25%, var(--text-default))`
            : "var(--text-brand, var(--text-default))",
        backgroundColor: `color-mix(in srgb, ${color || "var(--brand-500)"} 14%, transparent)`,
    };
}

const OutgoingTranslationBadge: ChatBarButtonFactory = ({ channel, isAnyChat, disabled, isEmpty }) => {
    const { translatedBadgeColor } = settings.use(["translatedBadgeColor", "outgoingTargetLanguage"]);
    translateSettings.use(["autoTranslate"]);
    const targetLanguage = React.useSyncExternalStore(addListener, () => getOutgoingTargetLanguage(channel.id));
    const draft = useStateFromStores(
        [DraftStore], () => DraftStore.getDraft(channel.id, DraftType.ChannelMessage), [channel.id],
    );

    if (!isAnyChat || disabled || isEmpty || !draft?.trim() || !targetLanguage) return null;

    const targetLabel = languageOptions.find(option => option.value === targetLanguage)?.label ?? targetLanguage;

    return (
        <span
            style={{ ...getTranslationBadgeStyle(translatedBadgeColor), alignSelf: "center", whiteSpace: "nowrap" }}
            role="status"
        >
            Will be translated into {targetLabel}
        </span>
    );
};

function ReplaceOriginalContent({
    message,
    original,
}: {
    message: Message;
    original: React.ReactNode;
}) {
    const { replaceOriginal, translatedBadgeColor } = settings.use([
        "replaceOriginal",
        "targetLanguage",
        "translatedBadgeColor",
        ...translationFilters,
    ]);
    const enabled = React.useSyncExternalStore(addListener, () => isEnabled(message.channel_id));
    const targetLanguage = React.useSyncExternalStore(addListener, () => getTargetLanguage(message.channel_id, "incoming"));
    const text = React.useSyncExternalStore(addReplaceOriginalListener, () =>
        replaceOriginal && enabled ? getReplacementText(message, targetLanguage) : null
    );
    const showOriginal = React.useSyncExternalStore(addReplaceOriginalListener, () =>
        originalVisibility.get(message.id) ?? false
    );
    React.useEffect(() => registerReplacementBody(message.id), [message.id]);

    if (!text) return <>{original}</>;

    return (
        <>
            {Parser.parse(text)}
            <Tooltip
                text={<span style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{message.content}</span>}
                shouldShow={!showOriginal}
            >
                {tooltipProps => (
                    <button
                        {...tooltipProps}
                        type="button"
                        aria-label={showOriginal ? "Translated. Hide original" : "Translated. Show original"}
                        aria-expanded={showOriginal}
                        onClick={event => {
                            event.stopPropagation();
                            tooltipProps.onClick();
                            toggleOriginal(message);
                        }}
                        style={{
                            ...getTranslationBadgeStyle(translatedBadgeColor),
                            marginInline: 6,
                            border: 0,
                            cursor: "pointer",
                        }}
                    >
                        Translated
                    </button>
                )}
            </Tooltip>
            {showOriginal && (
                <div
                    role="group"
                    aria-label="Original message"
                    style={{
                        marginBlockStart: 4,
                        padding: "4px 8px",
                        borderRadius: 4,
                        backgroundColor: "var(--background-mod-subtle)",
                        whiteSpace: "pre-wrap",
                        overflowWrap: "anywhere",
                        userSelect: "text",
                    }}
                >
                    {message.content}
                </div>
            )}
        </>
    );
}

const messageRevisions = new Map<string, number>();

const renderReplacement = ErrorBoundary.wrap(ReplaceOriginalContent, {
    fallback: ({ wrappedProps }) => wrappedProps?.original,
});

function bumpMessageRevision(messageId: string) {
    messageRevisions.set(messageId, (messageRevisions.get(messageId) ?? 0) + 1);
}


function TranslationAccessory({ message }: { message: Message }) {
    const pluginSettings = settings.use([
        "replaceOriginal",
        "showLabel",
        "targetLanguage",
        ...translationFilters,
    ]);

    const enabled = React.useSyncExternalStore(addListener, () => isEnabled(message.channel_id));
    const targetLanguage = React.useSyncExternalStore(addListener, () => getTargetLanguage(message.channel_id, "incoming"));
    const content = getContent(message);
    const key = cacheKey(message, content, targetLanguage);
    const [result, setResult] = React.useState<{ key: string; text: string; } | null>(null);
    const hasReplacementBody = React.useSyncExternalStore(addReplaceOriginalListener, () => replacementBodies.has(message.id));


    React.useEffect(() => {
        let cancelled = false;
        const revision = messageRevisions.get(message.id) ?? 0;

        // Discord re-renders the message component after MESSAGE_UPDATE.
        // Including content in the dependency list is important: an edited
        // message must not keep showing the translation of its old content.
        setResult(null);

        if (!enabled || !content) return;

        if (!shouldTranslateMessage(message, content, targetLanguage)) return;

        getTranslation(key, content, targetLanguage)
            .then(({ text }) => {
                if (cancelled) return;

                const currentRevision = messageRevisions.get(message.id) ?? 0;
                const currentMessage = MessageStore.getMessage(
                    message.channel_id,
                    message.id,
                );

                // Do not let an older async translation overwrite an edited
                // message. The store check also covers Discord reusing the
                // same React component/message object during an edit.
                if (
                    currentRevision !== revision ||
                    !currentMessage || getContent(currentMessage) !== content
                ) {
                    return;
                }

                setResult({ key, text });
                emitReplaceOriginalChange();
            })
            .catch(() => {
                if (!cancelled) setResult(null);
            });

        return () => {
            cancelled = true;
        };
    }, [
        message.id,
        message.channel_id,
        enabled,
        content,
        key,
        targetLanguage,
        pluginSettings.translateOwnMessages,
        pluginSettings.translateBots,
        pluginSettings.minLength,
        pluginSettings.translateOnlyForeignText,
        pluginSettings.ignoreNonText,
        pluginSettings.onlyNewMessages,
    ]);

    if (!enabled || result?.key !== key || !result.text) return null;

    const original = content;
    if (pluginSettings.replaceOriginal && hasReplacementBody) {
        return null;
    }
    if (result.text.trim() === original) return null;

    return (
        <div
            style={{
                marginTop: pluginSettings.replaceOriginal ? 0 : 4,
                paddingTop: pluginSettings.replaceOriginal ? 0 : 4,
                borderTop: pluginSettings.replaceOriginal
                    ? "none"
                    : "1px solid var(--background-modifier-accent)",
                color: "var(--text-normal)",
                opacity: 0.92,
                lineHeight: 1.35,
            }}
        >
            {(pluginSettings.showLabel || pluginSettings.replaceOriginal) && (
                <div
                    style={{
                        color: "var(--text-muted)",
                        fontSize: 11,
                        marginBottom: 2,
                    }}
                >
                    {pluginSettings.replaceOriginal ? "Translated" : "Translation"}
                </div>
            )}
            {Parser.parse(result.text)}
        </div>
    );
}

function ChannelManager({ direction }: { direction: ChannelDirection }) {
    const targets = React.useSyncExternalStore(addListener, () => channelTargets[direction]);
    const selectedChannelId = useStateFromStores([SelectedChannelStore], () => SelectedChannelStore.getChannelId());
    const currentChannelAdded = Boolean(selectedChannelId && targets?.has(selectedChannelId));
    const { autoTranslate } = translateSettings.use(["autoTranslate"]);
    const settingKey = TARGET_LANGUAGE_SETTINGS[direction];
    const defaultLanguage = settings.use([settingKey])[settingKey];
    const defaultLabel = languageOptions.find(option => option.value === defaultLanguage)?.label ?? defaultLanguage;
    const targetOptions = [{ label: `Default (${defaultLabel})`, value: "" }, ...languageOptions];

    React.useEffect(() => { void loadChannelTargets(); }, []);

    function addCurrentChannel() {
        if (selectedChannelId && !isEnabled(selectedChannelId, direction)) {
            toggleChannel(selectedChannelId, direction);
        }
    }

    const groups = new Map<string, { name: string; ids: string[] }>();

    for (const id of targets?.keys() ?? []) {
        const channel = ChannelStore.getChannel(id);
        const guildId = channel?.guild_id ?? "direct";
        const guildName = channel?.guild_id
            ? GuildStore.getGuild(channel.guild_id)?.name ?? "Unknown server"
            : "Direct messages";

        const group = groups.get(guildId) ?? { name: guildName, ids: [] };
        group.ids.push(id);
        groups.set(guildId, group);
    }

    return (
        <div style={{ marginTop: 12 }}>
            <Text weight="bold">{direction === "incoming" ? "Incoming channels" : "Outgoing channels"}</Text>

            {direction === "outgoing" && autoTranslate && (
                <Text size="sm">
                    Turn off global Auto-Translate in the Translate plugin to use outgoing channel translation.
                </Text>
            )}

            <div style={{ marginTop: 8, marginBottom: 12 }}>
                <Button
                    disabled={!targets || !selectedChannelId || currentChannelAdded}
                    onClick={addCurrentChannel}
                >
                    {currentChannelAdded ? "Current channel already added" : "Add current channel"}
                </Button>
            </div>

            {groups.size === 0 ? (
                <Text size="sm" style={{ opacity: 0.65 }}>
                    Open a channel and select "Add current channel" to add it to the list.
                </Text>
            ) : (
                Array.from(groups.entries()).map(([guildId, group]) => (
                    <div key={guildId} style={{ marginBottom: 16 }}>
                        <Text size="sm" weight="bold">{group.name}</Text>

                        {group.ids.map(id => {
                            const channel = ChannelStore.getChannel(id);
                            const name = channel?.name ? `#${channel.name}` : `Channel ${id}`;

                            return (
                                <div
                                    key={id}
                                    style={{
                                        display: "grid",
                                        gridTemplateColumns: "minmax(0, 1fr) minmax(0, 170px) auto",
                                        alignItems: "center",
                                        padding: "7px 0",
                                        gap: 12,
                                    }}
                                >
                                    <Text
                                        size="sm"
                                        title={name}
                                        style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                                    >
                                        {name}
                                    </Text>
                                    <div role="group" aria-label={`${direction} target language for ${name}`}>
                                        <Select
                                            options={targetOptions}
                                            isSelected={value => targets?.get(id) === value}
                                            serialize={value => String(value)}
                                            select={value => setChannelTargetLanguage(id, direction, value)}
                                            closeOnSelect
                                        />
                                    </div>
                                    <Button
                                        size="small"
                                        onClick={() => toggleChannel(id, direction)}
                                    >
                                        Remove
                                    </Button>
                                </div>
                            );
                        })}
                    </div>
                ))
            )}
        </div>
    );
}

const channelContextPatch: NavContextMenuPatchCallback = (children, { channel }: { channel: { id: string; name?: string; guild_id?: string | null } }) => {
    if (!channel?.id || !channelTargets.incoming || !channelTargets.outgoing) return;

    const group = findGroupChildrenByChildId("mark-channel-read", children)
        ?? findGroupChildrenByChildId("mute-channel", children);

    if (!group) return;

    group.push(
        <Menu.MenuItem
            id="auto-translate-channel"
            label={isEnabled(channel.id, "incoming") ? "Disable incoming translation" : "Enable incoming translation"}
            action={() => toggleChannel(channel.id, "incoming")}
        />,
        <Menu.MenuItem
            id="auto-translate-outgoing-channel"
            label={isEnabled(channel.id, "outgoing") ? "Disable outgoing translation" : "Enable outgoing translation"}
            action={() => toggleChannel(channel.id, "outgoing")}
        />,
    );
};

export default definePlugin({
    name: "AutoTranslateChannels",
    description: "Automatically translates incoming and outgoing messages in selected Discord channels.",
    tags: ["Chat", "Utility"],
    authors: [
        { name: "GaapJagen", id: 298466559033344008n },
        { name: "WavvyAir", id: 358328430376255490n },
    ],

    dependencies: ["Translate"],

    settings,

    patches: [
        {
            find: /location:\i\.\i\.WITH_CONTENT/,
            replacement: {
                // Replace the default text slot and leave explicit children and the edited indicator in place.
                match: /(?<=\?\?)(\i\((\i),\i\))(?=,\(0,\i\.jsx\)\(\i\.\i,\{message:\2,compact:\i,location:\i\.\i\.WITH_CONTENT\}\))/,
                replace: "$self.renderMessageContent($1,$2)",
            },
        },
    ],

    renderMessageContent(original: React.ReactNode, message?: Message) {
        if (!message?.channel_id) return original;
        return renderReplacement({ message, original });
    },

    contextMenus: {
        "channel-context": channelContextPatch,
    },

    flux: {
        MESSAGE_UPDATE: handleMessageUpdate,
        MESSAGE_DELETE: handleMessageDelete,
        MESSAGE_DELETE_BULK: handleMessageDeleteBulk,
    },

    renderMessageAccessory({ message }) {
        return (
            <TranslationAccessory message={message} />
        );
    },

    chatBarButton: {
        icon: TranslateIcon,
        render: OutgoingTranslationBadge,
    },

    async onBeforeMessageSend(channelId, message, { alsoForwardToChannelId }) {
        const targetLanguage = getOutgoingTargetLanguage(channelId);
        if (!targetLanguage || !message.content?.trim()) return;

        if (alsoForwardToChannelId && getOutgoingTargetLanguage(alsoForwardToChannelId) !== targetLanguage) return;

        try {
            const { text } = await requestTranslation("sent", message.content, targetLanguage);
            if (text?.trim()) {
                message.content = text;
                return;
            }
            showToast({ text: "Translation returned no text. Your message was kept as a draft.", variant: "critical" });
        } catch {
            // Translate already displays backend errors.
        }
        return { cancel: true };
    },

    messagePopoverButton: {
        icon: TranslateIcon,
        render(message: Message) {
            if (!settings.store.replaceOriginal || !replacementBodies.has(message.id)) return null;
            if (!isEnabled(message.channel_id)) return null;
            if (!getReplacementText(message, getTargetLanguage(message.channel_id, "incoming"))) return null;

            return {
                label: originalVisibility.get(message.id) ? "Hide original" : "Show original",
                icon: TranslateIcon,
                onClick: () => toggleOriginal(message),
            };
        },
    },

    async start() {
        pluginStartedAt = Date.now();
        await loadChannelTargets();
        await loadTranslationCache();
    },

    stop() {
        originalVisibility.clear();
        replacementBodies.clear();
        emitReplaceOriginalChange();
        replaceOriginalListeners.clear();
        messageRevisions.clear();
        cache.clear();
        pending.clear();
        queue.length = 0;
        activeTranslations = 0;
        delete channelTargets.incoming;
        delete channelTargets.outgoing;
        channelTargetsLoad = undefined;
        listeners.clear();
    },
});
