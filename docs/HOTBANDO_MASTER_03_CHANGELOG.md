# HotBando master_03 changelog

## Unreleased — based on master_02 `ade187e803802e3978780e1d68b3f8c3a43f8474`

- Removed the unauthenticated debug registration and hard-coded account inspection routes from the Express entry point.
- Removed the unused debug helpers that inserted a customer or returned user/password-hash metadata.
- Added a regression test preventing those debug routes from being reintroduced as public endpoints.
- Made the existing concurrent RouterOS timeout test deterministic with fake timers after full-suite execution exposed its real-time 2 ms versus 15 ms scheduling race; production timeout behavior is unchanged.
- Added architecture, reverse-engineering, flow, security, database/infrastructure, test, known-failure, and changelog records for the actual source tree.

No production deployment, database migration, credential rotation, router operation, or infrastructure change was performed.
