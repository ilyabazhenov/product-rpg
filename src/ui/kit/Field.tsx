import { useId, type InputHTMLAttributes, type ReactNode } from 'react';
import { Icon } from './Icon.tsx';

interface FieldProps {
  label: string;
  hint?: ReactNode;
  /** Shown instead of the hint; marks the field invalid. */
  error?: string;
  /** Renders the control; receives the ids to wire up. */
  children: (ids: { id: string; describedBy?: string; invalid: boolean }) => ReactNode;
  aside?: ReactNode;
}

/** Label above, control, then one line of hint or error. */
export function Field({ label, hint, error, children, aside }: FieldProps) {
  const id = useId();
  const noteId = `${id}-note`;
  const note = error || hint;
  return (
    <div className={`hx-field ${error ? 'is-invalid' : ''}`}>
      <div className="hx-field-head">
        <label className="hx-field-label" htmlFor={id}>{label}</label>
        {aside}
      </div>
      {children({ id, describedBy: note ? noteId : undefined, invalid: !!error })}
      {note && (
        <p className="hx-field-note" id={noteId} role={error ? 'alert' : undefined}>
          {error && <Icon name="alert" size={14} />}
          <span>{note}</span>
        </p>
      )}
    </div>
  );
}

type InputProps = InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean };

export function TextInput({ invalid, className, ...rest }: InputProps) {
  return <input className={`hx-input ${className ?? ''}`} aria-invalid={invalid || undefined} spellCheck={false} autoComplete="off" {...rest} />;
}
