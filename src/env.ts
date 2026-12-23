export interface Env {
  DB: D1Database;
  /** Optional producer for dogs.* events. Absent means nothing is emitted. */
  DOG_EVENTS?: Queue;
  /** Secret: bearer token the finder presents on ingest calls. */
  FINDER_TOKEN?: string;
  /** "true" accepts snapshots captured from fixtures, which describe invented dogs. Development only; leave unset in production. */
  ALLOW_FIXTURE_SNAPSHOTS?: string;
  API_VERSION: string;
  CORS_ORIGINS?: string;
}
