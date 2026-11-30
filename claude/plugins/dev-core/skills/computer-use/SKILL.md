---
name: computer-use
description: 'Drive the real desktop with mouse, keyboard, and screenshots: native app UI, OS dialogs, browser chrome outside the page, and seeing what is actually on screen. Use whenever the thing you need has no API and no DOM behind it.'
when_to_use: 'Native app windows, menus and dialogs; OS-level UI like file pickers, keychain and permission prompts, notifications, System Settings, the menu bar and Dock; browser UI outside the page (address bar, profile picker, extension popups, download bar, autofill); checking what actually rendered, what has focus, or which window is in front; copying between applications. Prefer browse for anything inside a web page: it reads the DOM and clicks by snapshot ref.'
---

# computer-use — drive the desktop when there is no API

> Source: [domdomegg/computer-use-mcp](https://github.com/domdomegg/computer-use-mcp)

## The tool

One tool, `mcp__plugin_dev-core_computer-use__computer`. It is deferred, so load it before the first call:

```
ToolSearch("select:mcp__plugin_dev-core_computer-use__computer")
```

It takes an `action` plus optional `coordinate` ([x, y]) and `text`. Actions: `get_screenshot`, `get_cursor_position`, `mouse_move`, `left_click`, `double_click`, `right_click`, `middle_click`, `left_click_drag`, `scroll` (needs `coordinate` and `text` of `"up"`/`"down"`/`"left"`/`"right"`, optionally `"down:500"` for pixels), `key`, `type`.

**This gives the model full control of the machine.** Drive the specific step you need, then stop. Do not click through consent, payment, or destructive dialogs without asking the user first.

## What it is for

Anything with no API and no DOM behind it:

- **Native app UI**, including menus, panels, and apps that ship no CLI at all.
- **OS-level chrome**: file pickers, keychain and permission prompts, notifications, System Settings, the menu bar and Dock.
- **Browser UI outside the page**: the address bar, profile pickers, extension popups, the download bar, autofill dropdowns.
- **Seeing what is on screen.** A real screenshot to check what rendered, what has focus, or which window is in front, instead of inferring it.
- **Cross-application work**: copy from one app and paste into another, drag a file onto a window.

**Check the user is not at the machine first.** Keystrokes go to whatever app is in front at that moment, so driving the screen while the user works can type into their apps. Before the first input action, check that the screen is not locked (a long idle time usually means locked, not free), then check which app is in front and how long the user has been idle. When they are active, look with `screencapture -l <windowid>` instead of raising the window, and ask them to click through steps that need real input. Launching an app also steals focus, so keep any launch short and quit it straight away.

Prefer keyboard over clicking: `key` with a shortcut is faster and lands more reliably than hunting for coordinates. For anything inside a web page use the browse tools, which read the DOM and click by snapshot ref.

## Hitting the right pixel

- Screenshots draw a red crosshair at the cursor. After a click, compare crosshair to target: if it missed, adjust proportionally and in large steps first.
- On macOS a click on an unfocused window may only raise it. Screenshot, then click again.
- Consult a screenshot before moving the cursor, and click element centres, not edges.
