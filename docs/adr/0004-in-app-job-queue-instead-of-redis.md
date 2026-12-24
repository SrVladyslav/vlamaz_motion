# In-app job queue instead of Redis

Generation and export jobs go through a queue inside the Rust backend, persisted in the project folder, running at most 3 jobs at once. We considered Redis and rejected it: it is a separate server to install and bundle (there is no official Windows build) and a network port to secure, for a single desktop app that never needs more than a few local jobs. The queue sits behind a `JobQueue` interface so a Redis-backed implementation can replace it if the project ever becomes a shared or hosted service.
