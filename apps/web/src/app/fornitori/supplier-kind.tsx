'use client';

// Parti del modulo del fornitore che dipendono dal browser: la conferma solo quando il tipo cambia e, se l'API rifiuta
// il ritorno a fornitore, i rimandi accanto al campo «Tipo» verso le pagine dove stanno gli impedimenti.
import type { SupplierKind } from '@iconweave/contracts';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ActionForm, type ServerFormAction, useFormResult } from '../../components/form';
import { supplierKindBlockerLinks, supplierKindConfirm } from '../../lib/supplier-kind';

/** Modulo di modifica: chiede conferma solo se il tipo scelto è diverso da quello attuale. */
export function SupplierEditForm({
  action,
  currentKind,
  name,
  children,
}: {
  action: ServerFormAction;
  currentKind: SupplierKind;
  name: string;
  children: ReactNode;
}) {
  return (
    <ActionForm
      action={action}
      spec="supplierUpdate"
      label={`Modifica ${name}`}
      confirm={(data) => supplierKindConfirm(currentKind, data.get('kind'), name)}
    >
      {children}
    </ActionForm>
  );
}

/** Rimandi sotto l'errore del tipo: uno per ogni cosa che resta all'agente, dai conteggi dell'API. */
export function SupplierKindBlockerLinks({ supplierId }: { supplierId: string }) {
  const state = useFormResult();
  const links = state.status === 'error' ? supplierKindBlockerLinks(supplierId, state.errorCode, state.errorCounts) : [];
  if (links.length === 0) return null;
  return (
    <ul className="ui-field-links" aria-label="Dove guardare">
      {links.map((link) => (
        <li key={link.href}>
          <Link href={link.href}>{link.label}</Link>
        </li>
      ))}
    </ul>
  );
}
