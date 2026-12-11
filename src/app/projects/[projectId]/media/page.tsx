import { MediaClient } from "./media-client";

export default async function ProjectMediaPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <MediaClient projectId={projectId} />;
}
