# Contributing to Wattska

Thank you for helping. Reports, ideas and code are all welcome, and you don't need to write code to be useful: saying how Wattska gets on with **your trainer** is one of the best things you can do.

Be kind and assume good intentions. The maintainer may edit or remove anything that isn't, and block people who keep at it.

## Reporting and suggesting

Use the [issue forms](https://github.com/akempster/wattska/issues/new/choose). For a bug, include **Settings → About this version → Copy details for a bug report**.

- **Security problems** don't go in a public issue: see [SECURITY.md](SECURITY.md).
- **Look through files before you attach them.** Ride files can show your heart rate, power and, for outdoor rides, where you live. Traces can hold device names. Leave out host names, addresses and passwords.

## Changing the code

1. **For anything big, open an issue first,** so that nobody spends a weekend on something that won't fit. See the [roadmap](ROADMAP.md) for where it's going.
2. **Fork the repository and branch from `develop`,** not `main`. `main` only holds released versions.
3. **Make the change,** with a test if it changes how something behaves. [docs/architecture.md](docs/architecture.md) says what goes where.
4. **Run the checks:**
   ```bash
   npm ci
   npm run typecheck
   npm test
   npm run build
   npm run e2e         # needs Chrome
   ```
   You don't need a trainer: **Use simulator** on the **Ride** page pedals for you.
5. **Add a line to [CHANGELOG.md](CHANGELOG.md)** under `[Unreleased]`, if riders or people running a server would notice.
6. **Open a pull request into `develop`.** The maintainer reviews every change, so it may take a while.

### What to keep in mind

- **Nothing personal goes in the repository:** no rider data, host names, addresses, tokens, device ids, or real ride and trace files. Test data is made up.
- **Only your own work, or work whose licence allows it.** Say where anything borrowed comes from. Nothing from Zwift or other cycling games: no artwork, maps, routes or workouts.
- **New libraries** need a licence that fits the AGPL. Run `npm run licences` after adding one.
- **Match the code around yours,** and leave out unrelated reformatting: it makes a change hard to review.
- **Trainers push back on real people.** Say what you tested on, and be careful with anything that changes how resistance is sent. [docs/hardware-checklist.md](docs/hardware-checklist.md) lists what to try.

### Using AI

You may use AI tools, but **you are responsible for everything you submit**, whoever or whatever wrote it.

- **Know enough to judge it.** You need the technical knowledge to tell whether the change is correct, safe and right for Wattska. If you can't tell, open an issue describing the problem instead.
- **Read, understand and test all of it** before you open the pull request. Be ready to explain any part in your own words: "the AI wrote it" isn't an answer to a review question.
- **Check where it came from.** The rules above on other people's work and personal data apply to AI output too.
- **Say so** in the pull request if AI wrote a substantial part of it.

Pull requests that show no sign of this may be closed without a full review.

## The contributor agreement

Before your first change can be merged, you agree to the [contributor agreement](CLA.md), by ticking a box in the pull request. In short:

- you keep the copyright in your work;
- you let the maintainer use it, including under other licences;
- in return, what you contributed stays available under an open-source licence.

**Why have one?** Wattska is under the AGPL, and that isn't changing. But some things need more room than the AGPL gives, such as putting an app in Apple's store. Without the agreement, that would need the consent of everyone who ever contributed.
