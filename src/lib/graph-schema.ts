import { db } from "@/lib/db";

const STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS graph_connections (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS graph_connections_project_idx ON graph_connections (project_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS graph_components (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    ref_id TEXT,
    config JSONB NOT NULL DEFAULT '{}'::jsonb,
    health_status TEXT,
    health_detail TEXT,
    health_checked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS graph_components_project_idx ON graph_components (project_id, kind)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS graph_components_ref_idx ON graph_components (project_id, kind, ref_id) WHERE ref_id IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS graph_nodes (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    connection_id TEXT NOT NULL REFERENCES graph_connections(id) ON DELETE CASCADE,
    component_id TEXT NOT NULL REFERENCES graph_components(id) ON DELETE RESTRICT,
    config JSONB NOT NULL DEFAULT '{}'::jsonb,
    position INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS graph_nodes_unique_idx ON graph_nodes (connection_id, component_id)`,
  `CREATE INDEX IF NOT EXISTS graph_nodes_project_idx ON graph_nodes (project_id)`,
  `CREATE TABLE IF NOT EXISTS graph_edges (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    connection_id TEXT NOT NULL REFERENCES graph_connections(id) ON DELETE CASCADE,
    from_node TEXT NOT NULL REFERENCES graph_nodes(id) ON DELETE CASCADE,
    to_node TEXT NOT NULL REFERENCES graph_nodes(id) ON DELETE CASCADE,
    branch TEXT NOT NULL DEFAULT 'always',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS graph_edges_unique_idx ON graph_edges (from_node, to_node)`,
  `CREATE INDEX IF NOT EXISTS graph_edges_project_idx ON graph_edges (project_id, connection_id)`,
  `CREATE TABLE IF NOT EXISTS graph_links (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    from_connection_id TEXT NOT NULL REFERENCES graph_connections(id) ON DELETE CASCADE,
    from_node_id TEXT NOT NULL REFERENCES graph_nodes(id) ON DELETE CASCADE,
    to_connection_id TEXT NOT NULL REFERENCES graph_connections(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS graph_links_unique_idx ON graph_links (from_node_id, to_connection_id)`,
  `CREATE TABLE IF NOT EXISTS graph_bots (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    transport TEXT NOT NULL,
    token_encrypted TEXT,
    username TEXT NOT NULL DEFAULT '',
    config JSONB NOT NULL DEFAULT '{}'::jsonb,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    health_status TEXT,
    health_detail TEXT,
    health_checked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS graph_bots_project_idx ON graph_bots (project_id, role)`,
  `CREATE TABLE IF NOT EXISTS graph_ledger (
    project_id TEXT NOT NULL,
    scope TEXT NOT NULL,
    key TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (project_id, scope, key, fingerprint)
  )`,
  `CREATE INDEX IF NOT EXISTS graph_ledger_created_idx ON graph_ledger (created_at)`,
  `CREATE TABLE IF NOT EXISTS graph_media_cache (
    project_id TEXT NOT NULL,
    bot_id TEXT NOT NULL,
    source_hash TEXT NOT NULL,
    file_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (project_id, bot_id, source_hash)
  )`
];

let ready: Promise<void> | null = null;

export function ensureGraphSchema(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      const sql = db();
      for (const statement of STATEMENTS) {
        try {
          await sql.query(statement, []);
        } catch (error) {
          const message = error instanceof Error ? error.message : "";
          if (!/already exists|duplicate key/i.test(message)) throw error;
        }
      }
    })().catch((error) => {
      ready = null;
      throw error;
    });
  }
  return ready;
}