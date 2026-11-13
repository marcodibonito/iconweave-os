// Le due viste del CRM: lead e trattative.
import Link from 'next/link';

export function CrmTabs({ active }: { active: 'lead' | 'trattative' }) {
  return (
    <nav className="ui-tabs" aria-label="Viste del CRM">
      <Link href="/crm" className="ui-tab" aria-current={active === 'lead' ? 'page' : undefined}>
        Lead
      </Link>
      <Link href="/crm/trattative" className="ui-tab" aria-current={active === 'trattative' ? 'page' : undefined}>
        Trattative
      </Link>
    </nav>
  );
}
