import { WorkspaceProjectsClient } from "@/app/workspace/projects-client";

export const metadata = {
  title: "Projects · Personal Workspace",
  description: "محیط مرکزی مدیریت پروژه‌ها و فرایندهای مستقل."
};

export default function HomePage() {
  return <WorkspaceProjectsClient />;
}
