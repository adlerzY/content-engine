import { MediaJobsClient } from "./media-jobs-client";

export default async function ProjectMediaJobsPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <MediaJobsClient projectId={projectId} />;
}
