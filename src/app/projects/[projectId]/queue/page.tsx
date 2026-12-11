import { DeskClient } from "@/app/desk/desk-client";

export default async function ProjectQueuePage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <DeskClient projectId={projectId} />;
}
