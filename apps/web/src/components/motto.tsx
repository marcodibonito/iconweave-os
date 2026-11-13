import { Fragment } from 'react';

/** Riga sotto il saluto: parole separate da punti viola, come nel riferimento. */
export function Motto({ parts }: { parts: readonly string[] }) {
  return parts.map((part, index) => (
    <Fragment key={part}>
      {index > 0 && (
        <>
          <span className="shell-dot" aria-hidden="true">
            {' • '}
          </span>
          <span className="sr-only">, </span>
        </>
      )}
      {part}
    </Fragment>
  ));
}
