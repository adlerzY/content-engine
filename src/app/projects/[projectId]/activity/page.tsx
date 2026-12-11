import { ActivityClient } from "./activity-client";

export default async function ProjectActivityPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <ActivityClient projectId={projectId} />;
}
