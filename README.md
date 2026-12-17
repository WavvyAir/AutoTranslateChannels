# AutoTranslateChannels

Automatically translate incoming and outgoing messages in selected Discord channels.

AutoTranslateChannels is an unofficial Vencord userplugin with separate channel lists and target languages for incoming and outgoing messages. For example, you can read Spanish messages in English and send your own messages in Spanish in the same channel.

## Features

- Automatic translation of incoming messages in selected Discord channels
- Translate your outgoing message text before sending in selected channels
- See the target language in the message bar while drafting an outgoing translation
- Independent incoming and outgoing target languages, with per-channel overrides
- Replace the displayed message text with its translation and a **Translated** label
- Hover over the **Translated** badge to preview the original, or click it to keep the original open for copying
- Translate only messages that are not already in the selected target language
- 16 target languages
- Minimum message length filter
- Optional translation of bot messages
- Optional translation of your own messages
- Persistent translation cache
- Configurable cache size
- Configurable maximum number of simultaneous translation requests
- "Only New Messages" mode
- Channel context-menu controls

## Supported languages

- 🇷🇺 Русский
- 🇬🇧 English
- 🇩🇪 Deutsch
- 🇫🇷 Français
- 🇪🇸 Español
- 🇮🇹 Italiano
- 🇵🇹 Português
- 🇵🇱 Polski
- 🇺🇦 Українська
- 🇹🇷 Türkçe
- 🇳🇱 Nederlands
- 🇨🇿 Čeština
- 🇸🇪 Svenska
- 🇨🇳 中文
- 🇯🇵 日本語
- 🇰🇷 한국어

## Requirements

### Vencord

AutoTranslateChannels is a **Vencord UserPlugin**.

You must have **Vencord built from source**. Vencord's official documentation states that custom plugins require a source build and are intended for advanced users.

Official documentation:

https://docs.vencord.dev/installing/custom-plugins/

### Vencord Translate plugin

**The Vencord `Translate` plugin must also be enabled.**

AutoTranslateChannels uses Vencord's existing Translate plugin and its translation infrastructure rather than providing a separate translation backend.

Enable it in:

**Discord → User Settings → Vencord → Plugins → Translate**

AutoTranslateChannels should be used together with the Vencord `Translate` plugin.

## Installation

This is an unofficial Vencord UserPlugin.

### Windows / macOS / Linux

