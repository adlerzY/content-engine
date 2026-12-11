import { MembersClient } from "./members-client";

export default async function ProjectMembersPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <MembersClient projectId={projectId} />;
}
