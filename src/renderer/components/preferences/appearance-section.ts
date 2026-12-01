import { appState } from '../../state.js';
import { createCustomSelect, type CustomSelectInstance } from '../custom-select.js';
import { applyZoom, getZoomFactor, ZOOM_STEPS } from '../../zoom.js';
import { t } from '../../i18n.js';
import type { PreferencesContext, SectionController } from './section.js';
import { sectionDesc, subheading, toggleRow } from './shared.js';
import type { AppearanceProfile, Preferences, TerminalBackdropPreferences, TerminalBackgroundMode } from '../../../shared/types.js';
import { terminalBackdropFromPreferences } from '../../../shared/types.js';
import { DEFAULT_ACTIVE_SESSION_STATUSES } from '../active-sessions-panel.js';
import { DEFAULT_TERMINAL_BG_PRESET_ID, TERMINAL_BG_PRESETS, clampUnit, getTerminalBackgroundDim, getTerminalBackgroundSurfaceAlpha, normalizePresetId } from '../../terminal-background-helpers.js';
import { refreshTerminalBackdropFromPreferences } from '../../terminal-backdrop.js';

type SidebarViews = { gitPanel: boolean; sessionHistory: boolean; discussions: boolean; fileTree: boolean; activeSessions: boolean };
type ActiveStatuses = NonNullable<Preferences['activeSessionStatuses']>;

