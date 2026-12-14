import { DeskClient } from "@/app/desk/desk-client";

export default async function ProjectQueuePage({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<{ view?: string }> }) {
  const { projectId } = await params;
  const { view } = await searchParams;
  return <DeskClient key={view || "default"} projectId={projectId} initialView={view} />;
}
