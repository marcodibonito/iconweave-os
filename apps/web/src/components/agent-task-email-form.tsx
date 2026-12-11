'use client';

// Moduli di un compito che toccano il permesso di proporre email (puntata 85): creazione, modifica e accettazione di una
// proposta del CEO. Chiedono conferma solo quando il permesso passa da spento ad acceso; il resto è il modulo di sempre.
import type { ReactNode } from 'react';
import { emailPermissionConfirm } from '../lib/agent-task-action-labels';
import type { FormSpecName } from '../lib/form-specs';
import { ActionForm, type ServerFormAction } from './form';

export function AgentTaskEmailForm({
  action,
  spec,
  label,
  previous,
  children,
}: {
  action: ServerFormAction;
  spec: FormSpecName;
  label: string;
  /** Permesso com'è adesso (spento per un compito nuovo o proposto). */
  previous: boolean;
  children: ReactNode;
}) {
  return (
    <ActionForm action={action} spec={spec} label={label} confirm={(data) => emailPermissionConfirm(previous, data)}>
      {children}
    </ActionForm>
  );
}
