import { db } from "@/lib/db";

export type OwnershipConflict = { sourceId: string; sourceName: string; connectionName: string };

export async function publishedSourceIds(projectId: string, connectionId: string): Promise<string[]> {
  const rows = await db()`
    SELECT DISTINCT n->>'refId' AS source_id
    FROM graph_connections c
    INNER JOIN graph_versions v ON v.id = c.published_version_id
    CROSS JOIN LATERAL jsonb_array_elements(v.snapshot->'nodes') AS n
    WHERE c.id = ${connectionId} AND c.project_id = ${projectId}
      AND n->>'kind' = 'source' AND n->>'connectionId' = c.id AND n->>'refId' IS NOT NULL
  ` as unknown as Array<{ source_id: string }>;
  return rows.map((row) => row.source_id);
}

export async function findOwnershipConflicts(
  projectId: string,
  connectionId: string,
  sourceIds: string[],
  destinationIds?: string[]
): Promise<OwnershipConflict[]> {
  if (sourceIds.length === 0) return [];
  // Enabling an existing connection checks the published snapshot. Publishing
  // or rolling back supplies the candidate destinations instead.
  const rows = await db()`
    SELECT DISTINCT n->>'refId' AS source_id, s.name AS source_name, c.name AS connection_name
    FROM graph_connections c
    INNER JOIN graph_versions v ON v.id = c.published_version_id
    CROSS JOIN LATERAL jsonb_array_elements(v.snapshot->'nodes') AS n
    LEFT JOIN news_sources s ON s.id = n->>'refId' AND s.project_id = c.project_id
    WHERE c.project_id = ${projectId} AND c.enabled = TRUE AND c.id <> ${connectionId}
      AND n->>'kind' = 'source' AND n->>'connectionId' = c.id
      AND n->>'refId' IN (SELECT jsonb_array_elements_text(${JSON.stringify(sourceIds)}::jsonb))
      AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(v.snapshot->'nodes') d
        WHERE d->>'kind' = 'destination' AND d->>'refId' IN (
          SELECT jsonb_array_elements_text(${JSON.stringify(destinationIds ?? [])}::jsonb)
          UNION
          SELECT candidate->>'refId' FROM graph_connections current_connection
          JOIN graph_versions current_version ON current_version.id = current_connection.published_version_id
          CROSS JOIN LATERAL jsonb_array_elements(current_version.snapshot->'nodes') candidate
          WHERE ${destinationIds === undefined}::boolean AND current_connection.project_id = ${projectId}
            AND current_connection.id = ${connectionId} AND candidate->>'kind' = 'destination'
        )
      )
  ` as unknown as Array<{ source_id: string; source_name: string | null; connection_name: string }>;
  return rows.map((row) => ({
    sourceId: row.source_id,
    sourceName: row.source_name || row.source_id,
    connectionName: row.connection_name
  }));
}

export function ownershipMessage(conflicts: OwnershipConflict[]): string {
  const first = conflicts[0];
  return `منبع «${first.sourceName}» و دست‌کم یک مقصد در مسیر «${first.connectionName}» مشترک‌اند. برای جلوگیری از ارسال دوباره، مقصد دیگری انتخاب کن یا شرط‌ها را در همان مسیر بساز.`;
}
