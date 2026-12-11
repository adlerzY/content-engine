import { ControlClient } from "@/app/desk/control/control-client";

export default async function ProjectControlPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <ControlClient projectId={projectId} />;
}
