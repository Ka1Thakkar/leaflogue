# Local SQLite repository modules

Accepted, 29 November 2026.

## Context

`LocalLibrary` combined roughly 4,400 lines of library editing, imports, sync,
row decoding, migration snapshots and backup validation. Multimedia would add
more work to the same file. Consumers already depend on its public interface,
and its SQLite connection and transaction boundaries are correctness rules.

## Decision

Keep `LocalLibrary` as the public repository and connection owner. Compose its
sync operations from an internal `LocalSync` module using the same connection.
The only dependency back into library reads is a typed book-organization lookup;
there is no dependency on the concrete `LocalLibrary` class.

Separate internal modules hold row types and mapping, sync validation and device
state, migration/rollback recovery, shared tombstone rules, and snapshot/hash
utilities. Both local deletion and incoming sync reuse the same tombstone rules.
Recovery depends on sync-state reset without importing the repository.

Public exports, SQL, limits, error behavior and transaction ordering remain the
same. Incoming changes still suppress outbox triggers and commit entity state,
conflicts and cursor advancement atomically. No migration or protocol change is
needed for this refactor; migration 22 remains the branch's existing schema work.

## Tradeoffs and verification

The public repository has small forwarding methods for existing sync callers.
Library editing and import orchestration remain together for now: further
extraction should follow actual ownership needs rather than a file-size target.
Internal modules are not additional package entry points.

Verification uses existing public-repository tests for sync, conflicts, deletion,
backup validation, rollback and migrations, plus the workspace typechecks,
tests and production builds. Dashboard formatting and Escape handling retain
existing React event types and behavior. Convex wrappers still enforce library
write access before invoking internal mutations; existing authorization tests
remain the verification surface. Tests run headlessly without a live deployment
or the installed library.
