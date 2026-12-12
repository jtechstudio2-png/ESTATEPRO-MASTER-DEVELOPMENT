import { TenantReceipt } from '@/components/portal/tenant';

export default async function TenantReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <TenantReceipt id={id} />;
}
