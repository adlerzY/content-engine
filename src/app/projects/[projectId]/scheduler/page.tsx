import { SchedulerClient } from "./scheduler-client";

export default async function ProjectSchedulerPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <SchedulerClient projectId={projectId} />;
}
