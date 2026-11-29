import type { ReactNode } from "react";

export function SurfaceHeading({
  title,
  description,
  count,
  children,
}: {
  title: string;
  description: string;
  count?: number;
  children?: ReactNode;
}) {
  return (
    <div className="rw-view-heading">
      <div>
        <h1>
          {title}
          {count !== undefined && <span className="rw-heading-count">{count}</span>}
        </h1>
        <p>{description}</p>
      </div>
      {children}
    </div>
  );
}
