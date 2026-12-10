import type { ReactNode } from "react";
import { PageHeader } from "../ui";
import { SECTIONS } from "../lib/sections";
import { SECTION_PAGES } from "../lib/siteLinks";
import type { AdminSectionId } from "../types/admin";
import { OpenOnSite } from "./OpenOnSite";

/**
 * A screen's one header: the same name as its sidebar row, and one lead-in paragraph (its
 * description, plus an optional note that matters on this screen). Screens that edit a public
 * page get a "See it on the website" link under it (hidden when the site address isn't set).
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
  const header = (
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
  const page = SECTION_PAGES[section] ?? null;
  if (!page) return header;
  return (
    <div className="space-y-3">
      {header}
      <OpenOnSite page={page} name={info.label} variant="header" />
    </div>
  );
}
