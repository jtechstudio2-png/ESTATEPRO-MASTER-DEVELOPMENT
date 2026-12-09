import { TenantPayments } from '@/components/portal/tenant';

export default async function TenantPaymentsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <TenantPayments id={id} />;
}
