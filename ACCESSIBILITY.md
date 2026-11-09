# Accessibility

WCAG 2.2 Level AA is the web contribution target, **not a certification or claim
that every workflow has passed an independent audit**. The Electron client
uses the same web UI plus native dialogs and a bundled recovery page.

Use semantic HTML, accessible names and instructions, logical headings, keyboard
operation and visible focus. Manage dialog focus and announce important
asynchronous state without trapping users or announcing every progress tick.
Use adequate contrast and non-color status cues, respect reduced motion, and
support zoom/reflow, readable errors and usable pointer targets. Media needs
descriptive alternatives; do not put essential instructions only in screenshots.

`npm run lint` checks JSX accessibility rules. Relevant Playwright journeys
cover labels, dialogs, keyboard behavior and state feedback. These checks do
not replace manual keyboard, zoom, high-contrast and screen-reader testing.
Desktop changes also need platform-native behavior checks with tools such as
VoiceOver, Narrator/NVDA or Orca on the affected OS. Coverage on one platform
does not prove accessibility on another.

Report barriers with the [bug template](.github/ISSUE_TEMPLATE/bug_report.yml):
include the affected screen, keyboard/action sequence, expected behavior,
OS/browser and assistive technology where relevant. Use synthetic examples,
not personal or customer records. See [development](docs/development.md) for
reproducible UI checks and [support](SUPPORT.md) for ordinary help.
