/** The server: whether it answers, its version and whether this app can talk to it. */
import { computed, signal } from '@preact/signals';
import { type BuildInfo, checkCompatibility, type Compatibility, SOURCE_URL } from '@wattska/core';
import { api } from '../api.ts';
import { BUILD } from '../build.ts';

export const serverOnline = signal<boolean | null>(null);
/** The server's version and build, from /api/health. */
export const serverBuild = signal<BuildInfo | null>(null);
/** Where the source code of the version running there is. */
export const sourceUrl = signal(SOURCE_URL);
/** Whether this app can talk to that server (null until known). */
export const compatibility = computed<Compatibility | null>(() =>
  serverBuild.value ? checkCompatibility(BUILD.version, serverBuild.value.version) : null,
);


/** Ask the server for its health and version. Also re-run when the app comes back into view. */
export async function checkServer(): Promise<boolean> {
  try {
    const h = await api.health();
    serverOnline.value = true;
    if (h.source && /^https?:\/\//i.test(h.source)) sourceUrl.value = h.source;
    if (h.build) serverBuild.value = h.build;
    else if (typeof h.version === 'string') serverBuild.value = { version: h.version, base: h.version, commit: null, dirty: false, builtAt: '' };
    return true;
  } catch {
    serverOnline.value = false;
    return false;
  }
}

/** Fetch the newest app files (service worker first) and reload. */
export async function reloadApp(): Promise<void> {
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    await reg?.update();
  } catch {
    /* offline or no service worker */
  }
  location.reload();
}
