// Le viste del CRM: lead, trattative, listino dei servizi e consuntivi (indicatori dell'anno).
import Link from 'next/link';

export function CrmTabs({ active }: { active: 'lead' | 'trattative' | 'listino' | 'consuntivi' }) {
  return (
    <nav className="ui-tabs" aria-label="Viste del CRM">
      <Link href="/crm" className="ui-tab" aria-current={active === 'lead' ? 'page' : undefined}>
        Lead
      </Link>
      <Link href="/crm/trattative" className="ui-tab" aria-current={active === 'trattative' ? 'page' : undefined}>
        Trattative
      </Link>
      <Link href="/crm/listino" className="ui-tab" aria-current={active === 'listino' ? 'page' : undefined}>
        Listino
      </Link>
      <Link href="/crm/consuntivi" className="ui-tab" aria-current={active === 'consuntivi' ? 'page' : undefined}>
        Consuntivi
      </Link>
    </nav>
  );
}
