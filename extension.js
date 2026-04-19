import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

function parseDuration(text) {
    const cleaned = text.trim();
    if (!cleaned)
        return null;

    const lowered = cleaned.toLowerCase();

    if (/^\d+$/.test(cleaned))
        return Number.parseInt(cleaned, 10);

    const parts = cleaned.split(':').map(p => p.trim());
    if (parts.some(p => p.length === 0 || !/^\d+$/.test(p)))
        return null;

    if (parts.length === 2) {
        const minutes = Number.parseInt(parts[0], 10);
        const seconds = Number.parseInt(parts[1], 10);
        if (seconds > 59)
            return null;

        return minutes * 60 + seconds;
    }

    if (parts.length === 3) {
        const hours = Number.parseInt(parts[0], 10);
        const minutes = Number.parseInt(parts[1], 10);
        const seconds = Number.parseInt(parts[2], 10);

        if (minutes > 59 || seconds > 59)
            return null;

        return hours * 3600 + minutes * 60 + seconds;
    }

    // Accept compact unit formats like 20m, 1h 30m, 45s, or 2h,10m.
    const unitRegex = /(\d+)\s*(h|hr|hrs|hour|hours|m|min|mins|minute|minutes|s|sec|secs|second|seconds)/g;
    let totalSeconds = 0;
    let lastIndex = 0;
    let foundUnit = false;
    let match = null;

    while ((match = unitRegex.exec(lowered)) !== null) {
        const between = lowered.slice(lastIndex, match.index);
        if (between.length > 0 && !/^[\s,]+$/.test(between))
            return null;

        const value = Number.parseInt(match[1], 10);
        const unit = match[2];

        if (unit.startsWith('h'))
            totalSeconds += value * 3600;
        else if (unit.startsWith('m'))
            totalSeconds += value * 60;
        else
            totalSeconds += value;

        foundUnit = true;
        lastIndex = unitRegex.lastIndex;
    }

    if (foundUnit) {
        const tail = lowered.slice(lastIndex);
        if (tail.trim().length > 0)
            return null;

        return totalSeconds;
    }

    return null;
}

