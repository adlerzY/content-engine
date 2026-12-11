import type { ReactNode } from "react";
import { ProjectFrame } from "@/components/frame";

export default function DeskLayout({ children }: { children: ReactNode }) {
  return <ProjectFrame projectId="content-engine">{children}</ProjectFrame>;
}