import { ContactLettingsTab } from '@/components/lettings/record-tabs';

export default async function ContactLettingsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ContactLettingsTab contactId={id} />;
}