function formatDuration(totalSeconds) {
    const clamped = Math.max(0, Math.floor(totalSeconds));
    const hours = Math.floor(clamped / 3600);
    const minutes = Math.floor((clamped % 3600) / 60);
    const seconds = clamped % 60;

    if (hours > 0)
        return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;

    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

class TimerInputDialog extends ModalDialog.ModalDialog {
    constructor(currentSeconds, onSubmit) {
        super({styleClass: 'floating-timer-dialog'});

        this._onSubmit = onSubmit;

        const title = new St.Label({
            text: 'Set timer',
            style_class: 'floating-timer-dialog-title',
            x_align: Clutter.ActorAlign.START,
        });

        const subtitle = new St.Label({
            text: 'Use MM:SS, HH:MM:SS, or seconds',
            style_class: 'floating-timer-dialog-subtitle',
            x_align: Clutter.ActorAlign.START,
        });

        this._entry = new St.Entry({
            text: formatDuration(currentSeconds),
            style_class: 'floating-timer-entry',
            hint_text: '05:00',
            can_focus: true,
            x_expand: true,
        });

        this._errorLabel = new St.Label({
            text: '',
            style_class: 'floating-timer-error',
            x_align: Clutter.ActorAlign.START,
        });

        this.contentLayout.add_child(title);
        this.contentLayout.add_child(subtitle);
        this.contentLayout.add_child(this._entry);
        this.contentLayout.add_child(this._errorLabel);

        this.setButtons([
            {
                label: 'Cancel',
                key: Clutter.KEY_Escape,
                action: () => {
                    this.close();
                    this.destroy();
                },
            },
            {
                label: 'Set',
                default: true,
                action: () => this._submit(),
            },
        ]);

        this._entry.clutter_text.connect('activate', () => this._submit());
    }

    openWithFocus() {
        this.open();
        global.stage.set_key_focus(this._entry.clutter_text);
        this._entry.clutter_text.set_cursor_visible(true);
    }

    _submit() {
        const seconds = parseDuration(this._entry.get_text());
        if (seconds === null || seconds <= 0) {
            this._errorLabel.set_text('Please enter a valid duration above 0.');
            return;
        }

        this._onSubmit(seconds);
        this.close();
        this.destroy();
    }
}

export default class FloatingTimerExtension extends Extension {
    enable() {
        this._remainingSeconds = 300;
        this._running = false;
        this._tickId = 0;
        this._timerVisible = true;
        this._dragState = null;
        this._dragMotionId = 0;
        this._dragReleaseId = 0;
        this._activeDialog = null;
        this._panelToggle = null;
        this._panelIcon = null;
        this._positionIdleId = 0;

        this._buildUi();
        this._updateTimeLabel();

        Main.layoutManager.addChrome(this._timerBox, {
            affectsInputRegion: true,
            trackFullscreen: true,
        });

        this._buildPanelToggle();
        this._setTimerVisible(true);

        this._positionIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            if (!this._timerBox)
                return GLib.SOURCE_REMOVE;

            const monitor = Main.layoutManager.primaryMonitor;
            const width = this._timerBox.width || 260;
            const x = monitor.x + monitor.width - width - 24;
            const y = monitor.y + 96;
            this._timerBox.set_position(x, y);

            this._positionIdleId = 0;
            return GLib.SOURCE_REMOVE;
        });
    }

    disable() {
        this._stopTimer();

        if (this._positionIdleId) {
            GLib.source_remove(this._positionIdleId);
            this._positionIdleId = 0;
        }

        if (this._activeDialog) {
            this._activeDialog.close();
            this._activeDialog.destroy();
            this._activeDialog = null;
        }

        if (this._timerBox) {
            this._timerBox.destroy();
            this._timerBox = null;
        }

        if (this._panelToggle) {
            this._panelToggle.destroy();
            this._panelToggle = null;
            this._panelIcon = null;
        }

        this._disconnectDragSignals();
        this._dragState = null;
    }

    _buildUi() {
        this._timerBox = new St.BoxLayout({
            style_class: 'floating-timer-shell',
            vertical: true,
            reactive: true,
            can_focus: true,
            track_hover: true,
        });

        const header = new St.BoxLayout({
            style_class: 'floating-timer-header',
            x_expand: true,
        });

        this._dragHandle = new St.BoxLayout({
            style_class: 'floating-timer-drag',
            x_expand: true,
            reactive: true,
            can_focus: true,
            track_hover: true,
        });

        const dragLabel = new St.Label({
            text: 'Drag to move',
            style_class: 'floating-timer-title',
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._dragHandle.add_child(dragLabel);

        const setButton = new St.Button({
            label: 'Set',
            style_class: 'floating-timer-button floating-timer-button-small',
            can_focus: true,
            reactive: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        header.add_child(this._dragHandle);
        header.add_child(setButton);

        this._timeLabel = new St.Label({
            text: '05:00',
            style_class: 'floating-timer-time',
            x_align: Clutter.ActorAlign.CENTER,
        });

        const inputRow = new St.BoxLayout({
            style_class: 'floating-timer-input-row',
            x_expand: true,
        });

        this._durationEntry = new St.Entry({
            style_class: 'floating-timer-entry-inline',
            hint_text: 'Set: 20m | 20:00 | 1200',
            can_focus: true,
            x_expand: true,
        });

        const applyButton = new St.Button({
            label: 'Apply',
            style_class: 'floating-timer-button floating-timer-button-small',
            can_focus: true,
            reactive: true,
        });

        inputRow.add_child(this._durationEntry);
        inputRow.add_child(applyButton);

        this._inputErrorLabel = new St.Label({
            text: '',
            style_class: 'floating-timer-error',
            x_align: Clutter.ActorAlign.START,
        });

        const controls = new St.BoxLayout({
            style_class: 'floating-timer-controls',
            x_expand: true,
        });

        this._startPauseButton = new St.Button({
            label: 'Start',
            style_class: 'floating-timer-button',
            can_focus: true,
            reactive: true,
            x_expand: true,
        });

        const addMinuteButton = new St.Button({
            label: '+1m',
            style_class: 'floating-timer-button',
            can_focus: true,
            reactive: true,
            x_expand: true,
        });

        const resetButton = new St.Button({
            label: 'Reset',
            style_class: 'floating-timer-button',
            can_focus: true,
            reactive: true,
            x_expand: true,
        });

        controls.add_child(this._startPauseButton);
        controls.add_child(addMinuteButton);
        controls.add_child(resetButton);

        this._timerBox.add_child(header);
        this._timerBox.add_child(this._timeLabel);
        this._timerBox.add_child(controls);
        this._timerBox.add_child(inputRow);
        this._timerBox.add_child(this._inputErrorLabel);

        setButton.connect('clicked', () => this._showSetDialog());
        this._startPauseButton.connect('clicked', () => this._toggleTimer());
        applyButton.connect('clicked', () => this._applyDurationFromEntry());
        this._durationEntry.clutter_text.connect('activate', () => this._applyDurationFromEntry());

        addMinuteButton.connect('clicked', () => {
            this._remainingSeconds += 60;
            this._inputErrorLabel.set_text('');
            this._updateTimeLabel();
        });

        resetButton.connect('clicked', () => {
            this._stopTimer();
            this._remainingSeconds = 300;
            this._inputErrorLabel.set_text('');
            this._updateTimeLabel();
        });

        this._dragHandle.connect('button-press-event', (_actor, event) => this._startDrag(event));
    }

    _showSetDialog() {
        this._durationEntry.set_text(formatDuration(this._remainingSeconds));
        this._inputErrorLabel.set_text('');
        global.stage.set_key_focus(this._durationEntry.clutter_text);
        this._durationEntry.clutter_text.set_cursor_visible(true);
    }

    _applyDurationFromEntry() {
        const seconds = parseDuration(this._durationEntry.get_text());
        if (seconds === null || seconds <= 0) {
            this._inputErrorLabel.set_text('Use 20m, 20:00, 01:20:00, or seconds.');
            return;
        }

        this._stopTimer();
        this._remainingSeconds = seconds;
        this._durationEntry.set_text('');
        this._inputErrorLabel.set_text('');
        this._updateTimeLabel();
    }

    _buildPanelToggle() {
        this._panelToggle = new PanelMenu.Button(0.0, 'Floating Timer Toggle', true);
        this._panelIcon = new St.Icon({
            icon_name: 'alarm-symbolic',
            style_class: 'system-status-icon',
        });

        this._panelToggle.add_child(this._panelIcon);
        this._panelToggle.connect('button-press-event', (_actor, event) => {
            if (event.get_button() !== 1)
                return Clutter.EVENT_PROPAGATE;

            this._toggleTimerVisibility();
            return Clutter.EVENT_STOP;
        });

        Main.panel.addToStatusArea('floating-timer-toggle', this._panelToggle, 1, 'right');
        this._updatePanelToggleAppearance();
    }

    _toggleTimerVisibility() {
        this._setTimerVisible(!this._timerVisible);
    }

    _setTimerVisible(visible) {
        this._timerVisible = visible;

        if (!visible)
            this._finishDrag();

        if (this._timerBox)
            this._timerBox.visible = visible;

        this._updatePanelToggleAppearance();
    }

    _updatePanelToggleAppearance() {
        if (!this._panelIcon)
            return;

        this._panelIcon.opacity = this._timerVisible ? 255 : 120;
        this._panelToggle.accessible_name = this._timerVisible ? 'Hide Floating Timer' : 'Show Floating Timer';
    }

    _toggleTimer() {
        if (this._running) {
            this._stopTimer();
            return;
        }

        if (this._remainingSeconds <= 0)
            return;

        this._running = true;
        this._startPauseButton.set_label('Pause');

        if (this._tickId)
            return;

        this._tickId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
            this._remainingSeconds = Math.max(0, this._remainingSeconds - 1);
            this._updateTimeLabel();

            if (this._remainingSeconds === 0) {
                this._stopTimer();
                Main.notify('Floating Timer', 'Time is up.');
                return GLib.SOURCE_REMOVE;
            }

            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopTimer() {
        this._running = false;

        if (this._startPauseButton)
            this._startPauseButton.set_label('Start');

        if (this._tickId) {
            GLib.source_remove(this._tickId);
            this._tickId = 0;
        }
    }

    _updateTimeLabel() {
        this._timeLabel.set_text(formatDuration(this._remainingSeconds));
    }

    _startDrag(event) {
        if (event.get_button() !== 1)
            return Clutter.EVENT_PROPAGATE;

        const [pointerX, pointerY] = event.get_coords();
        const [actorX, actorY] = this._timerBox.get_position();

        this._dragState = {
            offsetX: pointerX - actorX,
            offsetY: pointerY - actorY,
        };

        this._disconnectDragSignals();
        this._dragMotionId = global.stage.connect('motion-event', (_stage, motionEvent) => this._updateDrag(motionEvent));
        this._dragReleaseId = global.stage.connect('button-release-event', () => this._finishDrag());

        return Clutter.EVENT_STOP;
    }

    _updateDrag(event) {
        if (!this._dragState)
            return Clutter.EVENT_PROPAGATE;

        const [pointerX, pointerY] = event.get_coords();
        const requestedX = pointerX - this._dragState.offsetX;
        const requestedY = pointerY - this._dragState.offsetY;
        const {x, y} = this._clampToMonitor(requestedX, requestedY);

        this._timerBox.set_position(x, y);
        return Clutter.EVENT_STOP;
    }

    _finishDrag() {
        if (!this._dragState)
            return Clutter.EVENT_PROPAGATE;

        this._dragState = null;
        this._disconnectDragSignals();
        return Clutter.EVENT_STOP;
    }

    _disconnectDragSignals() {
        if (this._dragMotionId) {
            global.stage.disconnect(this._dragMotionId);
            this._dragMotionId = 0;
        }

        if (this._dragReleaseId) {
            global.stage.disconnect(this._dragReleaseId);
            this._dragReleaseId = 0;
        }
    }

    _clampToMonitor(x, y) {
        const monitor = Main.layoutManager.primaryMonitor;
        const actorWidth = this._timerBox.width || 260;
        const actorHeight = this._timerBox.height || 150;

        const minX = monitor.x;
        const minY = monitor.y;
        const maxX = monitor.x + monitor.width - actorWidth;
        const maxY = monitor.y + monitor.height - actorHeight;

        return {
            x: Math.round(Math.min(Math.max(x, minX), maxX)),
            y: Math.round(Math.min(Math.max(y, minY), maxY)),
        };
    }
}