**Installation guide:** [Vencord Custom Plugins](https://docs.vencord.dev/installing/custom-plugins/)

First make sure you have a Vencord source checkout and that you can build Vencord successfully.

Open a terminal in your Vencord directory and run:

```bash
cd src/userplugins
git clone https://github.com/GaapJagen/AutoTranslateChannels.git
cd ../..
pnpm build
```

Restart Discord after the build finishes.

Then enable both:

1. **Translate**
2. **AutoTranslateChannels**

in:

**Discord → User Settings → Vencord → Plugins**

### Updating

If you already installed the plugin using Git:

```bash
cd src/userplugins/AutoTranslateChannels
git pull
cd ../../..
pnpm build
```

Restart Discord after the build completes.

### Manual installation

You can also download `index.tsx` from this repository and place it in:

```text
Vencord/src/userplugins/AutoTranslateChannels/index.tsx
```

Then rebuild Vencord:

```bash
pnpm build
```

For repository-based installation, keeping `index.tsx` in the plugin directory is recommended because it matches the installation method described above.

## Configuration

After building Vencord, enable **Translate** and **AutoTranslateChannels**.

AutoTranslateChannels provides the following settings:

### Incoming Target Language

The default language used to display translations in **Incoming channels**.

### Outgoing Target Language

The default language used to translate your messages when you press Send in **Outgoing channels**. It uses the outgoing source language configured in Translate.

When you type a message in an outgoing channel, the message bar shows the target language directly, for example **Will be translated into Español**.

Turn off **Auto-Translate** in the Translate plugin to use channel-specific outgoing translation. If the translation fails, your message stays in the composer so you can retry.

### Replace Original

Display the translation in place of the original message text in incoming channels. Replacement is local to your client and shows a **Translated** label.

Hover over the **Translated** badge or focus it with the keyboard to preview the original text. Click the badge or press Enter to open a selectable copy of the original below the translation. Activate the badge again to close it.

### Translated Badge Color

Choose a custom color for the **Translated** badge and the outgoing translation badge. Select **Use Default** to restore Discord's purple tint.

### Show Label

Controls the **Translation** label when translations appear below the original. Replaced text always shows the **Translated** label.

### Translate Only Foreign Text

Skip incoming messages that already appear to be written in the incoming target language.

Language detection is heuristic, especially for very short messages.

### Only New Messages

Only translate incoming messages sent after the plugin starts. Turn this off to translate older messages when you view them.

### Max Concurrent

Controls how many incoming translation requests can run simultaneously.

This helps balance translation speed against excessive requests and possible rate limits.

### Persistent Cache

Keep incoming translations in the local cache between Discord restarts.

### Cache Limit

Controls the maximum number of cached translations.

### Minimum Length

Ignore incoming messages shorter than the configured number of characters.

This can help avoid unnecessary translations of short messages such as:

```text
ok
lol
gg
ty
```

### Translate Bots

Allow messages sent by bots to be translated.

### Translate Own Messages

Include your own messages in incoming translation. To translate your text before sending it, use **Outgoing channels**.

### Ignore Non Text

Skip messages that do not contain useful text.

## Channel management

In AutoTranslateChannels settings, open the channel you want to configure and click **Add current channel** under **Incoming channels** or **Outgoing channels**. Use **Remove** next to a channel to take it off that list.

Open the dropdown next to a channel to choose its target language. **Default** follows the corresponding **Incoming Target Language** or **Outgoing Target Language**, including future changes to that setting. A channel can use a different override in each list.

You can also right-click a channel and select **Enable incoming translation** or **Enable outgoing translation**. Each direction has its own list, and a channel can be on both lists.

## How translation works

AutoTranslateChannels uses Vencord's existing Translate infrastructure.

For incoming messages, the plugin manages:

- which channels should be translated;
- when messages should be translated;
- which messages should be skipped;
- translation concurrency;
- translation caching;
- target language selection;
- replacement of the original message.

For outgoing messages, the plugin sends the message text to Translate when you press Send. Discord posts the translated text in the selected channel, using the existing reply and attachment information.

## Privacy

AutoTranslateChannels does not provide its own translation service.

It uses Vencord's existing translation infrastructure and therefore follows the translation provider configured by your Vencord Translate setup.

If you use the plugin with private or sensitive conversations, make sure you understand which translation provider is being used and what information that provider receives.

### External Translation Services

Vencord's `Translate` plugin sends eligible incoming text and outgoing text you submit to the configured provider (Google Translate, DeepL, or Kagi). Incoming and outgoing translation can include text from private channels you add to either list. With **Persistent Cache** enabled, the plugin stores original incoming text and its translations locally between restarts.

## Current limitations

- Reply previews and embeds remain in their original language.
- Outgoing translation applies when you send a new message. Edits use Discord's regular edit flow.
- A send to two channels is translated only when both channels have outgoing translation enabled and use the same target language.
- If Discord changes its message renderer and replacement becomes unavailable, translations can still appear below the original message.
- "Translate Only Foreign Text" uses heuristic language detection. Very short, ambiguous text, names, abbreviations and slang may not always be detected correctly.
- The plugin relies on Vencord and Discord internals. Discord or Vencord updates may break functionality and require an update.
- Custom Vencord plugins require a Vencord source build.

## Troubleshooting

### The plugin does not appear in Vencord

Make sure:

1. The file is inside:

```text
Vencord/src/userplugins/
```

2. The repository is installed as:

```text
Vencord/src/userplugins/AutoTranslateChannels/index.tsx
```

or the plugin file is placed directly in `Vencord/src/userplugins/` with a `.ts`/`.tsx` filename.

3. Vencord was rebuilt:

```bash
pnpm build
```

4. Discord was restarted.

### Messages are not translated

Check that:

1. **Translate** is enabled.
2. **AutoTranslateChannels** is enabled.
3. The current channel is on the **Incoming channels** or **Outgoing channels** list for the direction you want.
4. The corresponding target language is correct.
5. For incoming messages, check **Only New Messages**, **Minimum Length**, and **Translate Only Foreign Text**.
6. For outgoing messages, turn off **Auto-Translate** in Translate and confirm its outgoing source language.
7. Your translation provider is working in Vencord Translate.

### The translation appears below the original

Enable **Replace Original** in AutoTranslateChannels settings. If it is already enabled, rebuild Vencord and fully restart Discord to apply the updated message renderer patch.

### Translations are slow

Check:

- **Max Concurrent**
- persistent cache
- whether the translation provider is responding normally

Increasing concurrency can improve throughput, but excessive concurrency may increase the chance of rate limits.

## Contributing

Issues and pull requests are welcome.

When reporting a bug, please include:

1. Vencord version or commit
2. Discord client version
3. AutoTranslateChannels version or commit
4. Target language
5. Relevant plugin settings
6. A short reproduction example
7. Build or console errors, if any

Please remove private conversations, usernames, IDs, tokens and other sensitive information before posting screenshots or logs.

## Disclaimer

AutoTranslateChannels is an unofficial Vencord UserPlugin.

It is not affiliated with, endorsed by, or sponsored by Discord Inc. or the Vencord project.

Custom Vencord plugins are intended for advanced users and may cause problems after Vencord or Discord updates. Use this plugin at your own risk.

## License

GPL-3.0-or-later.

See [LICENSE](LICENSE).

## Credits

Created as a community Vencord UserPlugin using Vencord's plugin and translation APIs.

## Links

- Repository: https://github.com/WavvyAir/AutoTranslateChannels
- Vencord custom plugin documentation: https://docs.vencord.dev/installing/custom-plugins/
