import { OverviewClient } from "@/components/overview/overview-client";

export default async function ProjectPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <OverviewClient projectId={projectId} />;
}