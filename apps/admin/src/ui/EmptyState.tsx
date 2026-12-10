import type { ReactNode } from "react";

export interface EmptyStateProps {
  icon?: ReactNode;
  /** One sentence on what goes here. */
  children: ReactNode;
  /** The main way to fill it ("Invite the first person"). */
  action?: ReactNode;
}

export function EmptyState({ icon, children, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
      {icon && <div className="text-neutral-400 [&_svg]:h-8 [&_svg]:w-8">{icon}</div>}
      <p className="max-w-sm text-[15px] text-neutral-700">{children}</p>
      {action}
    </div>
  );
}
