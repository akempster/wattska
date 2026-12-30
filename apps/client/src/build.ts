import type { BuildInfo } from '@wattska/core';

/** This client bundle's version and build metadata, injected by Vite (see vite.config.ts). */
export const BUILD: BuildInfo = __WATTSKA_BUILD__;
