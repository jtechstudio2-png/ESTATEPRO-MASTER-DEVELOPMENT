import { TenantLease } from '@/components/portal/tenant';

export default async function TenantLeasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <TenantLease id={id} />;
}
