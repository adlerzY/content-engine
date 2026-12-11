import type { Metadata } from "next";
import { DeskClient } from "./desk-client";

export const metadata: Metadata = {
  title: "News Desk | Content Engine",
  description: "Personal news review and publishing desk."
};

export default function DeskPage() {
  return <DeskClient />;
}