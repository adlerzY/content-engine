import { WorkspaceFrame } from "@/components/frame";
import { WorkspaceProjectsClient } from "@/app/workspace/projects-client";

export const metadata = {
  title: "پروژه‌ها | میز خبر",
  description: "محیط مرکزی مدیریت پروژه‌ها و فرایندهای مستقل."
};

export default function HomePage() {
  return (
    <WorkspaceFrame>
      <WorkspaceProjectsClient />
    </WorkspaceFrame>
  );
}
