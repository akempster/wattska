import type { BuildInfo } from '@neutron/core';

/** This client bundle's version and build metadata, injected by Vite (see vite.config.ts). */
export const BUILD: BuildInfo = __NEUTRON_BUILD__;
