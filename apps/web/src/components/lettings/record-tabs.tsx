'use client';

import { useSession } from '@/components/session';
import { useContact } from '@/components/crm/use-crm';
import { Stack } from '@/components/ui/layout';

import { LeaseList } from './leases';
import { PortalAccessPanel } from './portal-access';

/** X-U1: the leases on a property, limited to the member's lease scope. */
export function PropertyLeasesTab({ propertyId }: { propertyId: string }) {
  return <LeaseList propertyId={propertyId} />;
}

/**
 * X-C3: the contact's leases and their portal access. Portal access is shown to
 * anyone who can see the contact (the API checks contact.view); invite, resend
 * and remove are offered only with portal.invite.
 */
export function ContactLettingsTab({ contactId }: { contactId: string }) {
  const { can } = useSession();
  const contact = useContact(contactId);
  return (
    <Stack>
      {contact.data ? <PortalAccessPanel contactId={contactId} contactName={contact.data.displayName} /> : null}
      {can('lease.view') ? <LeaseList contactId={contactId} /> : null}
    </Stack>
  );
}
