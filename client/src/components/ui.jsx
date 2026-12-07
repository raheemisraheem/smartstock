import { useEffect, useId, useRef } from "react";
import { LoaderCircle } from "lucide-react";

export function Button({
  children,
  variant = "primary",
  className = "",
  loading = false,
  disabled = false,
  ...props
}) {
  return (
    <button
      className={`button button--${variant} inline-flex items-center gap-2 ${className}`.trim()}
      disabled={disabled || loading}
      {...props}
    >
      {loading ? <LoaderCircle className="spin" size={17} aria-hidden="true" /> : null}
      {children}
    </button>
  );
}

export function TextInput({ label, id, error, hint, prefix, className = "", ...props }) {
  const describedBy = [
    hint ? `${id}-hint` : null,
    error ? `${id}-error` : null,
  ].filter(Boolean).join(" ") || undefined;
  const input = (
    <input
      className={`field__input${error ? " field__input--error" : ""}`}
      id={id}
      aria-invalid={Boolean(error)}
      aria-describedby={describedBy}
      {...props}
    />
  );
  return (
    <label className={`field ${className}`.trim()} htmlFor={id}>
      <span className="field__label">{label}</span>
      {prefix ? (
        <span className={`field__input-wrap${error ? " field__input-wrap--error" : ""}`}>
          <span className="field__input-prefix" aria-hidden="true">{prefix}</span>
          {input}
        </span>
      ) : input}
      {hint ? <span className="field__hint" id={`${id}-hint`}>{hint}</span> : null}
      {error ? <span className="field__error" id={`${id}-error`}>{error}</span> : null}
    </label>
  );
}

export function SelectInput({ label, id, options, className = "", ...props }) {
  return (
    <label className={`field ${className}`.trim()} htmlFor={id}>
      <span className="field__label">{label}</span>
      <select className="field__input field__select" id={id} {...props}>
        {options.map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function PageHeader({ eyebrow, title, description, actions }) {
  return (
    <header className="page-header">
      <div>
        {eyebrow ? <p className="eyebrow">{eyebrow}</p> : null}
        <h1 className="page-title">{title}</h1>
        {description ? <p className="page-description">{description}</p> : null}
      </div>
      {actions ? <div className="page-header__actions">{actions}</div> : null}
    </header>
  );
}

export function EmptyState({ icon: Icon, title, description, action }) {
  return (
    <div className="empty-state">
      {Icon ? <div className="empty-state__icon"><Icon size={22} /></div> : null}
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
    </div>
  );
}

export function Skeleton({ className = "", width, height = 14, ...props }) {
  return (
    <span
      className={`skeleton ${className}`.trim()}
      style={{ width, height }}
      aria-hidden="true"
      {...props}
    />
  );
}

export function SkeletonCard() {
  return (
    <div className="skeleton-card" aria-hidden="true">
      <Skeleton width="42%" height={11} />
      <Skeleton width="58%" height={25} />
      <Skeleton width="35%" height={10} />
    </div>
  );
}

export function StatusBadge({ status, children }) {
  const tone = ["active", "ready", "success"].includes(status?.toLowerCase())
    ? "success"
    : ["warning", "pending", "preview"].includes(status?.toLowerCase())
      ? "warning"
      : ["error", "inactive", "failed"].includes(status?.toLowerCase())
        ? "danger"
        : "neutral";
  return <span className={`status-badge status-badge--${tone}`}>{children || status}</span>;
}

export function StatCard({ label, value, icon: Icon, caption, trend, tone }) {
  return (
    <article className="metric-card">
      <div className="metric-card__top">
        <span>{label}</span>
        {Icon ? <span className={`metric-card__icon${tone ? ` metric-card__icon--${tone}` : ""}`}><Icon size={17} /></span> : null}
      </div>
      <strong className="metric-card__value">{value}</strong>
      {caption ? (
        <span className={`metric-card__change${trend ? ` metric-card__change--${trend}` : ""}`}>
          {caption}
        </span>
      ) : null}
    </article>
  );
}

export function DataTable({ columns, rows, rowKey = "id", emptyMessage = "No records to display" }) {
  if (!rows.length) {
    return <EmptyState title={emptyMessage} description="There is nothing here yet." />;
  }
  return (
    <div className="data-table-wrap">
      <table className="data-table">
        <thead>
          <tr>{columns.map((column) => <th key={column.key} scope="col">{column.header}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={typeof rowKey === "function" ? rowKey(row, index) : row[rowKey] ?? index}>
              {columns.map((column) => (
                <td key={column.key}>
                  {column.render ? column.render(row) : row[column.key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Modal({ open, title, onClose, children, actions }) {
  const dialogRef = useRef(null);
  const onCloseRef = useRef(onClose);
  const titleId = useId();
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    if (!open) return undefined;
    const previousFocus = document.activeElement;
    dialogRef.current?.focus();
    const onKeyDown = (event) => {
      if (event.key === "Escape") onCloseRef.current();
      if (event.key === "Tab") {
        const focusable = dialogRef.current?.querySelectorAll(
          'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])'
        );
        if (!focusable?.length) {
          event.preventDefault();
          dialogRef.current?.focus();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      previousFocus?.focus?.();
    };
  }, [open]);

  if (!open) return null;
  return (
    <div className="modal-overlay" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        ref={dialogRef}
      >
        <h2 id={titleId}>{title}</h2>
        <div className="modal__content">{children}</div>
        {actions ? <div className="modal__actions">{actions}</div> : null}
      </section>
    </div>
  );
}

export function ConfirmationDialog({
  open,
  title,
  message,
  confirmLabel = "Confirm",
  loading = false,
  onCancel,
  onConfirm,
}) {
  return (
    <Modal
      open={open}
      title={title}
      onClose={onCancel}
      actions={
        <>
          <Button variant="secondary" onClick={onCancel} disabled={loading}>Cancel</Button>
          <Button onClick={onConfirm} loading={loading}>{confirmLabel}</Button>
        </>
      }
    >
      <p>{message}</p>
    </Modal>
  );
}

export function LoadingScreen({ label = "Loading" }) {
  return (
    <div className="loading-screen" role="status" aria-live="polite">
      <LoaderCircle className="spin" size={22} />
      <span>{label}</span>
    </div>
  );
}

export function ErrorState({ message, onRetry }) {
  return (
    <div className="error-state" role="alert">
      <p>{message}</p>
      {onRetry ? <Button variant="secondary" onClick={onRetry}>Try again</Button> : null}
    </div>
  );
}
