# @cochetopa/opencode-notify

OpenCode plugin for macOS notifications with Ghostty-aware tab suppression and click-to-return behavior.

## Install

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": ["@cochetopa/opencode-notify"]
}
```

## Development

```sh
bun install
bun run check
bun run build
```

## Behavior

- Notifies when the main agent finishes or errors
- Notifies when OpenCode asks a question or permission requires input
- Suppresses notifications when the originating Ghostty tab is already frontmost
- Clicking a notification returns to the originating Ghostty tab when possible
