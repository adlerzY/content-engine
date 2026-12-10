import { neon, type NeonQueryFunction } from "@neondatabase/serverless";

let sqlClient: NeonQueryFunction<false, false> | undefined;

export function db(): NeonQueryFunction<false, false> {
  const connectionString = process.env.DATABASE_URL?.trim();

  if (!connectionString) {
    throw new Error("DATABASE_URL is not configured.");
  }

  sqlClient ??= neon<false, false>(connectionString, {
    arrayMode: false,
    fullResults: false
  });

  return sqlClient;
}
