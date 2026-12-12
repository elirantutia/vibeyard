import { EventEmitter } from 'events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  _resetForTesting,
  isCloseConfirmed,
  isRendererHealthy,
  requestConfirmClose,
  setRendererHealthy,
  watchRendererHealth,
} from './close-state';

function makeWindow(destroyed = false) {
  const webContents = Object.assign(new EventEmitter(), {
    send: vi.fn(),
    reload: vi.fn(),
    isDestroyed: vi.fn(() => false),
  });
  return { isDestroyed: () => destroyed, webContents };
}

describe('requestConfirmClose', () => {
  beforeEach(() => {
    _resetForTesting();
  });

  it('asks a healthy renderer to confirm and does not quit yet', () => {
    const win = makeWindow();
    const quit = vi.fn();

    requestConfirmClose(win, quit);

    expect(win.webContents.send).toHaveBeenCalledWith('app:confirmClose');
    expect(quit).not.toHaveBeenCalled();
    expect(isCloseConfirmed()).toBe(false);
  });

  it('quits directly when there is no window or it is destroyed', () => {
    const quit = vi.fn();
    requestConfirmClose(undefined, quit);
    expect(quit).toHaveBeenCalledTimes(1);

    _resetForTesting();
    const destroyed = makeWindow(true);
    requestConfirmClose(destroyed, quit);
    expect(destroyed.webContents.send).not.toHaveBeenCalled();
    expect(quit).toHaveBeenCalledTimes(2);
    expect(isCloseConfirmed()).toBe(true);
  });

  it('quits directly instead of waiting on a renderer that crashed', () => {
    const win = makeWindow();
    watchRendererHealth(win.webContents);
    const quit = vi.fn();

    win.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
    requestConfirmClose(win, quit);

    expect(win.webContents.send).not.toHaveBeenCalled();
    expect(quit).toHaveBeenCalledTimes(1);
    expect(isCloseConfirmed()).toBe(true);
  });

  it('quits directly while the renderer is unresponsive', () => {
    const win = makeWindow();
    watchRendererHealth(win.webContents);
    const quit = vi.fn();

    win.webContents.emit('unresponsive');
    requestConfirmClose(win, quit);

    expect(win.webContents.send).not.toHaveBeenCalled();
    expect(quit).toHaveBeenCalledTimes(1);
  });

  it('asks the renderer again once it is responsive, without having confirmed the close', () => {
    const win = makeWindow();
    watchRendererHealth(win.webContents);
    const quit = vi.fn();

    win.webContents.emit('unresponsive');
    win.webContents.emit('responsive');
    requestConfirmClose(win, quit);

    expect(isCloseConfirmed()).toBe(false);
    expect(win.webContents.send).toHaveBeenCalledWith('app:confirmClose');
    expect(quit).not.toHaveBeenCalled();
  });

  it('asks the renderer again once the reloaded page reports ready', () => {
    const win = makeWindow();
    watchRendererHealth(win.webContents);
    const quit = vi.fn();

    win.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
    setRendererHealthy(true); // ctl:rendererReady from the reloaded page
    requestConfirmClose(win, quit);

    expect(win.webContents.send).toHaveBeenCalledWith('app:confirmClose');
    expect(quit).not.toHaveBeenCalled();
  });
});

describe('watchRendererHealth', () => {
  beforeEach(() => {
    _resetForTesting();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('reloads the page after a crash so the window recovers, outside the event', () => {
    const win = makeWindow();
    watchRendererHealth(win.webContents);

    win.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
    // Not from inside the event: that takes down Electron's main process.
    expect(win.webContents.reload).not.toHaveBeenCalled();

    vi.runAllTimers();
    expect(win.webContents.reload).toHaveBeenCalledTimes(1);
    expect(isRendererHealthy()).toBe(false);
  });

  it.each(['oom', 'killed', 'abnormal-exit', 'launch-failed', 'integrity-failure'])(
    'reloads after a renderer that went away with reason %s',
    (reason) => {
      const win = makeWindow();
      watchRendererHealth(win.webContents);

      win.webContents.emit('render-process-gone', {}, { reason });
      vi.runAllTimers();

      expect(win.webContents.reload).toHaveBeenCalledTimes(1);
    },
  );

  it('does not reload after a clean exit', () => {
    const win = makeWindow();
    watchRendererHealth(win.webContents);

    win.webContents.emit('render-process-gone', {}, { reason: 'clean-exit' });
    vi.runAllTimers();

    expect(win.webContents.reload).not.toHaveBeenCalled();
    expect(isRendererHealthy()).toBe(false);
  });

  it('does not reload a window that was destroyed before the reload ran', () => {
    const win = makeWindow();
    watchRendererHealth(win.webContents);

    win.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
    win.webContents.isDestroyed.mockReturnValue(true);
    vi.runAllTimers();

    expect(win.webContents.reload).not.toHaveBeenCalled();
  });
});
