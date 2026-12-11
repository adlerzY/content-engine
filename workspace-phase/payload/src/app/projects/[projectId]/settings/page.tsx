import { ProjectSettingsClient } from "./settings-client";

export default async function ProjectSettingsPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <ProjectSettingsClient projectId={projectId} />;
}
