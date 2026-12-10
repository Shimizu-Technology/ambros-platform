import type { ReactNode } from "react";
import { PageHeader } from "../ui";
import { SECTIONS } from "../lib/sections";
import type { AdminSectionId } from "../types/admin";

/**
 * A screen's one header: the same name as its sidebar row, and one lead-in paragraph (its
 * description, plus an optional note that matters on this screen).
 */
export function ScreenHeader({
  section,
  note,
  actions,
}: {
  section: AdminSectionId;
  note?: ReactNode;
  actions?: ReactNode;
}) {
  const info = SECTIONS[section];
  return (
    <PageHeader
      title={info.label}
      description={
        note ? (
          <>
            {info.description} {note}
          </>
        ) : (
          info.description
        )
      }
      actions={actions}
    />
  );
}
