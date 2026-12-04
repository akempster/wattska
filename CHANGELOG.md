# Changelog

All notable changes are listed here. Versions follow [semantic versioning](https://semver.org); see [docs/releasing.md](docs/releasing.md).

## [Unreleased]

## [0.1.0] - 2026-12-04

### Added
- Version and build information in every build: semantic version plus commit, shown in Settings → About, `/api/health`, FIT files and traces.
- App/server compatibility check with a banner and "Reload app".
- Release tooling: `npm run release`, `npm run docker:build` (image tagged with its version), this changelog.

### Fixed
- The ride screen's top row was hidden under the navigation bar at the start line.
- Remote keys stopped working after tapping a checkbox or slider.

## Before 0.1.0

Development snapshots, not released:
- M0 skeleton: Web Bluetooth FTMS trainer, heart-rate and cadence sensors, simulator, trace recording and replay, ride engine and physics, FIT recording, Fastify server, Preact PWA, Docker and Caddy.
- Tacx FE-C over BLE fallback; Playwright end-to-end tests.
- ERG workouts (built-ins, ramp test, `.zwo` import, intensity, heart-rate cap), stand-up prompts, remote and gamepad controls, power curve and personal bests, ride detail page.
