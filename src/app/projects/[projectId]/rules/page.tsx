import { PromptRulesClient } from "./rules-client";

export default async function ProjectRulesPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <PromptRulesClient projectId={projectId} />;
}