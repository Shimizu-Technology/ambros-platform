import type { ReactNode } from "react";
import { PageHeader } from "../ui";
import { SECTIONS } from "../lib/sections";
import type { AdminSectionId } from "../types/admin";

/** A screen's one header: the same name as its sidebar row, and its one-line description. */
export function ScreenHeader({
  section,
  actions,
}: {
  section: AdminSectionId;
  actions?: ReactNode;
}) {
  const info = SECTIONS[section];
  return <PageHeader title={info.label} description={info.description} actions={actions} />;
}