export function createAppearanceSection(ctx: PreferencesContext): SectionController {
  let themeSelect: CustomSelectInstance | null = null;
  let zoomSelect: CustomSelectInstance | null = null;
  let zoomPrefUnsub: (() => void) | null = null;
  let sidebarCheckboxes: Record<keyof SidebarViews, HTMLInputElement> | null = null;
  let statusCheckboxes: Record<keyof ActiveStatuses, HTMLInputElement> | null = null;
  let boardCardMetricsCheckbox: HTMLInputElement | null = null;
  let bidiTextCheckbox: HTMLInputElement | null = null;
  let usageLimitsCheckbox: HTMLInputElement | null = null;
  let backdropModeSelect: CustomSelectInstance | null = null;
  let backdropPresetSelect: CustomSelectInstance | null = null;
  let backdropDimSlider: HTMLInputElement | null = null;
  let backdropSurfaceSlider: HTMLInputElement | null = null;
  let backdropImagePath: string | null = null;
  let backdropPresetRow: HTMLElement | null = null;
  let backdropImageRow: HTMLElement | null = null;
  // Keeps the profile list in sync when a profile changes while the modal is open.
  let unsubProfilesSync: (() => void) | null = null;

  function unsubZoom() {
    zoomPrefUnsub?.();
    zoomPrefUnsub = null;
  }

  /** Show the preset picker only in 'preset' mode, the image picker only in 'custom' mode. */
  function updateBackdropRowVisibility(mode: TerminalBackgroundMode) {
    // Inline display, not `hidden`: both rows carry a class that sets `display`.
    if (backdropPresetRow) backdropPresetRow.style.display = mode === 'preset' ? '' : 'none';
    if (backdropImageRow) backdropImageRow.style.display = mode === 'custom' ? '' : 'none';
  }

  /** The backdrop preferences the controls currently describe, or null before the first render. */
  function readBackdropControls(): TerminalBackdropPreferences | null {
    if (!backdropModeSelect || !backdropPresetSelect || !backdropDimSlider || !backdropSurfaceSlider) return null;
    const mode = backdropModeSelect.getValue() as TerminalBackgroundMode;
    return {
      terminalBackgroundMode: mode,
      terminalBackgroundPresetId: backdropPresetSelect.getValue(),
      terminalBackgroundImagePath: mode === 'custom' ? backdropImagePath : null,
      terminalBackgroundDim: clampUnit(Number.parseInt(backdropDimSlider.value, 10) / 100),
      terminalBackgroundSurfaceAlpha: clampUnit(Number.parseInt(backdropSurfaceSlider.value, 10) / 100),
    };
  }

  /** Live-preview the backdrop from the current control values (does not persist). */
  function applyBackdropPreview() {
    const backdrop = readBackdropControls();
    if (backdrop) void refreshTerminalBackdropFromPreferences({ ...appState.preferences, ...backdrop });
  }

  function sliderRow(id: string, labelText: string, value: number): { row: HTMLDivElement; slider: HTMLInputElement } {
    const row = document.createElement('div');
    row.className = 'pref-slider-field';
    const label = document.createElement('label');
    label.htmlFor = id;
    label.textContent = labelText;
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.id = id;
    slider.min = '0';
    slider.max = '100';
    slider.value = String(Math.round(value * 100));
    slider.addEventListener('input', applyBackdropPreview);
    row.appendChild(label);
    row.appendChild(slider);
    return { row, slider };
  }

  function unsubProfileSync() {
    unsubProfilesSync?.();
    unsubProfilesSync = null;
  }

  /** The look a profile should capture: the live controls, or the saved preferences before they exist. */
  function currentBackdrop(): TerminalBackdropPreferences {
    return readBackdropControls() ?? terminalBackdropFromPreferences(appState.preferences);
  }

  function profileButton(className: string, text: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.textContent = text;
    btn.addEventListener('click', onClick);
    return btn;
  }

  function activeBadge(title: string): HTMLSpanElement {
    const badge = document.createElement('span');
    badge.className = 'pref-profile-active-badge';
    badge.textContent = t('appearance.profileActive');
    badge.title = title;
    return badge;
  }

  /** Swap a profile row's name for an inline rename input. */
  function startProfileRename(nameCell: HTMLElement, profile: AppearanceProfile) {
    nameCell.textContent = '';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'pref-profile-name-input';
    input.value = profile.name;
    input.setAttribute('aria-label', t('appearance.profileNameLabel'));

    const commit = () => {
      const trimmed = input.value.trim();
      if (trimmed) appState.renameAppearanceProfile(profile.id, trimmed);
    };
    // No state change on cancel, so re-render explicitly to restore the row.
    const cancel = () => ctx.rerenderSection('appearance');

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commit();
      } else if (e.key === 'Escape') {
        // Keep Escape from also closing the whole Preferences modal.
        e.preventDefault();
        e.stopPropagation();
        cancel();
      }
    });

    const btnRow = document.createElement('div');
    btnRow.className = 'pref-profile-name-edit-actions';
    btnRow.appendChild(profileButton('modal-field-btn', t('appearance.profileOk'), commit));
    btnRow.appendChild(profileButton('modal-field-btn', t('appearance.profileCancel'), cancel));
    nameCell.appendChild(input);
    nameCell.appendChild(btnRow);
    requestAnimationFrame(() => {
      input.focus();
      input.select();
    });
  }

  function renderProfiles(container: HTMLElement) {
    container.appendChild(subheading(t('appearance.profiles')));
    container.appendChild(sectionDesc(t('appearance.profilesDesc')));

    const activeId = appState.activeAppearanceProfileId;
    const profiles = appState.appearanceProfiles;

    const toolbar = document.createElement('div');
    toolbar.className = 'pref-appearance-profiles-toolbar';

    const active = activeId ? profiles.find((p) => p.id === activeId) : undefined;
    if (active) {
      const activeWrap = document.createElement('div');
      activeWrap.className = 'pref-profile-active-toolbar';
      const banner = document.createElement('div');
      banner.className = 'pref-profile-active-banner';
      const nameEl = document.createElement('span');
      nameEl.className = 'pref-profile-active-banner-label';
      nameEl.textContent = active.name;
      banner.appendChild(activeBadge(t('appearance.profileActiveTooltip')));
      banner.appendChild(nameEl);
      activeWrap.appendChild(banner);
      activeWrap.appendChild(profileButton('btn-secondary btn-sm', t('appearance.profileSaveActive'), () => {
        appState.saveActiveAppearanceProfileBackdrop(currentBackdrop());
      }));
      toolbar.appendChild(activeWrap);
    }

    toolbar.appendChild(profileButton('btn-secondary btn-sm', t('appearance.profileAdd'), () => {
      appState.addAppearanceProfile(currentBackdrop(), t('appearance.profileDefaultName', { num: profiles.length + 1 }));
    }));
    container.appendChild(toolbar);

    const list = document.createElement('div');
    list.className = 'pref-profile-list';

    for (const profile of profiles) {
      const row = document.createElement('div');
      row.className = 'pref-profile-row';
      const isActive = profile.id === activeId;
      if (isActive) {
        row.classList.add('pref-profile-row-active');
        row.setAttribute('aria-current', 'true');
      }

      const nameCell = document.createElement('div');
      nameCell.className = 'pref-profile-name-cell';
      const nameLine = document.createElement('div');
      nameLine.className = 'pref-profile-name-line';
      const nameSpan = document.createElement('span');
      nameSpan.className = 'pref-profile-name-text';
      nameSpan.textContent = profile.name;
      nameLine.appendChild(nameSpan);
      if (isActive) nameLine.appendChild(activeBadge(t('appearance.profileActiveTooltip')));
      nameCell.appendChild(nameLine);

      const actions = document.createElement('div');
      actions.className = 'pref-profile-actions';

      const applyBtn = profileButton('modal-field-btn', t(isActive ? 'appearance.profileActive' : 'appearance.profileApply'), () => {
        appState.applyAppearanceProfile(profile.id);
      });
      applyBtn.disabled = isActive;
      actions.appendChild(applyBtn);
      actions.appendChild(profileButton('modal-field-btn', t('appearance.profileRename'), () => startProfileRename(nameCell, profile)));
      actions.appendChild(profileButton('modal-field-btn', t('appearance.profileDelete'), () => {
        appState.removeAppearanceProfile(profile.id);
      }));

      row.appendChild(nameCell);
      row.appendChild(actions);
      list.appendChild(row);
    }

    container.appendChild(list);

    // Every profile mutation — including an apply from a shortcut or the View
    // menu while this is open — emits this; re-render so the list, the Active
    // banner and the backdrop controls reflect it. Deliberately not
    // `preferences-changed`: the zoom select writes a preference from inside its
    // own callback, and a re-render there would discard the section's unsaved edits.
    // Registered once per visit (onLeave clears it): re-subscribing on every
    // render would happen inside the very dispatch that triggered it.
    unsubProfilesSync ??= appState.on('appearance-profiles-changed', () => {
      if (ctx.isActiveSection('appearance')) ctx.rerenderSection('appearance');
    });
  }

  function destroyBackdropSelects() {
    backdropModeSelect?.destroy();
    backdropPresetSelect?.destroy();
    backdropModeSelect = null;
    backdropPresetSelect = null;
  }

  return {
    render(container) {
      if (themeSelect) themeSelect.destroy();
      if (zoomSelect) zoomSelect.destroy();
      destroyBackdropSelects();

      const themeRow = document.createElement('div');
      themeRow.className = 'modal-toggle-field';
      const themeLabel = document.createElement('label');
      themeLabel.textContent = t('appearance.theme');
      themeSelect = createCustomSelect(
        'pref-theme',
        [{ value: 'dark', label: t('appearance.themeDark') }, { value: 'light', label: t('appearance.themeLight') }],
        ctx.originalTheme,
        (value) => { document.documentElement.dataset.theme = value; },
      );
      themeRow.appendChild(themeLabel);
      themeRow.appendChild(themeSelect.element);
      container.appendChild(themeRow);

      const zoomRow = document.createElement('div');
      zoomRow.className = 'modal-toggle-field';
      const zoomLabel = document.createElement('label');
      zoomLabel.textContent = t('appearance.zoom');
      const zoomOptions = ZOOM_STEPS.map((v) => ({ value: String(v), label: `${Math.round(v * 100)}%` }));
      zoomSelect = createCustomSelect('pref-zoom', zoomOptions, String(getZoomFactor()), (value) => {
        const n = parseFloat(value);
        if (!Number.isNaN(n)) applyZoom(n);
      });
      zoomRow.appendChild(zoomLabel);
      zoomRow.appendChild(zoomSelect.element);
      container.appendChild(zoomRow);

      unsubZoom();
      zoomPrefUnsub = appState.on('preferences-changed', () => {
        zoomSelect?.setValue(String(getZoomFactor()));
      });

      container.appendChild(subheading(t('appearance.terminal')));

      const bidiText = toggleRow('pref-bidi-text', t('appearance.bidiText'), appState.preferences.bidiTextEnabled ?? false);
      bidiTextCheckbox = bidiText.checkbox;
      container.appendChild(bidiText.row);

      container.appendChild(sectionDesc(t('appearance.bidiTextDesc')));

      const usageLimits = toggleRow('pref-usage-limits', t('appearance.usageLimits'), appState.preferences.showUsageLimits ?? true);
      usageLimitsCheckbox = usageLimits.checkbox;
      container.appendChild(usageLimits.row);

      container.appendChild(sectionDesc(t('appearance.usageLimitsDesc')));

      container.appendChild(subheading(t('appearance.backdrop')));

      const prefs = appState.preferences;

      const modeRow = document.createElement('div');
      modeRow.className = 'modal-toggle-field';
      const modeLabel = document.createElement('label');
      modeLabel.textContent = t('appearance.backdropMode');
      backdropModeSelect = createCustomSelect(
        'pref-backdrop-mode',
        [
          { value: 'none', label: t('appearance.backdropModeNone') },
          { value: 'preset', label: t('appearance.backdropModePreset') },
          { value: 'custom', label: t('appearance.backdropModeCustom') },
        ],
        prefs.terminalBackgroundMode ?? 'none',
        (value) => {
          updateBackdropRowVisibility(value as TerminalBackgroundMode);
          applyBackdropPreview();
        },
      );
      modeRow.appendChild(modeLabel);
      modeRow.appendChild(backdropModeSelect.element);
      container.appendChild(modeRow);

      backdropPresetRow = document.createElement('div');
      backdropPresetRow.className = 'modal-toggle-field';
      const presetLabel = document.createElement('label');
      presetLabel.textContent = t('appearance.backdropPreset');
      backdropPresetSelect = createCustomSelect(
        'pref-backdrop-preset',
        TERMINAL_BG_PRESETS.map((p) => ({ value: p.id, label: t(`appearance.backdropPresets.${p.id}`) })),
        normalizePresetId(prefs.terminalBackgroundPresetId),
        applyBackdropPreview,
      );
      backdropPresetRow.appendChild(presetLabel);
      backdropPresetRow.appendChild(backdropPresetSelect.element);
      container.appendChild(backdropPresetRow);

      backdropImagePath = prefs.terminalBackgroundImagePath ?? null;
      backdropImageRow = document.createElement('div');
      backdropImageRow.className = 'pref-slider-field';
      const imageBtn = document.createElement('button');
      imageBtn.type = 'button';
      imageBtn.className = 'btn-secondary btn-sm pref-image-btn';
      imageBtn.textContent = t('appearance.backdropChooseImage');
      const imageLabel = document.createElement('div');
      imageLabel.className = 'pref-image-path';
      imageLabel.textContent = backdropImagePath ?? t('appearance.backdropNoImage');
      imageBtn.addEventListener('click', async () => {
        const picked = await window.vibeyard.app.browseImageFile();
        if (!picked) return;
        backdropImagePath = picked;
        imageLabel.textContent = picked;
        applyBackdropPreview();
      });
      backdropImageRow.appendChild(imageBtn);
      backdropImageRow.appendChild(imageLabel);
      container.appendChild(backdropImageRow);

      const dim = sliderRow('pref-backdrop-dim', t('appearance.backdropDim'), getTerminalBackgroundDim(prefs));
      backdropDimSlider = dim.slider;
      container.appendChild(dim.row);

      const surface = sliderRow('pref-backdrop-surface', t('appearance.backdropSurface'), getTerminalBackgroundSurfaceAlpha(prefs));
      backdropSurfaceSlider = surface.slider;
      container.appendChild(surface.row);

      container.appendChild(sectionDesc(t('appearance.backdropDesc')));

      updateBackdropRowVisibility(prefs.terminalBackgroundMode ?? 'none');

      renderProfiles(container);

      container.appendChild(subheading(t('appearance.sidebarViews')));

      const views = appState.preferences.sidebarViews ?? { gitPanel: true, sessionHistory: true, discussions: true, fileTree: true, activeSessions: true };
      const toggles: { key: keyof SidebarViews; label: string }[] = [
        { key: 'fileTree', label: t('appearance.fileTree') },
        { key: 'gitPanel', label: t('appearance.gitPanel') },
        { key: 'sessionHistory', label: t('appearance.sessionHistory') },
        { key: 'discussions', label: t('appearance.discussions') },
        { key: 'activeSessions', label: t('appearance.activeSessions') },
      ];

      const checkboxes = {} as Record<keyof SidebarViews, HTMLInputElement>;
      for (const toggle of toggles) {
        const { row, checkbox } = toggleRow(`pref-sidebar-${toggle.key}`, toggle.label, views[toggle.key] ?? true);
        container.appendChild(row);
        checkboxes[toggle.key] = checkbox;
      }
      sidebarCheckboxes = checkboxes;

      container.appendChild(subheading(t('appearance.activeSessionStatuses')));

      const statuses = appState.preferences.activeSessionStatuses ?? DEFAULT_ACTIVE_SESSION_STATUSES;
      const statusToggles: { key: keyof ActiveStatuses; label: string }[] = [
        { key: 'working', label: t('help.status.working') },
        { key: 'input', label: t('help.status.input') },
        { key: 'waiting', label: t('help.status.waiting') },
        { key: 'completed', label: t('help.status.completed') },
      ];
      const statusBoxes = {} as Record<keyof ActiveStatuses, HTMLInputElement>;
      for (const toggle of statusToggles) {
        const { row, checkbox } = toggleRow(`pref-active-status-${toggle.key}`, toggle.label, statuses[toggle.key] ?? DEFAULT_ACTIVE_SESSION_STATUSES[toggle.key]);
        container.appendChild(row);
        statusBoxes[toggle.key] = checkbox;
      }
      statusCheckboxes = statusBoxes;

      container.appendChild(subheading(t('appearance.board')));

      const boardMetrics = toggleRow('pref-board-card-metrics', t('appearance.showMetricsOnCards'), appState.preferences.boardCardMetrics ?? true);
      boardCardMetricsCheckbox = boardMetrics.checkbox;
      container.appendChild(boardMetrics.row);
    },

    save() {
      if (themeSelect) appState.setPreference('theme', themeSelect.getValue() as 'dark' | 'light');
      if (sidebarCheckboxes) {
        appState.setPreference('sidebarViews', {
          gitPanel: sidebarCheckboxes.gitPanel.checked,
          sessionHistory: sidebarCheckboxes.sessionHistory.checked,
          discussions: sidebarCheckboxes.discussions.checked,
          fileTree: sidebarCheckboxes.fileTree.checked,
          activeSessions: sidebarCheckboxes.activeSessions.checked,
        });
      }
      if (statusCheckboxes) {
        appState.setPreference('activeSessionStatuses', {
          working: statusCheckboxes.working.checked,
          waiting: statusCheckboxes.waiting.checked,
          input: statusCheckboxes.input.checked,
          completed: statusCheckboxes.completed.checked,
        });
      }
      if (bidiTextCheckbox && bidiTextCheckbox.checked !== (appState.preferences.bidiTextEnabled ?? false)) {
        appState.setPreference('bidiTextEnabled', bidiTextCheckbox.checked);
      }
      if (usageLimitsCheckbox && usageLimitsCheckbox.checked !== (appState.preferences.showUsageLimits ?? true)) {
        appState.setPreference('showUsageLimits', usageLimitsCheckbox.checked);
      }
      if (boardCardMetricsCheckbox && boardCardMetricsCheckbox.checked !== (appState.preferences.boardCardMetrics ?? true)) {
        appState.setPreference('boardCardMetrics', boardCardMetricsCheckbox.checked);
      }
      // One setPreference per changed field: each call persists and re-renders.
      const backdrop = readBackdropControls();
      if (backdrop) {
        const current = appState.preferences;
        const saved: typeof backdrop = {
          terminalBackgroundMode: current.terminalBackgroundMode ?? 'none',
          terminalBackgroundPresetId: current.terminalBackgroundPresetId ?? DEFAULT_TERMINAL_BG_PRESET_ID,
          terminalBackgroundImagePath: current.terminalBackgroundImagePath ?? null,
          terminalBackgroundDim: getTerminalBackgroundDim(current),
          terminalBackgroundSurfaceAlpha: getTerminalBackgroundSurfaceAlpha(current),
        };
        if (backdrop.terminalBackgroundMode !== saved.terminalBackgroundMode) appState.setPreference('terminalBackgroundMode', backdrop.terminalBackgroundMode);
        if (backdrop.terminalBackgroundPresetId !== saved.terminalBackgroundPresetId) appState.setPreference('terminalBackgroundPresetId', backdrop.terminalBackgroundPresetId);
        if (backdrop.terminalBackgroundImagePath !== saved.terminalBackgroundImagePath) appState.setPreference('terminalBackgroundImagePath', backdrop.terminalBackgroundImagePath);
        if (backdrop.terminalBackgroundDim !== saved.terminalBackgroundDim) appState.setPreference('terminalBackgroundDim', backdrop.terminalBackgroundDim);
        if (backdrop.terminalBackgroundSurfaceAlpha !== saved.terminalBackgroundSurfaceAlpha) appState.setPreference('terminalBackgroundSurfaceAlpha', backdrop.terminalBackgroundSurfaceAlpha);
      }
    },

    onLeave() {
      unsubZoom();
      unsubProfileSync();
    },

    destroy() {
      unsubZoom();
      unsubProfileSync();
      if (themeSelect) themeSelect.destroy();
      if (zoomSelect) zoomSelect.destroy();
      destroyBackdropSelects();
      themeSelect = null;
      zoomSelect = null;
      bidiTextCheckbox = null;
      usageLimitsCheckbox = null;
      backdropDimSlider = null;
      backdropSurfaceSlider = null;
      // Re-apply the persisted backdrop so a cancelled live preview is reverted
      // (after Save, appState already holds the new values, so this repaints the same thing).
      void refreshTerminalBackdropFromPreferences(appState.preferences);
    },
  };
}
