import { Link } from "react-router-dom";
import { PageHeader } from "../components/ui";

export function NotFoundPage() {
  return (
    <div className="not-found-page">
      <PageHeader eyebrow="404" title="Page not found" description="That page doesn't exist in this workspace." />
      <Link className="button button--primary" to="/">Return to dashboard</Link>
    </div>
  );
}
