# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.0.1] – planned

### Added

- **Call mode** (desktop and webapp): the phone button next to the microphone starts a spoken conversation with
  the open session — it listens, sends what you said, reads the answer aloud and listens again. Automatic mode
  (a pause sends) or push-to-talk (hold the button or Space); the answer can be interrupted by speaking
  (barge-in). Settings under Voice & Audio. Recordings are converted to 16 kHz mono WAV before transcription;
  the microphone level is measured in an audio worklet, so the call keeps hearing while the window is in the
  background (macOS: App Nap disabled for the app).
- **Project folders** (desktop and webapp): a named, collapsible container that files main projects together.
  Folders are moved by their grip like projects and sync through the projects' `folder` field; open/closed is
  kept per device (desktop) or as a list setting (webapp).
- **Manual arrangement in the webapp session list**: sessions ("Own order"), projects, subprojects and project
  folders can be dragged by a grip (touch and mouse) or stepped up/down in their sheet; the order logic is
  shared with the desktop and syncs through the projects' `order` field.
- **Model speed statistics**: generation and prefill speed (tokens per second) measured live per model call;
  shown in the desktop's usage statistics and the webapp's chat sheets.
- **New-session sheet (webapp)**: the picked preset can be remembered as the project's default; group and colour
  can be chosen right away, like the desktop's dialog.
- Tests: call mode, project ordering, model speed, WAV encoding (desktop); webapp voice tests extended.

### Changed

- README (EN/DE) documents the call mode and the extended voice settings.

## [2.0.0] – 2026-12-07

- Browser/PDF picker for chat links, persistent new sessions, exit guard and start meta.
