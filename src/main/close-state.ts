let closeConfirmed = false;

export function isCloseConfirmed(): boolean {
  return closeConfirmed;
}

export function setCloseConfirmed(value: boolean): void {
  closeConfirmed = value;
}

// Whether the renderer can answer `app:confirmClose`. A crashed or hung
// renderer never replies, so a close that waits on it is cancelled forever.
let rendererHealthy = true;

export function isRendererHealthy(): boolean {
  return rendererHealthy;
}

export function setRendererHealthy(value: boolean): void {
  rendererHealthy = value;
}

interface ConfirmCloseWindow {
  isDestroyed(): boolean;
  webContents: { send(channel: string): void };
}

/**
 * Asks the renderer to confirm closing (it may warn about working sessions).
 * When there is no window, or its renderer can't answer, quits directly.
 */
export function requestConfirmClose(win: ConfirmCloseWindow | undefined, quit: () => void): void {
  if (win && !win.isDestroyed() && rendererHealthy) {
    win.webContents.send('app:confirmClose');
    return;
  }
  setCloseConfirmed(true);
  quit();
}

interface HealthWebContents {
  on(event: 'render-process-gone', listener: (event: unknown, details: { reason: string }) => void): unknown;
  on(event: 'unresponsive' | 'responsive', listener: () => void): unknown;
  isDestroyed(): boolean;
  reload(): void;
}

/**
 * Tracks the renderer's health. It turns healthy again on `responsive`, and
 * when the reloaded page reports ready (`ctl:rendererReady`). A crash reloads
 * the page so the window recovers instead of staying black.
 */
export function watchRendererHealth(webContents: HealthWebContents): void {
  webContents.on('render-process-gone', (_event, details) => {
    rendererHealthy = false;
    if (details.reason === 'clean-exit') return;
    // Reloading from inside this event takes down the main process (seen with
    // Electron 41 on Windows), so the reload waits for the next tick.
    setImmediate(() => {
      if (!webContents.isDestroyed()) webContents.reload();
    });
  });
  webContents.on('unresponsive', () => {
    rendererHealthy = false;
  });
  webContents.on('responsive', () => {
    rendererHealthy = true;
  });
}

export function _resetForTesting(): void {
  closeConfirmed = false;
  rendererHealthy = true;
}
