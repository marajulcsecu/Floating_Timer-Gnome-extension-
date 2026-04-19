# Floating Timer (GNOME Extension)

A movable floating countdown timer for GNOME Shell.

## Features

- Timer widget floats on the desktop
- Top-bar icon toggles timer open/close with one click
- Drag it anywhere using the **Drag to move** area
- Type time directly in the widget and press **Apply**
- Supports `20m`, `MM:SS`, `HH:MM:SS`, or total seconds
- Start, pause, reset, and add +1 minute quickly
- Shows a GNOME notification when time reaches zero

## Install (local)

1. Make sure your extension folder name matches the UUID:

   `floating-timer@marajul`

2. Copy this folder to:

   `~/.local/share/gnome-shell/extensions/floating-timer@marajul`

3. Restart GNOME Shell:

- On X11: press `Alt+F2`, type `r`, press Enter
- On Wayland: log out and log back in

4. Enable the extension:

   ```bash
   gnome-extensions enable floating-timer@marajul
   ```

## Development notes

- Main logic: `extension.js`
- Styling: `stylesheet.css`
- Metadata: `metadata.json`
